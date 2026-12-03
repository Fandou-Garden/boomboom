import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { solveShotInRange } from '../../dist/js/engine/ai.js';
import { CHARGE_RATE, FORCE_MAX, SKILL_ORDER } from '../../dist/js/engine/constants.js';
import { applyPveSetup } from '../../dist/js/engine/index.js';
import { Match } from '../../dist/js/engine/match.js';
import { intersectsPlayer } from '../../dist/js/engine/physics.js';
import { createPveAiSolver, firstPveStage, nextPveStage } from '../../dist/js/engine/pve.js';
import { loadTerrainFromBytes } from '../../dist/js/engine/terrain.js';
import { RemoteMatch } from '../../dist/js/net-client.js';

function startStage(stage, weapon = 'sbrick-1') {
  const data = new URL(`../../dist/data/${stage.mapId}.fore.map`, import.meta.url);
  const raw = readFileSync(data);
  assert.deepEqual(gunzipSync(readFileSync(new URL(`${data.href}.gz`))), raw);
  const match = new Match({ terrain: loadTerrainFromBytes(raw), seed: 5028, lowPower: true });
  assert.equal(applyPveSetup(match, { dungeonId: stage.dungeonId, stageId: stage.id }), '');
  match.aiSolver = createPveAiSolver({ match });
  assert.equal(match.command({ type: 'select_weapon', weapon }), '');
  return match;
}

function tickUntil(match, condition) {
  for (let i = 0; i < 380 && !condition(); i += 1) match.update(0.04);
  assert.ok(condition(), `等待回合状态超时，当前 ${match.phase}`);
}

function firePlayerShot(match) {
  const weapon = match.playerWeapon();
  const plan = solveShotInRange(
    ...match.actors, match.wind, match.terrain, weapon.startAngle,
    Math.max(35, weapon.angleMin), Math.min(weapon.angleMax, 67), 13, FORCE_MAX,
  );
  assert.equal(match.command({ type: 'skill', skill: 'boost40' }), '');
  assert.equal(match.command({ type: 'aim_absolute', value: plan.angle }), '');
  assert.equal(match.command({ type: 'charge_start' }), '');
  let remaining = plan.force / CHARGE_RATE;
  while (remaining > 1e-8) {
    const step = Math.min(remaining, 0.04);
    match.update(step);
    remaining -= step;
  }
  assert.equal(match.command({ type: 'charge_release', value: plan.force / CHARGE_RATE }), '');
}

for (const [dungeonId, weapon] of [['amber-nest', 'sbrick-1'], ['clockwork-keep', 'stelevision-1']]) {
  test(`${dungeonId} 用普通蓄力和实弹打完两关`, () => {
    let stage = firstPveStage(dungeonId);
    for (let i = 0; i < 2; i += 1) {
      const match = startStage(stage, weapon);
      const [player, enemy] = match.actors;
      assert.ok(player.grounded && enemy.grounded);
      const rect = enemy.hitRect;
      assert.ok(intersectsPlayer(enemy.x, enemy.y + rect.y + 3, enemy));
      for (let shot = 0; shot < 12 && match.phase !== 'over'; shot += 1) {
        tickUntil(match, () => match.phase === 'over' || !match.anyFallingLocked());
        if (match.phase === 'over') break;
        assert.equal(match.phase, 'player');
        firePlayerShot(match);
        tickUntil(match, () => ['player', 'over'].includes(match.phase));
        assert.equal(match.skillDraft, null);
      }
      assert.equal(match.phase, 'over');
      assert.ok(match.stats.playerHits > 0);
      assert.ok(match.terrain.craters.length > 0);
      const events = match.eventsSince(0);
      if (i === 0) {
        assert.equal(events.filter((e) => e.type === 'pve_phase').length, 1);
        const transitions = events.filter((e) => e.type === 'pve_stage');
        assert.equal(transitions.length, 1);
        assert.equal(match.winner, null);
        assert.ok(!events.some((e) => e.type === 'gameover'));
        stage = nextPveStage(stage.id);
        assert.equal(transitions[0].data.to, stage.id);
        assert.equal(transitions[0].data.mapId, stage.mapId);
      } else {
        assert.equal(match.winner, 0);
        assert.equal(events.filter((e) => e.type === 'gameover').length, 1);
      }
    }
  });
}

