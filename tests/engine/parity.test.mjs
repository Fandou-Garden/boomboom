/**
 * Golden parity test: the expected values below pin down the current rules for
 * the same map, seed and commands. Any drift in ballistics, damage, carving or
 * the AI turn shows up here.
 *
 * 2026-11-29 起为 SIMPLE_DAMAGE_V1：命中伤害固定 D=340（普通）/ 510（大招
 * 与 +50% 增伤），不再有暴击与距离衰减；运行时只保留八个武器形态（极·黑白家电
 * ×4 与 极·司马砸缸×4），默认武器为司马砸缸（Ball 381/391，坑洞 381 / 391）。
 * 期望值按新规则重算，弹道 / 命中点 / 坑洞形状仍由原版物理决定，未做任何手工微调。
 *
 * Known, accepted deviation: Go's math.Sin and V8's Math.sin can differ by one
 * ulp, so raw (untruncated) muzzle coordinates may differ in the last bit. The
 * first flight checkpoint of the duel is compared with a 1e-9 tolerance for
 * that reason; every integer-valued result is exact.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { loadTerrainFromBytes } from '../../dist/js/engine/terrain.js';
import { Match } from '../../dist/js/engine/match.js';
import { evaluateVolleyForForce, solveForceForAngle } from '../../dist/js/ai.js';
import { DRAFT_ROUNDS, PHYSICS_DT } from '../../dist/js/engine/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function loadTerrain() {
  return loadTerrainFromBytes(new Uint8Array(readFileSync(path.join(ROOT, 'dist/data/1156.fore.map'))));
}

function runScenario({ seed = 42, setup, angle, force }) {
  const m = new Match({ terrain: loadTerrain(), seed, debug: true, clock: () => 0 });
  const start = m.seq;
  if (setup) setup(m);
  m.command({ type: 'fire', actor: 0, angle, force });
  for (let i = 0; i < 4000 && m.phase === 'flight'; i += 1) m.update(PHYSICS_DT);
  const s = m.snapshot();
  return {
    seq: s.seq,
    phase: s.phase,
    a0: s.actors[0],
    a1: s.actors[1],
    lastImpact: s.lastImpact,
    summary: s.lastPlayerSummary,
    energy: s.energy,
    craters: s.craters ? s.craters.length : 0,
    events: m.eventsSince(start).map((e) => `${e.seq}:${e.type}`),
  };
}

test('parity: straight shot goes out of the arena', () => {
  const r = runScenario({ angle: 45, force: 1200 });
  assert.equal(r.seq, 9);
  assert.equal(r.phase, 'resolve');
  assert.deepEqual(r.lastImpact, {
    x: 1904, y: 602, type: 'out', owner: 0, damage: 0, distance: 0,
    removed: 0, craterKind: '', craterArt: '', shell: 0, shells: 1,
  });
  assert.equal(r.summary, '第 1 回合 · 未命中');
  assert.equal(r.energy, 12);
  assert.deepEqual(r.events, ['5:fire', '6:sound', '7:sound', '8:impact', '9:volley-resolve']);
});

test('parity: connecting shot deals the fixed damage D', () => {
  const r = runScenario({ angle: 22, force: 1160 });
  // No extra 'sound' event on hit: the browser-only synth chime was removed
  // because the original Flash build has no standalone hit SoundID.
  assert.equal(r.seq, 9);
  assert.equal(r.a1.hp, 1660);
  assert.equal(r.lastImpact.damage, 340);
  assert.equal(r.lastImpact.type, 'actor');
  assert.equal(r.lastImpact.distance, Math.sqrt(26));
  assert.equal(r.lastImpact.craterArt, '381');
  assert.equal(r.lastImpact.removed, 1527);
  assert.equal(r.summary, '第 1 回合 · 命中 340 伤害');
  assert.equal(r.energy, 32);
});

test('parity: damage never crits and never varies with the seed', () => {
  const a = runScenario({ seed: 62, angle: 22, force: 1160 });
  const b = runScenario({ seed: 7, angle: 22, force: 1160 });
  assert.equal(a.lastImpact.damage, 340);
  assert.equal(b.lastImpact.damage, 340);
  assert.equal(a.lastImpact.critical, undefined, '不再有暴击');
  assert.equal(a.a1.hp, 1660);
  assert.equal(a.summary, '第 1 回合 · 命中 340 伤害');
});

// SOURCE: BallList.xml —— 司马砸缸的 Special 弹是 391（Radii 65、Crater 391、
// Amount 1）。SIMPLE_DAMAGE_V1 起 BallList 的 Power 不再参与伤害：
// 大招每个有效命中固定 round(D × 1.5) = 510，弹道/爆炸/坑洞仍用 Special 弹。
test('parity: POW fires the special ball with the fixed +50% damage', () => {
  const r = runScenario({
    setup: (m) => m.command({ type: 'pow', value: 100 }),
    angle: 22, force: 1160,
  });
  // 原版 039 是 doUseItemAnimation() 在「选中 POW / 技能生效」时播放，
  // 不在开炮时再响；因此引擎只保留炮弹自己的 ShootSound + BombSound。
  assert.equal(r.seq, 10);
  assert.deepEqual(r.events, [
    '5:pow-select', '6:fire', '7:sound', '8:sound', '9:impact', '10:volley-resolve',
  ]);
  assert.equal(r.lastImpact.damage, 510);
  assert.equal(r.lastImpact.type, 'actor');
  assert.equal(r.lastImpact.shell, 0);
  assert.equal(r.lastImpact.shells, 1);
  assert.equal(r.lastImpact.removed, 2298);
  assert.equal(r.lastImpact.craterKind, 'large');
  assert.equal(r.lastImpact.craterArt, '391');
  assert.equal(r.craters, 1);
  assert.equal(r.a1.hp, 1490);
  assert.equal(r.energy, 20);
  assert.equal(r.events.filter((e) => e.endsWith(':fire')).length, 1);
  assert.equal(r.summary, '第 1 回合 · 命中 510 伤害');
});

test('parity: carry teleport lands on the same point', () => {
  const r = runScenario({
    setup: (m) => {
      m.draftInventory.carry = 1;
      m.canCarry = true;
      m.command({ type: 'carry' });
    },
    angle: 45, force: 1200,
  });
  assert.equal(r.seq, 11);
  assert.equal(r.a0.x, 1773);
  assert.equal(r.a0.y, 586);
  assert.equal(r.lastImpact.type, 'carry');
  assert.equal(r.lastImpact.x, 1773);
  assert.equal(r.lastImpact.y, 594);
  assert.equal(r.summary, '第 1 回合 · 传送到落点');
  assert.deepEqual(r.events, [
    '5:carry', '6:fire', '7:sound', '8:translate', '9:sound', '10:impact', '11:volley-resolve',
  ]);
});

test('parity: full AI exchange (move, aim, fire, resolve, next turn)', () => {
  const m = new Match({ terrain: loadTerrain(), seed: 42, debug: true, clock: () => 0 });
  m.draftCount = DRAFT_ROUNDS;
  m.command({ type: 'fire', actor: 0, angle: 45, force: 1200 });
  const phases = [];
  let lastPhase = '';
  let steps = 0;
  for (; steps < 6000; steps += 1) {
    const s = m.snapshot();
    if (s.phase !== lastPhase) {
      lastPhase = s.phase;
      phases.push([steps, s.phase, s.seq]);
      if (s.phase === 'enemy_aim') {
        assert.equal(s.actors[1].x, 1595);
        assert.equal(s.actors[1].y, 528);
      }
      if (s.phase === 'flight' && s.turn === 1) {
        assert.equal(s.shots, null, 'the shell stays out of the world until the throw completes');
      }
    }
    if (s.turn === 1 && s.shot?.age === 0) {
      assert.ok(Math.abs(s.shot.y - 517.3650113272273) < 1e-9);
    }
    if (s.phase === 'player' && steps > 0) break;
    if (s.phase === 'over') break;
    m.update(PHYSICS_DT);
  }
  assert.equal(steps, 301);
  assert.deepEqual(phases, [
    [0, 'flight', 5], [68, 'resolve', 9], [118, 'enemy_move', 11], [136, 'enemy_think', 12],
    [159, 'enemy_aim', 13], [172, 'flight', 14], [247, 'resolve', 18], [301, 'player', 22],
  ]);
  const s = m.snapshot();
  assert.equal(s.phase, 'player');
  assert.equal(s.actors[0].hp, 1660);
  assert.equal(s.actors[1].hp, 2000);
  assert.equal(s.lastImpact.type, 'ground');
  assert.equal(s.lastImpact.damage, 340);
  assert.equal(s.lastImpact.owner, 1);

  const fires = m.eventsSince(0).filter((e) => e.type === 'fire');
  assert.equal(fires.length, 2);
  assert.equal(fires[0].data.volleyId, '1-0-0');
  assert.equal(fires[1].data.angle, 61.31384641409352);
  assert.equal(fires[1].data.force, 1301.502970668103);
  assert.equal(fires[1].data.volleyId, '1-1-6880');
});

test('1156: recommendation and actual splash agree in both height directions', () => {
  const cases = [
    { from: [240, 389], to: [1640, 522], force: 1220, x: 1700, y: 521 },
    { from: [1640, 522], to: [240, 389], force: 1480, x: 266, y: 392 },
  ];
  for (const { from, to, force, x, y } of cases) {
    const terrain = loadTerrain();
    const m = new Match({ terrain, seed: 42, debug: true });
    m.command({ type: 'debug_set_position', dir: 0, x: from[0] });
    m.command({ type: 'debug_set_position', dir: 1, x: to[0] });
    const [shooter, target] = m.actors;
    assert.deepEqual([shooter.x, shooter.y], from);
    assert.deepEqual([target.x, target.y], to);
    const angle = 20;
    const preview = evaluateVolleyForForce({
      shooter, target, terrain, angle, force, wind: 0, weapon: m.playerWeaponId,
    });
    m.command({ type: 'fire', actor: 0, angle, force });
    for (let i = 0; i < 400 && m.phase === 'flight'; i++) m.update(PHYSICS_DT);
    assert.equal(preview.hitType, 'splash');
    assert.equal(preview.impact, 'ground');
    assert.deepEqual([preview.impactX, preview.impactY], [x, y]);
    assert.deepEqual([m.lastImpact.type, m.lastImpact.x, m.lastImpact.y, m.lastImpact.damage],
      [preview.impact, preview.impactX, preview.impactY, preview.damage]);
  }
});

test('recommendation distinguishes a clear shot from a destructible obstacle', () => {
  const terrain = loadTerrain();
  const floor = 700;
  terrain.mask.fill(0);
  terrain.mask.fill(1, floor * terrain.width);
  const request = {
    shooter: { x: 240, y: floor, slope: 0 }, target: { x: 1400, y: floor, alive: true },
    terrain, angle: 22, wind: 0, weapon: 'sbrick-1',
  };
  const direct = solveForceForAngle(request);
  assert.equal(direct.reachable, true);
  assert.equal(direct.shotsToHit, 1);

  for (let y = 0; y < floor; y += 1) terrain.mask.fill(1, y * terrain.width + 780, y * terrain.width + 804);
  const blocked = solveForceForAngle(request);
  assert.equal(blocked.reachable, true);
  assert.equal(blocked.shotsToHit, 2);
  assert.equal(terrain.craters.length, 0, 'the preview must leave live terrain intact');
  assert.equal(terrain.isSolid(790, blocked.impactY - 120), true);
  const attempt = { ...request, force: blocked.force };
  const first = evaluateVolleyForForce(attempt);
  assert.equal(first.impact, 'ground');
  assert.equal(first.hit, false);
  assert.ok(terrain.carve(first.impactX, first.impactY, '381', 'medium').removed > 0);
  const next = evaluateVolleyForForce(attempt);
  assert.deepEqual([next.hitType, next.impactX, next.impactY], [blocked.hitType, blocked.impactX, blocked.impactY]);

  for (let y = 0; y < floor; y += 1) terrain.mask.fill(1, y * terrain.width + 780, y * terrain.width + 1050);
  assert.equal(solveForceForAngle(request).reachable, false);
});
