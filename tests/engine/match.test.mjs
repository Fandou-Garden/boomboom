/**
 * Pure-JS engine acceptance tests — port of server/game/game_test.go.
 *
 * The engine in dist/js/engine/ is what the static build ships (the Go server
 * stays behind /api for the online path), so every behaviour the Go test suite
 * pinned down is asserted again here against the same map and constants.
 *
 * Run: sh scripts/node.sh --test tests/engine/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { loadTerrainFromBytes } from '../../dist/js/engine/terrain.js';
import { Match } from '../../dist/js/engine/match.js';
import {
  beginTurnLocked, fireLocked, finishFlightLocked, finishResolveLocked, resolveImpactLocked,
} from '../../dist/js/engine/actions.js';
import { nextWind, simulateShot, blastHit, muzzlePoint, stepProjectile, createProjectile, intersectsPlayer } from '../../dist/js/engine/physics.js';
import { resolveHitDamage, sumBoostPercent } from '../../dist/js/engine/damage.js';
import { chooseShotInRange, solveShotForWeapon } from '../../dist/js/engine/ai.js';
import { GoRand } from '../../dist/js/engine/rng.js';
import { evaluateVolleyForForce } from '../../dist/js/ai.js';
import {
  ANGLE_MAX, ANGLE_MIN, BALL_DEFS, BASE_HIT_DAMAGE, CHARGE_RELEASE_HOLD_SECONDS, CHARGE_SWEEP_SECONDS,
  DRAFT_SKILLS, ENERGY_MAX, FIXED_WIND, FORCE_MAX, MAX_FLIGHT_SECONDS, MOVE_STEP_Y, PHYSICS_DT,
  POW_DAMAGE_BONUS, SKILL_DEFS, SKILL_USES_PER_ROUND, SPAWN_PROBE_Y, START_ANGLE,
  THROW_ANIM_SECONDS, THROW_RELEASE_SECONDS, WEAPON_DEFS, WEAPON_ORDER, ballFor, chargeForce,
} from '../../dist/js/engine/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAP_FILE = path.join(ROOT, 'dist/data/1156.fore.map');

function testTerrain() {
  return loadTerrainFromBytes(new Uint8Array(readFileSync(MAP_FILE)));
}

function newMatch(seed = 7) {
  return new Match({ terrain: testTerrain(), seed, clock: () => 0 });
}

function matchWithUnlockedSlots(...skills) {
  const m = newMatch();
  for (const skill of skills) m.draftInventory[skill] = 1;
  m.refreshSkillUsesLocked();
  return m;
}

function runFlight(m, limit = 2000) {
  for (let i = 0; i < limit && m.phase === 'flight'; i += 1) m.update(PHYSICS_DT);
}

test('terrain header matches source', () => {
  const tr = testTerrain();
  assert.equal(tr.width, 1843);
  assert.equal(tr.height, 1020);
  assert.ok(tr.isSolid(240, 389) && !tr.isSolid(240, 388), 'player spawn ground');
  assert.ok(tr.isSolid(1640, 522) && !tr.isSolid(1640, 521), 'enemy spawn ground');
  assert.ok(tr.solidCount() > 0, 'empty collision mask');
});

test('crater carve uses original art and reset restores the mask', () => {
  const tr = testTerrain();
  const before = tr.solidCount();
  const res = tr.carve(240, 389, '401', 'medium');
  assert.ok(res.ok && res.removed > 0, `carve removed=${res.removed} ok=${res.ok}`);
  assert.ok(res.bounds[0] >= 0 && res.bounds[1] >= 0, 'bad bounds');
  assert.equal(tr.solidCount(), before - res.removed);
  assert.equal(tr.craters.length, 1);
  assert.equal(tr.craters[0].art, '401');
  tr.reset();
  assert.equal(tr.solidCount(), before);
  assert.equal(tr.craters.length, 0);
});

test('wind history follows the completed turn and clears on restart', () => {
  const match = newMatch();
  assert.equal(match.snapshot().previousWind, null);
  match.wind = -1.4;
  beginTurnLocked(match, 1, true);
  assert.equal(match.snapshot().previousWind, -1.4);
  match.wind = 0;
  beginTurnLocked(match, 0, true);
  assert.equal(match.snapshot().previousWind, 0);
  match.reset();
  assert.equal(match.snapshot().previousWind, null);
});

test('wind stays in source range', () => {
  const rng = new GoRand(42);
  let wind = 0;
  let target = 0;
  for (let i = 0; i < 2000; i += 1) {
    ({ wind, target } = nextWind(wind, target, rng));
    // SOURCE GetNextWind adds 0..10 tenths to an already-at-target value, so
    // 4.0 can step to 4.1 before the target is re-rolled.
    assert.ok(wind >= -5 && wind <= 5, `wind out of range: ${wind}`);
    assert.ok(target >= -40 && target < 40, `target out of range: ${target}`);
  }
});

test('classic skill bar matches the source tables', () => {
  const extra1 = SKILL_DEFS.extra1;
  assert.deepEqual(extra1.offsets, [0, 0]);
  assert.ok(extra1.source && extra1.sequential);

  const extra2 = SKILL_DEFS.extra2;
  assert.equal(extra2.offsets.length, 3);
  assert.ok(extra2.source && extra2.sequential);

  const scatter = SKILL_DEFS.scatter;
  assert.deepEqual(scatter.offsets, [0, -5, 5]);
  assert.deepEqual(scatter.forceScales, [1, 0.9, 1.1]);
  assert.ok(scatter.source);

  // SIMPLE_DAMAGE_V1：攻击牌不再带任何伤害倍率，只有增伤牌有明确百分比。
  for (const id of ['extra1', 'extra2', 'scatter']) {
    assert.equal(SKILL_DEFS[id].damageScale, undefined, `${id} must not carry a damage multiplier`);
  }
  ['boost50', 'boost40', 'boost30', 'boost20', 'boost10'].forEach((id, i) => {
    const def = SKILL_DEFS[id];
    assert.equal(def.kind, 'boost');
    assert.equal(def.damageBonus, [0.5, 0.4, 0.3, 0.2, 0.1][i]);
  });
});

test('SIMPLE_DAMAGE_V1: 固定伤害入口只认固定 D 与技能百分比', () => {
  assert.equal(BASE_HIT_DAMAGE, 340, 'D 必须是 340');
  assert.equal(POW_DAMAGE_BONUS, 0.5, '大招固定 +50%');
  assert.equal(resolveHitDamage(), 340, '无技能命中 = D');
  assert.equal(resolveHitDamage({ pow: true }), 510, '大招命中 = round(D × 1.5)');
  assert.equal(resolveHitDamage({ boostPercent: 0.2 }), 408, '+20% → round(D × 1.2)');
  // 同一回合多个增伤按百分比相加，不做隐藏乘算。
  assert.equal(resolveHitDamage({ boostPercent: 0.2 + 0.3 }), 510, '+20% 与 +30% 合计 +50%');
  assert.equal(resolveHitDamage({ boostPercent: 0.2 + 0.3, pow: true }), 680, '大招 +50% 与增伤同池相加');
  assert.equal(sumBoostPercent(['boost20', 'boost30']), 0.5, '增伤百分比相加');
  assert.equal(sumBoostPercent(['extra2', 'scatter']), 0, '攻击牌没有增伤百分比');
});

test('attack cards only change the shell count, never the damage', () => {
  const cases = [
    { id: 'extra2', buffs: [], shots: 3 },
    { id: 'scatter', buffs: [], shots: 3 },
    { id: 'extra1', buffs: [], shots: 2 },
    { id: 'extra2', buffs: ['boost50'], shots: 3 },
  ];
  for (const tc of cases) {
    const m = matchWithUnlockedSlots(tc.id);
    m.command({ type: 'skill', skill: tc.id });
    m.selectedBuffs = [...tc.buffs];
    assert.ok(fireLocked(m, 0, 45, FORCE_MAX), `${tc.id} fire rejected`);
    const sequential = tc.id !== 'scatter';
    assert.equal(m.shots.length, sequential ? 1 : tc.shots, `${tc.id} active`);
    assert.equal(m.queuedShots.length, sequential ? tc.shots - 1 : 0, `${tc.id} queued`);
    const wantBoost = sumBoostPercent(tc.buffs);
    for (const shot of [...m.shots, ...m.queuedShots]) {
      assert.equal(shot.skill, tc.id);
      assert.ok(Math.abs(shot.boostPercent - wantBoost) < 1e-9, `${tc.id} boost ${shot.boostPercent}`);
    }
  }
});

test('sequential attack replays the same launch vector', () => {
  const m = matchWithUnlockedSlots('extra2');
  m.command({ type: 'skill', skill: 'extra2' });
  assert.ok(fireLocked(m, 0, 45, FORCE_MAX), 'fire rejected');
  const all = [...m.shots, ...m.queuedShots];
  assert.equal(all.length, 3);
  const first = all[0];
  for (const shot of all.slice(1)) {
    assert.equal(shot.elevation, first.elevation);
    assert.equal(shot.force, first.force);
    assert.equal(shot.vx, first.vx);
    assert.equal(shot.vy, first.vy);
    assert.equal(shot.x, first.x);
    assert.equal(shot.y, first.y);
  }
  assert.equal(m.volleyTotal, 3);
});

test('sequential attack launches the next shell on finishFlight', () => {
  const m = matchWithUnlockedSlots('extra1');
  m.command({ type: 'skill', skill: 'extra1' });
  assert.ok(fireLocked(m, 0, 45, FORCE_MAX), 'fire rejected');
  assert.equal(m.shots.length, 1);
  assert.equal(m.queuedShots.length, 1);
  assert.equal(m.stats.playerShots, 1);
  const first = { ...m.shots[0] };
  m.shots[0].alive = false;
  finishFlightLocked(m);
  assert.equal(m.phase, 'flight');
  assert.equal(m.shots.length, 1);
  assert.equal(m.shots[0].slot, 1);
  assert.equal(m.queuedShots.length, 0);
  assert.equal(m.volleyTotal, 2);
  assert.equal(m.stats.playerShots, 2);
  const next = m.shots[0];
  assert.equal(next.elevation, first.elevation);
  assert.equal(next.force, first.force);
  assert.equal(next.vx, first.vx);
  assert.equal(next.vy, first.vy);
  assert.equal(next.x, first.x);
  assert.equal(next.y, first.y);
});

test('damage buffs stack and persist across turns', () => {
  const m = matchWithUnlockedSlots('boost50');
  m.phase = 'player';
  m.command({ type: 'skill', skill: 'boost50' });
  m.command({ type: 'skill', skill: 'boost20' });
  assert.deepEqual(m.selectedBuffs, ['boost50', 'boost20']);
  assert.equal(m.skillUses.boost50, SKILL_USES_PER_ROUND, 'owned, not consumed');
  assert.ok(fireLocked(m, 0, 45, FORCE_MAX), 'fire rejected');
  for (const shot of m.shots) assert.ok(Math.abs(shot.boostPercent - 0.7) < 1e-9);
  assert.deepEqual(m.selectedBuffs, ['boost50', 'boost20'], 'still lit after firing');
  beginTurnLocked(m, 0, false);
  assert.deepEqual(m.selectedBuffs, ['boost50', 'boost20'], 'still lit next turn');
});

test('pressing a lit skill again cancels it and refunds stamina', () => {
  const m = matchWithUnlockedSlots('boost50');
  m.phase = 'player';
  const stamina0 = m.stamina;
  m.command({ type: 'skill', skill: 'boost50' });
  assert.deepEqual(m.selectedBuffs, ['boost50']);
  assert.equal(m.stamina, stamina0 - SKILL_DEFS.boost50.staminaCost);
  m.command({ type: 'skill', skill: 'boost50' });
  assert.deepEqual(m.selectedBuffs, []);
  assert.equal(m.stamina, stamina0, 'refunded on cancel');
});

test('one +1 skill stays lit across volleys', () => {
  const m = matchWithUnlockedSlots('extra1');
  m.phase = 'player';
  m.command({ type: 'skill', skill: 'extra1' });
  assert.ok(fireLocked(m, 0, 45, FORCE_MAX), 'fire rejected');
  assert.equal(m.shots.length + m.queuedShots.length, 2);
  assert.equal(m.selectedSkill, 'extra1', 'still lit');
});

test('skills are refused without enough stamina', () => {
  const m = matchWithUnlockedSlots('extra2');
  m.phase = 'player';
  m.stamina = 100;
  m.command({ type: 'skill', skill: 'extra2' });
  assert.equal(m.selectedSkill, '');
  assert.equal(m.skillUses.extra2, SKILL_USES_PER_ROUND);
});

test('weapon locks after the first shot', () => {
  const m = newMatch();
  assert.equal(m.command({ type: 'select_weapon', weapon: 'stelevision-1' }), '');
  assert.equal(m.playerWeaponId, 'stelevision-1');
  assert.ok(fireLocked(m, 0, m.playerWeapon().startAngle, FORCE_MAX), 'fire rejected');
  // Selection is ignored while the shell is in flight; verify the lock once
  // control returns to the player.
  m.phase = 'player';
  assert.notEqual(m.command({ type: 'select_weapon', weapon: 'sbrick-2' }), '');
  assert.equal(m.playerWeaponId, 'stelevision-1');
});

test('only the eight retained weapon forms remain', () => {
  const checks = [
    { id: 'stelevision-1', label: '极·黑白家电（普通形态）', pic: 'Stelevision', ball: '321', special: '331', min: 35, max: 85, botMin: 50, botMax: 70 },
    { id: 'stelevision-2', label: '极·黑白家电（形态Ⅱ）', pic: 'Stelevision2', ball: '322', special: '332', min: 35, max: 85, botMin: 50, botMax: 70 },
    { id: 'stelevision-3', label: '极·黑白家电（形态Ⅲ）', pic: 'Stelevision3', ball: '323', special: '333', min: 35, max: 85, botMin: 50, botMax: 70 },
    { id: 'stelevision-4', label: '极·黑白家电（形态Ⅳ）', pic: 'Stelevision4', ball: '324', special: '334', min: 35, max: 85, botMin: 50, botMax: 70 },
    { id: 'sbrick-1', label: '极·司马砸缸（普通形态）', pic: 'Sbrick', ball: '381', special: '391', min: -22.5, max: 90, botMin: 20, botMax: 65 },
    { id: 'sbrick-2', label: '极·司马砸缸（形态Ⅱ）', pic: 'Sbrick2', ball: '382', special: '392', min: -22.5, max: 90, botMin: 20, botMax: 65 },
    { id: 'sbrick-3', label: '极·司马砸缸（形态Ⅲ）', pic: 'Sbrick3', ball: '383', special: '393', min: -22.5, max: 90, botMin: 20, botMax: 65 },
    { id: 'sbrick-4', label: '极·司马砸缸（形态Ⅳ）', pic: 'Sbrick4', ball: '384', special: '394', min: -22.5, max: 90, botMin: 20, botMax: 65 },
  ];
  for (const c of checks) {
    const def = WEAPON_DEFS[c.id];
    assert.equal(def.label, c.label, `${c.id} label`);
    assert.equal(def.pic, c.pic, `${c.id} pic`);
    assert.equal(def.ballId, c.ball, `${c.id} ball`);
    assert.equal(def.specialBallId, c.special, `${c.id} special ball`);
    assert.equal(def.angleMin, c.min, `${c.id} angleMin`);
    assert.equal(def.angleMax, c.max, `${c.id} angleMax`);
    assert.deepEqual([def.searchAngleMin, def.searchAngleMax], [c.botMin, c.botMax]);
    assert.equal(def.angleMax - def.angleMin, 2.5 * (c.botMax - c.botMin));
  }
  assert.deepEqual(WEAPON_ORDER, [
    'stelevision-1', 'stelevision-2', 'stelevision-3', 'stelevision-4',
    'sbrick-1', 'sbrick-2', 'sbrick-3', 'sbrick-4',
  ], '运行时只保留八个武器形态');
  for (const id of WEAPON_ORDER) assert.ok(WEAPON_DEFS[id], `missing weapon ${id}`);
  // 旧武器键与已下线的武器不再有任何注册痕迹。
  for (const gone of ['brick', 'appliance', 'axe', 'bow', 'gun', 'goldgun', 'fire', 'cannon', 'wind', 'thunder', 'fruit', 'scalpel', 'toilet']) {
    assert.equal(WEAPON_DEFS[gone], undefined, `${gone} must be removed`);
  }
});

test('hit range: inside the blast radius counts, outside does not', () => {
  // The foot rectangle is x=985–1015, y=480–510.
  const target = { x: 1000, y: 500 };
  const inside = blastHit(target, 1000, 500, 55);
  assert.equal(inside.distance, Math.sqrt(125));
  assert.equal(inside.inRange, true);
  const edge = blastHit(target, 995, 425, 55);
  assert.equal(edge.distance, 55);
  assert.equal(edge.inRange, false, '距离等于半径不算命中');
  const outside = blastHit(target, 1200, 500, 55);
  assert.equal(outside.inRange, false);
});

test('impact deals the fixed damage and never crits', () => {
  const tr = testTerrain();
  const makeImpact = (overrides = {}) => {
    const m = new Match({ terrain: tr, seed: 7, clock: () => 0 });
    const target = m.actors[1];
    const hpBefore = target.hp;
    const p = {
      owner: 0, x: target.x, y: target.y - 38, impact: 'actor', alive: false,
      boostPercent: 0, weapon: m.playerWeapon().id, craterArt: '401', shells: 1, slot: 0,
      resolved: false, pow: false, carry: false, ...overrides,
    };
    resolveImpactLocked(m, p);
    assert.ok(m.lastImpact, 'missing impact');
    return { m, hpBefore, loss: m.lastImpact.damage };
  };

  const plain = makeImpact();
  assert.equal(plain.m.lastImpact.damage, BASE_HIT_DAMAGE, '普通命中 = D');
  assert.equal(plain.m.lastImpact.critical, undefined, '不再有暴击');
  assert.equal(plain.m.actors[1].hp, plain.hpBefore - BASE_HIT_DAMAGE);
  assert.equal(plain.m.stats.playerDamageDealt, BASE_HIT_DAMAGE);

  const boosted = makeImpact({ boostPercent: 0.5 });
  assert.equal(boosted.m.lastImpact.damage, 510, '增伤 +50% → round(D × 1.5)');

  const pow = makeImpact({ pow: true });
  assert.equal(pow.m.lastImpact.damage, 510, '大招 = round(D × 1.5)');

  // 同一个伤害入口被调用两次时不会重复扣血（p.resolved 守卫）。
  const m = new Match({ terrain: tr, seed: 7, clock: () => 0 });
  const target = m.actors[1];
  const hpBefore = target.hp;
  const p = {
    owner: 0, x: target.x, y: target.y - 38, impact: 'actor', alive: false,
    boostPercent: 0, weapon: m.playerWeapon().id, craterArt: '401', shells: 1, slot: 0,
    resolved: false, pow: false, carry: false,
  };
  resolveImpactLocked(m, p);
  resolveImpactLocked(m, p);
  assert.equal(target.hp, hpBefore - BASE_HIT_DAMAGE, '同一次命中只结算一次伤害');
});

test('match starts on ground', () => {
  const m = newMatch();
  const s = m.snapshot();
  assert.equal(s.phase, 'player');
  assert.equal(s.turn, 0);
  assert.equal(s.round, 1);
  assert.equal(s.actors[0].x, 240);
  assert.equal(s.actors[1].x, 1640);
  assert.equal(s.actors[0].y, 389);
  assert.equal(s.actors[1].y, 522);
  assert.equal(s.wind, 0);
  assert.equal(s.windTarget, 0);
});

test('fire volley and resolve', () => {
  const m = newMatch();
  assert.ok(fireLocked(m, 0, 45, FORCE_MAX), 'fire rejected');
  assert.equal(m.shots.length, 1);
  assert.equal(m.phase, 'flight');
  runFlight(m, 500);
  assert.notEqual(m.phase, 'flight', 'flight did not resolve');
  assert.ok(m.lastImpact, 'missing impact');
  assert.ok(m.phase === 'resolve' || m.phase === 'player', `unexpected phase ${m.phase}`);
});

// SOURCE: BallList.xml + bombconfig.xml —— POW 使用武器的 Special 弹丸。
// SIMPLE_DAMAGE_V1 起 BallList 的 Power 不再参与伤害：普通命中固定 D，
// 大招固定额外 +50%，弹道/半径/坑洞仍取 Special 弹丸自己的配置。
test('POW volley uses the weapon special ball', () => {
  const b391 = ballFor('391');
  assert.deepEqual(
    { radii: b391.radii, crater: b391.crater, amount: b391.amount },
    { radii: 65, crater: '391', amount: 1 },
  );
  assert.equal(b391.power, undefined, '原版 Power 已从伤害配置中剥离');
  for (const id of ['381', '382', '383', '384', '391', '392', '393', '394', '321', '322', '323', '324', '331', '332', '333', '334']) {
    assert.equal(BALL_DEFS[id].power, undefined, `ball ${id} must not carry a damage multiplier`);
  }
  const sbrick = WEAPON_DEFS['sbrick-1'];
  assert.equal(sbrick.specialBallId, '391');
  assert.equal(sbrick.actionType, 0);
  assert.equal(sbrick.specialActionType, 0);
  const stelevision = WEAPON_DEFS['stelevision-1'];
  assert.equal(stelevision.specialBallId, '331');
  assert.equal(stelevision.actionType, 0);
  assert.equal(stelevision.specialActionType, 0);

  const m = newMatch();
  m.playerWeaponId = 'sbrick-1';
  m.energy = ENERGY_MAX;
  m.powSelected = true;
  assert.ok(fireLocked(m, 0, 45, 1200), 'pow fire rejected');
  assert.equal(m.volleyTotal, 1);
  assert.equal(m.shot.craterArt, '391');
  assert.equal(m.shot.blastRadius, 65);
  assert.equal(m.shot.boostPercent, 0);
  assert.ok(m.shot.pow, 'shell must be flagged pow');

  const m2 = newMatch();
  m2.playerWeaponId = 'stelevision-1';
  assert.ok(fireLocked(m2, 0, 60, 1200), 'appliance fire rejected');
  assert.equal(m2.shot.craterArt, '321');
  assert.equal(m2.shot.blastRadius, 55);
  assert.equal(m2.shot.boostPercent, 0);

  const m3 = newMatch();
  m3.playerWeaponId = 'stelevision-1';
  m3.energy = ENERGY_MAX;
  m3.powSelected = true;
  assert.ok(fireLocked(m3, 0, 60, 1200), 'appliance pow fire rejected');
  assert.equal(m3.volleyTotal, 1);
  assert.equal(m3.shot.craterArt, '331');
  assert.equal(m3.shot.blastRadius, 65);
  assert.ok(m3.shot.pow);
});

// SOURCE: BaseGame.cs PosX/PosX1 spawn columns. Maps like 1157 have floating
// foreground above the fixed column, so spawning must scan for a column with
// ground underfoot and 110 px of head clearance. Port of
// TestSpawnColumnAvoidsFloatingTerrain.
test('spawn columns avoid floating terrain on every map', () => {
  for (const id of ['1156', '1001', '1002', '1003', '1008', '1014', '1035', '1038', '1049', '1157', '1190', '1192']) {
    const bytes = new Uint8Array(readFileSync(path.join(ROOT, `dist/data/${id}.fore.map`)));
    const tr = loadTerrainFromBytes(bytes);
    const m = new Match({ terrain: tr, seed: 7, clock: () => 0 });
    for (let i = 0; i < m.actors.length; i += 1) {
      const a = m.actors[i];
      const x = Math.trunc(a.x);
      const y = Math.trunc(a.y);
      const hand = muzzlePoint(m.actors[i], 0, m.actors[i].facing);
      assert.equal(tr.isSolidRect(Math.floor(hand.x) - 3, Math.floor(hand.y) - 3, 6, 6), false, id + ': hand in rock');
      assert.ok(y >= SPAWN_PROBE_Y && y < tr.height - 20, `${id} actor ${i} spawns out of bounds (${x},${y})`);
      for (let sy = y - 110; sy < y; sy += 1) {
        if (sy < 0) continue;
        assert.ok(!tr.isSolid(x, sy), `${id} actor ${i} embedded at (${x},${sy})`);
      }
      assert.ok(tr.isSolid(x, y), `${id} actor ${i} has no ground under (${x},${y})`);
    }
  }
});

test('AI plan is reachable', () => {
  const tr = testTerrain();
  const m = newMatch();
  const plan = chooseShotInRange(
    m.actors[1], m.actors[0], 0, tr, new GoRand(7),
    START_ANGLE, ANGLE_MIN, ANGLE_MAX, MAX_FLIGHT_SECONDS, FORCE_MAX,
  );
  assert.ok(plan.angle >= ANGLE_MIN && plan.angle <= ANGLE_MAX, `angle ${plan.angle}`);
  assert.ok(plan.force >= 420 && plan.force <= FORCE_MAX, `force ${plan.force}`);
  assert.ok(plan.expected.closest !== Infinity, 'AI found no trajectory');
});

test('crater reseats the actor and walking stays on the surface', () => {
  const tr = testTerrain();
  const m = new Match({ terrain: tr, seed: 7, clock: () => 0 });
  const a = m.actors[0];

  const feetX = Math.trunc(a.x);
  const feetY = Math.trunc(a.y);
  tr.carve(feetX, feetY, '401', 'medium');
  m.refreshSupportLocked(a);
  if (!a.falling) {
    const g = tr.findGroundY(feetX, feetY - 4, tr.height - 1);
    assert.ok(g.ok, 'no ground below carved feet');
    assert.ok(a.y >= g.y - 1, `actor left floating above new ground: y=${a.y} ground=${g.y}`);
  }

  for (let i = 0; i < 200 && a.falling; i += 1) m.update(PHYSICS_DT);
  assert.ok(!a.falling, 'actor never landed after crater');
  for (let step = 0; step < 12; step += 1) {
    m.stepActorLocked(a, m.actors[1], 1);
    const g = tr.findGroundY(Math.trunc(a.x), Math.trunc(a.y) - MOVE_STEP_Y - 2, Math.trunc(a.y) + MOVE_STEP_Y + 2);
    if (g.ok) {
      assert.ok(a.y >= g.y - 1, `step ${step}: feet sink below surface at x=${Math.trunc(a.x)}`);
    }
  }
});

test('a lethal hit anchors the grave to the remaining terrain', () => {
  const m = newMatch();
  const enemy = m.actors[1];
  const { x, y } = enemy;
  enemy.hp = 1;
  resolveImpactLocked(m, createProjectile({ owner: 0, x, y: y - 15, impact: 'actor', craterArt: '381' }));

  const ground = m.terrain.findGroundY(x, y - 1, m.terrain.height - 1);
  assert.equal(ground.ok, true);
  const dead = m.snapshot().actors[1];
  assert.equal(dead.alive, false);
  assert.equal(dead.tombY, ground.y);
  assert.ok(dead.tombY < m.terrain.height - 1);
  assert.equal(m.pendingWinner, 0);
});

test('crater can open the bottom of the map and defeat an actor by falling', () => {
  const m = newMatch();
  const bottom = m.terrain.height - 1;
  const enemy = m.actors[1];
  const x = 300;
  const y = bottom - 10;
  Object.assign(enemy, { x, y });
  assert.equal(m.terrain.isSolid(x, bottom), true);

  m.phase = 'flight';
  resolveImpactLocked(m, createProjectile({ owner: 0, x, y, impact: 'ground', craterArt: '381' }));
  assert.equal(m.terrain.isSolid(x, bottom), false);
  assert.equal(enemy.falling, true);
  assert.equal(enemy.hp, 1660);
  finishFlightLocked(m);
  for (let i = 0; i < 200 && m.phase === 'resolve'; i++) m.update(PHYSICS_DT);

  assert.equal(m.phase, 'over');
  assert.equal(m.winner, 0);
  assert.equal(enemy.alive, false);
  assert.ok(enemy.y > bottom);
  assert.equal(m.snapshot().actors[1].tombY, bottom);
  assert.match(m.lastPlayerSummary, /对手坠落阵亡/);
  const events = m.eventsSince(0);
  assert.equal(events.filter((e) => e.type === 'fallout' && e.data.actor === 1).length, 1);
  assert.equal(events.filter((e) => e.type === 'gameover').length, 1);
});

test('fixed-wind trajectory is deterministic', (t) => {
  if (!FIXED_WIND) return t.skip('FixedWind disabled');
  const tr = testTerrain();
  const m = newMatch();
  const r1 = simulateShot(300, 1186, 35, 800, 1, m.wind, null, tr, MAX_FLIGHT_SECONDS, true);
  const r2 = simulateShot(300, 1186, 35, 800, 1, m.wind, null, tr, MAX_FLIGHT_SECONDS, true);
  assert.ok(Math.abs(r1.x - r2.x) <= 1e-9 && Math.abs(r1.y - r2.y) <= 1e-9,
    `same shot diverged: (${r1.x},${r1.y}) vs (${r2.x},${r2.y})`);
});

test('carry ball teleports the owner without damage or crater', () => {
  const m = newMatch();
  m.allowDebug = true;
  assert.equal(m.canCarry, false);
  m.beginDraftLocked();
  m.command({ type: 'choose_skill', draft: 1, index: 0 });
  assert.equal(m.canCarry, true);
  assert.equal(m.command({ type: 'carry' }), '');
  assert.ok(m.carryArmed, 'carry should be armed after command');
  const before = m.terrain.solidCount();
  const startX = m.actors[0].x;
  const hpBefore = m.actors[1].hp;
  assert.ok(fireLocked(m, 0, 45, 800), 'carry fire rejected');
  assert.equal(m.shots.length, 1);
  assert.ok(m.shots[0].carry, 'expected a carry shell');
  assert.equal(m.shots[0].craterArt, '');
  assert.ok(!m.carryArmed && !m.canCarry, 'carry must be consumed after firing');

  runFlight(m);
  assert.equal(m.lastImpact.type, 'carry');
  assert.equal(m.actors[1].hp, hpBefore, 'carry ball dealt damage');
  assert.equal(m.terrain.solidCount(), before, 'carry ball carved terrain');
  assert.ok(Math.abs(m.actors[0].x - startX) >= 1, 'owner was not translated');

  assert.equal(m.command({ type: 'carry' }), '');
  assert.ok(!m.carryArmed, 'carry must not re-arm in the same turn');
});

test('an airplane leaving the map consumes the shot without teleporting to the edge', () => {
  const m = newMatch();
  m.beginDraftLocked();
  m.command({ type: 'choose_skill', draft: 1, index: 0 });
  assert.equal(m.command({ type: 'carry' }), '');
  const { x, y } = m.actors[0];
  assert.ok(fireLocked(m, 0, 45, 1200));
  runFlight(m);
  assert.equal(m.lastImpact.type, 'out');
  assert.ok(m.lastImpact.x > m.terrain.width);
  assert.deepEqual([m.actors[0].x, m.actors[0].y], [x, y]);
  assert.ok(!m.canCarry && !m.carryArmed);
  assert.equal(m.terrain.craters.length, 0);
  assert.ok(m.eventsSince(0).every(event => event.type !== 'translate'));
});

test('force preview stops predicting shots through terrain protected by NoHole', () => {
  const shooter = { x: 240, y: 500, alive: true };
  const target = { x: 402, y: 500, alive: true };
  const terrain = {
    art: testTerrain().art,
    isSolid(x, y) { return y >= 500 || (x >= 282 && x < 287 && y > 420); },
    isSolidRect(x, y, w, h) { return y + h > 500 || (x < 287 && x + w > 282 && y + h > 421); },
  };
  const setup = { shooter, target, terrain, angle: 0, force: 300, wind: 0, weapon: 'sbrick-1', predictDig: true };
  assert.equal(evaluateVolleyForForce(setup).shotsToHit, 3);
  assert.equal(evaluateVolleyForForce({ ...setup, shooter: { ...shooter, noHole: true } }).hit, false);
  assert.ok(terrain.isSolid(283, 480), 'preview must leave the live terrain alone');
});

test('a drafted airplane can be armed during charge and reused next turn', () => {
  const m = newMatch();
  m.beginDraftLocked();
  m.command({ type: 'choose_skill', draft: 1, index: 0, skill: 'carry' });
  m.command({ type: 'charge_start', angle: 45, serial: 1 });
  m.command({ type: 'carry', armed: true });
  m.command({ type: 'carry', armed: true });
  assert.ok(m.charging && m.carryArmed);
  m.command({ type: 'charge_release', serial: 1 });
  assert.equal(m.shot.carry, true);
  assert.equal(m.draftInventory.carry, 1, 'owned, not consumed');
  assert.ok(!m.canCarry, 'once per turn');
  beginTurnLocked(m, 0, false);
  assert.ok(m.canCarry && !m.carryArmed, 'available again next turn');
});

test('each of the first five completed rounds grants one draft skill', () => {
  const m = newMatch();
  const draftRounds = [];
  assert.equal(Object.keys(DRAFT_SKILLS).length, 15);
  assert.equal(m.canCarry, false);
  m.phase = 'resolve';
  finishResolveLocked(m);
  assert.equal(m.phase, 'enemy_move', 'a round must include both actors');
  assert.equal(m.skillDraft, null);
  while (m.round <= 12) {
    m.turn = 1;
    m.phase = 'resolve';
    finishResolveLocked(m);
    if (m.phase !== 'skill_pick') continue;
    draftRounds.push(m.round);
    const { index, choices, remaining } = m.skillDraft;
    assert.equal(remaining, 30);
    assert.equal(new Set(choices).size, 3);
    if (index === 1) assert.equal(choices[0], 'carry');
    const before = Object.values(m.draftInventory).reduce((a, b) => a + b, 0);
    m.command({ type: 'choose_skill', draft: index - 1, index: 0 });
    m.command({ type: 'choose_skill', draft: index, index: 3 });
    assert.equal(m.phase, 'skill_pick');
    if (index === 2) {
      const time = m.time;
      for (let i = 0; i < 374; i++) m.update(0.08);
      assert.equal(m.phase, 'skill_pick');
      assert.equal(m.time, time, 'combat clock stays frozen during the choice');
      m.update(0.08);
    } else {
      m.command({ type: 'choose_skill', draft: index, index: 0 });
      m.command({ type: 'choose_skill', draft: index, index: 1 });
    }
    assert.equal(m.phase, 'player');
    assert.equal(Object.values(m.draftInventory).reduce((a, b) => a + b, 0), before + 1);
  }
  assert.deepEqual(draftRounds, [1, 2, 3, 4, 5]);
});

test('each draft slot rerolls once without revealing duplicates or resetting the timer', () => {
  const m = newMatch();
  m.beginDraftLocked();
  m.update(0.08);
  const draft = m.skillDraft;
  const { index: number, remaining } = draft;
  const original = [...draft.choices];
  const shown = new Set(original);

  for (let index = 0; index < original.length; index++) {
    const before = [...draft.choices];
    const cmd = { type: 'reroll_skill', draft: number, index, skill: before[index] };
    m.command({ ...cmd, draft: number + 1 });
    m.command({ ...cmd, skill: 'invalid' });
    assert.deepEqual(draft.choices, before);
    m.command(cmd);
    assert.equal(draft.remaining, remaining);
    assert.equal(draft.rerolled[index], true);
    const replacement = draft.choices[index];
    assert.ok(DRAFT_SKILLS[replacement] && !shown.has(replacement));
    shown.add(replacement);
    for (let other = 0; other < original.length; other++) {
      if (other !== index) assert.equal(draft.choices[other], before[other]);
    }
    m.command({ ...cmd, skill: replacement });
    assert.equal(draft.choices[index], replacement);
  }

  const snapshot = m.snapshot().skillDraft;
  assert.deepEqual(snapshot.rerolled, [true, true, true]);
  assert.deepEqual(m.draftInventory, {});
  m.command({ type: 'choose_skill', draft: number, index: 0, skill: original[0] });
  assert.equal(m.phase, 'skill_pick', 'a stale card click must not select the new card');
  m.command({ type: 'choose_skill', draft: number, index: 0, skill: snapshot.choices[0] });
  assert.equal(m.phase, 'player');
  assert.deepEqual(Object.keys(m.draftInventory), [snapshot.choices[0]]);
  m.beginDraftLocked();
  assert.deepEqual(m.skillDraft.rerolled, [false, false, false]);
});

test('only slots 5–8 are available until the corresponding skill card is picked', () => {
  const m = newMatch();
  assert.deepEqual(Object.entries(m.snapshot().skillUses).filter(([, uses]) => uses > 0).map(([id]) => id),
    ['boost40', 'boost30', 'boost20', 'boost10']);
  m.command({ type: 'skill', skill: 'scatter' });
  assert.equal(m.attackStacks, 0);
  assert.equal(m.stamina, 2000);

  m.beginDraftLocked();
  m.skillDraft.choices[1] = 'scatter';
  m.command({ type: 'choose_skill', draft: 1, index: 1, skill: 'scatter' });
  assert.equal(m.skillUses.scatter, SKILL_USES_PER_ROUND);
  assert.equal(m.skillUses.extra2, 0);
  assert.ok(!m.draftPool([]).includes('scatter'), 'unlocked slots no longer occupy card offers');
  m.command({ type: 'skill', skill: 'scatter' });
  fireLocked(m, 0, 45, 1000);
  assert.equal(m.shots.length, 3);
  beginTurnLocked(m, 0, false);
  assert.equal(m.skillUses.scatter, SKILL_USES_PER_ROUND);
  m.command({ type: 'restart' });
  assert.equal(m.skillUses.scatter, 0);
});

test('守护天使在装填时扣次数和体力，一发治疗弹落在自己附近才回血', () => {
  const m = newMatch();
  const [player, enemy] = m.actors;
  player.hp = 1300;
  assert.equal(m.snapshot().deputyWeapon.templateId, 17001);
  m.stamina = 109;
  m.command({ type: 'heal' });
  assert.equal(m.healsRemaining, 1);
  assert.equal(m.ballSkill, null);

  m.stamina = 2000;
  m.command({ type: 'charge_start' });
  m.command({ type: 'heal' });
  m.command({ type: 'heal' });
  assert.equal(m.charging, true);
  assert.equal(m.healsRemaining, 0);
  assert.equal(m.stamina, 1890);
  assert.equal(player.hp, 1300);
  assert.equal(m.phase, 'player');
  m.energy = 100;
  m.command({ type: 'pow' });
  assert.equal(m.powSelected, false);
  m.command({ type: 'skill', skill: 'boost40' });
  assert.deepEqual(m.selectedBuffs, []);
  m.update(0.04);
  m.update(0.04);
  m.update(0.04);
  m.command({ type: 'charge_release', value: 0.12 });
  assert.equal(m.shot.ballSkill, 'cure');
  assert.equal(m.shot.blastRadius, 60);
  assert.equal(m.shot.craterArt, '');
  assert.equal(m.volleyTotal, 1);
  runFlight(m);
  assert.equal(player.hp, 1800);
  assert.equal(enemy.hp, enemy.maxHp);
  assert.equal(m.lastImpact.healed, 500);
  assert.equal(m.lastImpact.damage, 0);
  assert.equal(m.stats.playerHeals, 1);
  assert.equal(m.terrain.craters.length, 0);
  beginTurnLocked(m, 0, false);
  assert.equal(m.healsRemaining, 0);
  assert.equal(m.ballSkill, null);
  m.command({ type: 'restart' });
  assert.equal(m.healsRemaining, 1);
});

test('守护天使入口互斥：非回合/无次数/飞机/POW/重复按键，出界结算为零', () => {
  const m = newMatch();
  const player = m.actors[0];
  player.hp = 1300;
  m.phase = 'enemy';
  m.command({ type: 'heal' });
  assert.equal(m.healsRemaining, 1, '非玩家回合不可装填');
  m.phase = 'player';

  m.canCarry = true;
  m.command({ type: 'carry', armed: true });
  assert.equal(m.carryArmed, true);
  m.command({ type: 'heal' });
  assert.equal(m.healsRemaining, 1, '飞机已选时不可装填');
  m.command({ type: 'carry', armed: false });
  m.energy = 100;
  m.command({ type: 'pow' });
  m.command({ type: 'heal' });
  assert.equal(m.healsRemaining, 1, 'POW 已选时不可装填');
  m.command({ type: 'pow' });

  m.healsRemaining = 0;
  m.command({ type: 'heal' });
  assert.equal(m.ballSkill, null, '无次数不可装填');
  m.healsRemaining = 1;
  m.command({ type: 'heal' });
  assert.equal(m.ballSkill, 'cure');
  m.command({ type: 'carry', armed: true });
  assert.equal(m.carryArmed, false, '装填后飞机不可再选');
  m.command({ type: 'heal' });
  assert.equal(m.stamina, 1890, '重复按键不重复扣体力');

  resolveImpactLocked(m, createProjectile({
    owner: 0, ballSkill: 'cure', blastRadius: 60, impact: 'out', x: -30, y: 300,
  }));
  assert.equal(player.hp, 1300, '出界不回血');
  assert.equal(m.lastImpact.healed, 0);
  assert.equal(m.lastImpact.damage, 0);
  assert.equal(m.terrain.craters.length, 0);
});

test('治疗弹回满即止，远离玩家落点时不加血', () => {
  for (const [force, expected] of [[48, 2000], [1120, 1850]]) {
    const m = newMatch();
    m.actors[0].hp = 1850;
    m.command({ type: 'heal' });
    assert.ok(fireLocked(m, 0, m.angle, force));
    runFlight(m);
    assert.equal(m.actors[0].hp, expected);
    assert.equal(m.lastImpact.healed, expected - 1850);
    assert.equal(m.terrain.craters.length, 0);
  }
});

test('picking a usable draft prop activates it, while a full-health heal is saved', () => {
  const m = newMatch();
  const player = m.actors[0];
  const pick = (id) => {
    m.beginDraftLocked();
    m.skillDraft.choices[1] = id;
    m.command({ type: 'choose_skill', draft: m.skillDraft.index, index: 1, skill: id });
  };
  pick('heal500');
  assert.equal(m.snapshot().draftInventory.heal500, 1);
  player.hp = 700;
  m.command({ type: 'use_draft_skill', skill: 'heal500' });
  assert.equal(player.hp, 1200);
  assert.equal(m.draftInventory.heal500, 1, 'owned after use');
  m.command({ type: 'use_draft_skill', skill: 'heal500' });
  assert.equal(player.hp, 1700, 'owned skill stays usable');
  pick('frost');
  assert.equal(m.snapshot().ballSkill, 'frost');
  assert.equal(m.draftInventory.frost, 1, 'owned after use');
  fireLocked(m, 0, 45, 1000);
  assert.equal(m.shot.ballSkill, 'frost');
  assert.equal(m.shot.blastRadius, ballFor(DRAFT_SKILLS.frost.ballId).radii);
});

test('draft tools stay owned and apply original recovery, stealth, energy and protection', () => {
  const m = newMatch();
  const player = m.actors[0];
  player.hp = 700;
  for (const id of ['heal500', 'teamHeal', 'hide', 'teamHide', 'rage', 'boost5', 'noHole']) m.draftInventory[id] = 1;
  const use = (skill) => m.command({ type: 'use_draft_skill', skill });
  use('heal500');
  use('heal500');
  use('teamHeal');
  assert.equal(player.hp, 2000, 'all three heals apply, capped at max HP');
  assert.equal(m.stamina, 1530);
  for (const id of ['heal500', 'teamHeal', 'hide', 'teamHide', 'rage', 'boost5', 'noHole']) {
    assert.equal(m.draftInventory[id], 1, `${id} still owned`);
  }
  assert.equal(m.phase, 'player');
  use('hide');
  assert.equal(player.hiddenTurns, 3);
  use('teamHide');
  assert.equal(player.hiddenTurns, 2);
  const visible = m.enemyTargetLocked().x;
  player.x += 35;
  assert.equal(m.enemyTargetLocked().x, visible);
  use('rage');
  assert.equal(m.energy, 50);
  use('boost5');
  assert.equal(sumBoostPercent(m.selectedBuffs), 0.05);
  use('noHole');
  const ground = m.terrain.solidCount();
  resolveImpactLocked(m, createProjectile({ owner: 1, x: player.x, y: player.y, impact: 'actor' }));
  assert.equal(m.lastImpact.noHole, true);
  assert.equal(m.lastImpact.damage, 340);
  assert.equal(m.terrain.solidCount(), ground);
  assert.equal(m.enemyTargetLocked().x, player.x, 'being hit reveals the character');
  beginTurnLocked(m, 0, false);
  assert.equal(player.noHole, false);
});

test('draft ice skips two turns, while nuclear and guided shots use their specified effects', () => {
  const m = newMatch();
  const enemy = m.actors[1];
  m.draftInventory.frost = 1;
  m.command({ type: 'use_draft_skill', skill: 'frost' });
  assert.ok(fireLocked(m, 0, 45, 1000));
  assert.equal(m.shot.ballSkill, 'frost');
  assert.equal(m.shot.blastRadius, 60);
  const ground = m.terrain.solidCount();
  const hit = { owner: 0, x: enemy.x, y: enemy.y, impact: 'actor' };
  resolveImpactLocked(m, createProjectile({ ...hit, ballSkill: 'frost' }));
  assert.equal(m.lastImpact.status, 'frozen');
  assert.equal(m.lastImpact.damage, 0);
  assert.equal(m.terrain.solidCount(), ground);
  for (let i = 0; i < 2; i++) {
    beginTurnLocked(m, 1, false);
    assert.equal(m.phase, 'resolve');
  }
  beginTurnLocked(m, 1, false);
  assert.equal(m.phase, 'enemy_move');
  assert.equal(enemy.frostTurns, null);
  enemy.frostTurns = 2;
  resolveImpactLocked(m, createProjectile(hit));
  assert.equal(m.lastImpact.status, 'thawed');
  assert.equal(m.lastImpact.damage, 0);

  beginTurnLocked(m, 0, false);
  m.draftInventory.nuke = 1;
  m.draftInventory.guide = 1;
  for (const skill of ['nuke', 'guide']) m.command({ type: 'use_draft_skill', skill });
  assert.ok(fireLocked(m, 0, 45, 1000));
  assert.equal(m.shot.blastRadius, 120);
  assert.equal(m.shot.craterArt, '4');
  assert.equal(m.shot.guided, true);
  resolveImpactLocked(m, createProjectile({ ...hit, guided: true }));
  assert.equal(m.lastImpact.damage, 170);
  const projectile = createProjectile({ x: 600, y: 370, vx: 100, vy: 140, guided: true, age: 0.3 });
  const target = { x: 720, y: 400, alive: true };
  stepProjectile(projectile, target, { isSolidRect: () => false }, 0);
  assert.equal(projectile.coasting, true);
  assert.ok(projectile.vx > 900);
});

test('async AI solver reproduces the synchronous plan exactly', async () => {
  const sync = newMatch(42);
  sync.endEnemyMoveLocked();
  const want = { ...sync.aiPlan };

  const asyncMatch = newMatch(42);
  let seen = null;
  asyncMatch.aiSolver = (job, done) => {
    seen = job;
    const best = solveShotForWeapon(
      job.shooter, job.target, job.wind, asyncMatch.terrain,
      { startAngle: job.startAngle, angleMin: job.angleMin, angleMax: job.angleMax },
      job.maxSeconds, job.forceMax,
    );
    setTimeout(() => done(best), 0);
  };
  asyncMatch.endEnemyMoveLocked();
  assert.equal(asyncMatch.aiPending, true, 'phase must wait for the worker');
  assert.equal(asyncMatch.phase, 'enemy_think');
  assert.equal(asyncMatch.aiPlan, null);
  assert.equal(seen.craters, 0, 'job carries the terrain crater count');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(asyncMatch.aiPending, false);
  assert.equal(asyncMatch.aiPlan.solvedAngle, want.solvedAngle);
  assert.equal(asyncMatch.aiPlan.solvedForce, want.solvedForce);
  assert.equal(asyncMatch.aiPlan.angle, want.angle);
  assert.equal(asyncMatch.aiPlan.force, want.force);
  assert.equal(asyncMatch.enemyAimTo, want.angle);
  assert.equal(asyncMatch.phase, 'enemy_think');
});

test('stale async AI results are ignored after reset', async () => {
  const m = newMatch(42);
  let done = null;
  m.aiSolver = (job, finish) => { done = finish; };
  m.endEnemyMoveLocked();
  const token = m.aiToken;
  m.reset();
  assert.ok(m.aiToken !== token, 'reset must invalidate in-flight searches');
  done({ angle: 10, force: 999, direction: 1, expected: null, solvedAngle: 10, solvedForce: 999 });
  assert.equal(m.aiPlan, null, 'stale plan must not land');
  assert.equal(m.aiPending, false);
});

test('enemy-aim event tolerates AI plans without expected sim result', () => {
  // 服务端固定弱机器人直接给出 angle/force，expected 为 null；aiPlanJson 曾在此处
  // 调用 simResultJson(null) 导致整局崩溃（真实玩家流程验收捕获）。
  const m = newMatch(42);
  m.aiSolver = (_job, done) => done({
    angle: 42, force: 1180, direction: -1,
    expected: null, solvedAngle: 42, solvedForce: 1180,
  });
  m.endEnemyMoveLocked();
  for (let i = 0; i < 200 && m.phase !== 'enemy_aim'; i += 1) m.update(PHYSICS_DT);
  assert.equal(m.phase, 'enemy_aim', 'AI 计划没有 expected 也应正常进入瞄准阶段');
  const events = m.eventsSince(0);
  assert.ok(events.some((e) => e.type === 'enemy-aim'), '应发出 enemy-aim 事件且不抛错');
});

test('worker timeout falls back to a playable default plan', () => {
  const m = newMatch(42);
  m.aiSolver = () => {}; // never answers
  m.endEnemyMoveLocked();
  for (let i = 0; i < 600 && m.aiPending; i += 1) m.update(PHYSICS_DT);
  assert.equal(m.aiPending, false, 'fallback must release the turn');
  assert.equal(m.aiPlan.angle, m.enemyWeapon().startAngle);
  assert.equal(m.aiPlan.force, 1200);
});

test('charge rises in five seconds, rebounds, and skips when held to zero', () => {
  assert.deepEqual([0, 4.95, 5, 5.05, 7.5, 10].map(chargeForce), [0, 1980, 2000, 1980, 1000, 0]);
  const m = newMatch();
  m.command({ type: 'charge_start', angle: -40, serial: 5 });
  assert.equal(m.angle, -22.5);
  m.update(0);
  assert.equal(m.charging, true);
  for (let i = 0; i < 125; i++) m.update(PHYSICS_DT);
  assert.ok(Math.abs(m.force - FORCE_MAX) < 1e-8);
  m.update(PHYSICS_DT);
  assert.ok(Math.abs(m.force - 1984) < 1e-8);
  for (let i = 0; i < 130 && m.charging; i++) m.update(PHYSICS_DT);
  assert.ok(m.time >= CHARGE_SWEEP_SECONDS * 2 - PHYSICS_DT);
  assert.equal(m.charging, false);
  assert.equal(m.turn, 1);
  assert.equal(m.stats.playerShots, 0);
});

test('a matching release samples the shared curve and keeps the locked angle', () => {
  const m = newMatch();
  m.command({ type: 'charge_start', angle: 90, serial: 5 });
  m.command({ type: 'aim_absolute', value: 33 });
  m.energy = ENERGY_MAX;
  m.command({ type: 'pow' });
  assert.equal(m.powSelected, true);
  for (let i = 0; i < 126; i++) m.update(PHYSICS_DT);
  m.command({ type: 'charge_cancel', serial: 4 });
  m.command({ type: 'charge_release', value: 5.05, serial: 4 });
  assert.equal(m.charging, true);
  m.command({ type: 'charge_release', value: 5.05, serial: 5 });
  assert.equal(m.lastPower, 1980);
  assert.equal(m.shots[0].elevation, 90);
  assert.equal(m.shots[0].pow, true);
  assert.equal(m.shots[0].craterArt, '391');
  m.command({ type: 'charge_release', value: 5.05, serial: 5 });
  assert.equal(m.stats.playerShots, 1);
  const releaseTicks = Math.round((THROW_RELEASE_SECONDS + CHARGE_RELEASE_HOLD_SECONDS) / PHYSICS_DT);
  assert.equal(m.actors[0].fireTimer, THROW_ANIM_SECONDS + CHARGE_RELEASE_HOLD_SECONDS);
  for (let tick = 0; tick < releaseTicks; tick += 1) {
    assert.equal(m.snapshot().shot, null, 'the projectile is hidden until the full release time');
    assert.equal(m.shot.age, 0);
    m.update(PHYSICS_DT);
  }
  assert.equal(m.snapshot().shot.force, 1980);
  assert.equal(m.eventsSince(0).filter((event) => event.type === 'sound' && event.data.name === 'fire').length, 1);
});

test('charge rejects an out-of-window time and cancels harmlessly', () => {
  const m = newMatch();
  m.command({ type: 'charge_start' });
  m.update(PHYSICS_DT);
  m.command({ type: 'charge_cancel' });
  assert.equal(m.charging, false);
  assert.equal(m.stats.playerShots, 0);
  m.command({ type: 'charge_start' });
  m.update(0.08);
  m.command({ type: 'charge_release', value: 5 });
  assert.ok(Math.abs(m.lastPower - 32) < 1e-9);
});

test('adding +2, +1 and scatter fires four three-way attacks in any selection order', () => {
  for (const first of ['extra1', 'extra2', 'scatter']) {
    const rest = ['extra1', 'extra2', 'scatter'].filter((id) => id !== first);
    for (const order of [[first, ...rest], [first, ...rest.reverse()]]) {
      const m = matchWithUnlockedSlots(...order);
      assert.equal(m.stamina, 2000);
      m.command({ type: 'charge_start', angle: 45, serial: 1 });
      m.update(PHYSICS_DT);
      for (const skill of order) m.command({ type: 'skill', skill });
      assert.equal(m.stamina, 1670);
      assert.equal(m.charging, true);
      assert.equal(m.stats.playerShots, 0);
      m.command({ type: 'charge_release', value: 0.125, serial: 1 });
      assert.equal(m.lastPower, 50);
      for (let wave = 0; wave < 4; wave++) {
        assert.deepEqual(m.shots.map((p) => p.elevation), [45, 40, 50]);
        assert.deepEqual(m.shots.map((p) => p.slot), [0, 1, 2].map((lane) => 3 * wave + lane));
        for (const shot of m.shots) shot.alive = false;
        finishFlightLocked(m);
      }
      assert.equal(m.stats.playerShots, 12);
      assert.equal(m.queuedShots.length, 0);
    }
  }
});

test('a lethal shot cancels in-flight shells and queued follow-up waves', () => {
  const m = matchWithUnlockedSlots('extra2', 'extra1', 'scatter');
  for (const skill of ['extra2', 'extra1', 'scatter']) m.command({ type: 'skill', skill });
  const target = m.actors[1];
  target.hp = 1;
  assert.equal(fireLocked(m, 0, 45, 1000), true);
  assert.equal(m.queuedShots.length, 9);
  m.throwRemaining = 0;
  Object.assign(m.shots[0], { x: target.x, y: target.y - 7, age: 0.12, vx: 0, vy: 0 });
  m.update(PHYSICS_DT);
  assert.equal(m.phase, 'resolve');
  assert.equal(m.pendingWinner, 0);
  assert.equal(m.queuedShots.length, 0);
  assert.equal(m.shots.length, 0);
  assert.equal(m.actors[0].fireTimer, 0);
  assert.equal(m.eventsSince(0).filter((e) => e.type === 'fire').length, 1);
  assert.equal(m.eventsSince(0).filter((e) => e.type === 'impact').length, 1);
});

test('throw origin turns with the actor, all three lanes release from one hand', () => {
  const a = { x: 500, y: 400, slope: 0 };
  for (const facing of [-1, 1]) {
    for (const angle of [20, 45, 65]) {
      assert.deepEqual(muzzlePoint(a, angle, facing), { x: 500 + facing * 30, y: 380 });
    }
    const m = newMatch();
    if (facing < 0) [m.actors[0].x, m.actors[1].x] = [m.actors[1].x, m.actors[0].x];
    assert.ok(fireLocked(m, 0, 45, 1000));
    const fire = m.eventsSince(0).find((event) => event.type === 'fire');
    assert.equal(fire.data.direction, facing);
    assert.equal(m.shot.direction, facing);
  }
  const box = { x: 500, y: 400 };
  for (const [dx, dy, hit] of [[0,-60,false],[0,-23,false],[0,-22,true],
    [-18,-5,false],[-17,-5,true],[17,-5,true],[18,-5,false],[0,12,true],[0,13,false]]) {
    assert.equal(intersectsPlayer(500 + dx, 400 + dy, box), hit);
  }
});

test('direct hits cut the actual support pixel and a second shell can cross the gap', () => {
  for (const [weapon, angle, force, normalDepth, specialDepth] of [
    ['sbrick-1', 22, 1160, 548, 553], ['stelevision-1', 54, 1180, 538, 542],
  ]) {
    for (const pow of [false, true]) {
      const m = newMatch(42);
      m.playerWeaponId = weapon;
      m.actors[0].weapon = weapon;
      if (pow) { m.powSelected = true; m.energy = 100; }
      const target = m.actors[1];
      const { x, y } = target;
      assert.equal(m.terrain.isSolid(x, y), true);
      fireLocked(m, 0, angle, force);
      for (let tick = 0; tick < 5; tick++) {
        assert.equal(m.snapshot().shot, null);
        assert.equal(m.shot.age, 0);
        m.update(PHYSICS_DT);
      }
      assert.equal(m.snapshot().shot.age, 0);
      runFlight(m);
      const hit = m.lastImpact;
      assert.equal(hit.type, 'actor');
      assert.equal(hit.damage, pow ? 510 : 340);
      assert.ok(hit.removed > 0);
      assert.deepEqual(m.terrain.craters.map(c => [c.x, c.y]), [[hit.x, hit.y]]);
      assert.equal(m.terrain.isSolid(x, y), false);
      assert.equal(target.falling, true);
      for (let i = 0; i < 40 && target.falling; i++) m.update(PHYSICS_DT);
      assert.equal(target.y, pow ? specialDepth : normalDepth);
      // Probe vertically through the original support with the real swept 6×6 shell.
      const probe = createProjectile({ x, y: y - 5, vy: 160, age: 1 });
      stepProjectile(probe, null, m.terrain, 0);
      assert.ok(probe.alive && probe.y > y);
    }
  }
});