test('副本首回合开放经典道具与飞机，换回合继续使用', () => {
  const match = startStage(firstPveStage('gulu-kingdom'));
  assert.ok(SKILL_ORDER.every(id => match.skillUses[id] > 0));
  assert.ok(match.canCarry);
  assert.equal(match.command({ type: 'carry', armed: true }), '');
  assert.equal(match.command({ type: 'charge_start' }), '');
  match.update(0.04);
  assert.equal(match.command({ type: 'charge_release', value: 0.04 }), '');
  assert.equal(match.shots[0].carry, true);
  assert.equal(match.canCarry, false);
  tickUntil(match, () => match.phase === 'player' && match.round === 2);
  assert.ok(match.canCarry);
  assert.equal(match.skillDraft, null);
  assert.ok(SKILL_ORDER.every(id => match.skillUses[id] > 0));
});

test('巴罗夫开局过滤待机、其他战斗或其他地图的快照', async (t) => {
  const original = { window: globalThis.window, location: globalThis.location, EventSource: globalThis.EventSource };
  const source = new EventTarget();
  source.close = () => {};
  globalThis.window = { setTimeout, clearTimeout };
  globalThis.location = { protocol: 'http:' };
  globalThis.EventSource = class { constructor() { return source; } };
  const stage = firstPveStage('gulu-kingdom');
  const stageMatch = startStage(stage);
  const expectedScene = { battleId: 'battle-1', mapId: '1073', dungeonId: stage.dungeonId, stageId: stage.id };
  const match = new RemoteMatch({ expectedScene });
  t.after(() => {
    match.dispose();
    Object.assign(globalThis, original);
  });
  const send = (data) => source.dispatchEvent(new MessageEvent('state', { data: JSON.stringify({ data }) }));
  const state = { ...stageMatch.snapshot(), ...expectedScene };
  const wrongGround = loadTerrainFromBytes(readFileSync(new URL('../../dist/data/1001.fore.map', import.meta.url)));
  const idle = new Match({ terrain: wrongGround }).snapshot();
  assert.ok(stageMatch.terrain.isSolid(idle.actors[0].x, idle.actors[0].y - 25));
  for (const stale of [
    { ...idle, phase: 'idle' }, { ...state, battleId: 'battle-2' },
    { ...state, mapId: '1001' }, { ...state, pve: null },
  ]) {
    send(stale);
    assert.equal(match.phase, 'loading');
  }
  send(state);
  await match.ready();
  assert.equal(match.phase, 'player');
  assert.equal(match.enemy.id, '1103');
  assert.ok(!stageMatch.terrain.isSolid(match.player.x, match.player.y - 25));
});

test('蚁后近身震荡以同一范围预警和结算', () => {
  const match = startStage(nextPveStage('amber-tunnels'));
  const [player, enemy] = match.actors;
  player.x = enemy.x - 190;
  player.y = match.terrain.findGroundY(player.x, 0, match.terrain.height - 1).y;
  match.turn = 1;
  match.pve.attackIndex = 1;
  match.endEnemyMoveLocked();
  tickUntil(match, () => match.phase === 'enemy_aim');
  assert.deepEqual(match.snapshot().pve.warningRange, { x: enemy.x, radius: 300 });
  assert.equal(player.hp, 2000);
  tickUntil(match, () => match.phase === 'resolve');
  assert.equal(player.hp, 1760);
  assert.equal(match.stats.enemyShots, 0);
  assert.equal(match.snapshot().pve.warningRange, null);
});

test('城主修复消耗敌方行动且每局一次', () => {
  const match = startStage(nextPveStage('keep-courtyard'));
  const enemy = match.actors[1];
  enemy.hp = 530;
  match.turn = 1;
  match.pve.attackIndex = 1;
  match.endEnemyMoveLocked();
  tickUntil(match, () => match.phase === 'resolve');
  assert.equal(enemy.hp, 740);
  assert.equal(match.stats.enemyShots, 0);
  match.pve.attackIndex = 4;
  match.endEnemyMoveLocked();
  tickUntil(match, () => match.phase === 'flight');
  assert.equal(enemy.hp, 740);
  assert.equal(match.stats.enemyShots, 1);
});

test('巴罗夫在源码危险区域内预警，蓄势完成才结算范围伤害', () => {
  const match = startStage(firstPveStage('gulu-kingdom'));
  const [player] = match.actors;
  const scale = match.pve.sourceScale.x;
  player.x = 640 * scale;
  player.y = match.terrain.findGroundY(player.x, 0, match.terrain.height - 1).y;
  match.turn = 1;
  match.endEnemyMoveLocked();
  tickUntil(match, () => match.phase === 'enemy_aim');
  assert.ok(Math.abs(match.snapshot().pve.warningRange.x - 740 * scale) < 0.001);
  assert.ok(Math.abs(match.snapshot().pve.warningRange.radius - 260 * scale) < 0.001);
  assert.equal(player.hp, 2000);
  tickUntil(match, () => match.phase === 'resolve');
  assert.equal(player.hp, 1660);
  assert.equal(match.stats.enemyShots, 0);
});

test('啵咕国王先独立治疗，变身后发射冰冻弹', () => {
  const match = startStage(nextPveStage('barlow'));
  const [player, enemy] = match.actors;
  match.command({ type: 'heal' });
  assert.equal(match.healsRemaining, 0, '本图已用守护天使');
  player.x = 400;
  player.y = match.terrain.findGroundY(player.x, 0, match.terrain.height - 1).y;
  match.turn = 1;
  match.pve.attackIndex = 2;
  enemy.hp -= 9000;
  match.endEnemyMoveLocked();
  tickUntil(match, () => match.phase === 'enemy_aim');
  assert.equal(enemy.hp, enemy.maxHp - 9000);
  tickUntil(match, () => match.phase === 'resolve');
  assert.equal(enemy.hp, enemy.maxHp - 9000 + 1200, 'scaled heal 1200 (source 7000)');
  assert.equal(match.pve.healsUsed, 1, 'heal consumes one enemy action');
  assert.equal(match.stats.enemyShots, 0);

  match.defeatLocked(enemy);
  assert.equal(match.advancePveLocked(), false);
  assert.equal(match.healsRemaining, 0, '同图首领变身保持当前次数');
  match.pve.attackIndex = 1;
  match.endEnemyMoveLocked();
  tickUntil(match, () => match.phase === 'flight');
  assert.equal(enemy.id, '1106');
  assert.equal(match.shots[0].ballSkill, 'frost');
});

test('守护天使次数跨关重新初始化', () => {
  const first = startStage(firstPveStage('gulu-kingdom'));
  first.command({ type: 'heal' });
  assert.equal(first.healsRemaining, 0);
  const next = startStage(nextPveStage('barlow'));
  assert.equal(next.healsRemaining, 1, '新关卡重新给一次');
});

test('啵咕王城整场免坑：实弹命中不改地形位图', () => {
  for (const stage of [firstPveStage('gulu-kingdom'), nextPveStage('barlow')]) {
    const match = startStage(stage);
    const before = match.terrain.solidCount();
    firePlayerShot(match);
    for (let i = 0; i < 900 && match.phase !== 'player'; i += 1) match.update(0.04);
    assert.equal(match.terrain.solidCount(), before, `${stage.id}: 地形不应被挖坑`);
    assert.equal(match.terrain.craters.length, 0, `${stage.id}: 不应产生坑洞`);
  }
});
