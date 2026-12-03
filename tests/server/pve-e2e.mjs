/**
 * 啵咕王城服务端权威链路验收（临时端口 + 临时 SQLite）。
 * 覆盖：副本 ID 校验、双关推进、阶段切换、只结算一次、失败重试、
 * 回房保留普通地图、普通对战不受副本污染、PVE 事件广播。
 * 运行：node tests/server/pve-e2e.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  return port;
}

async function startServer(port, dataDir) {
  const proc = spawn(TSX, ['server-node/src/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port),
      DDT_DATA_DIR: dataDir, DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'),
      DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d.toString(); process.stdout.write(`[server] ${d}`); });
  proc.stderr.on('data', (d) => { logs += d.toString(); process.stdout.write(`[server:err] ${d}`); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i += 1) {
    try { const r = await fetch(`${base}/healthz`); if (r.ok) return { proc, base, logs: () => logs }; } catch {}
    await sleep(150);
  }
  proc.kill('SIGKILL');
  throw new Error(`server did not start:\n${logs}`);
}

async function stopServer(handle) {
  if (!handle?.proc || handle.proc.exitCode !== null) return;
  const exited = new Promise((r) => handle.proc.once('exit', r));
  handle.proc.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (handle.proc.exitCode === null) handle.proc.kill('SIGKILL');
}

function client(base) {
  return {
    async get(p) {
      const r = await fetch(base + p, { cache: 'no-store' });
      const text = await r.text();
      let body; try { body = JSON.parse(text); } catch { body = text; }
      return { status: r.status, body };
    },
    async post(p, payload = {}) {
      const r = await fetch(base + p, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const text = await r.text();
      let body; try { body = JSON.parse(text); } catch { body = text; }
      return { status: r.status, body };
    },
  };
}

async function solveHit(state, mapId, fromIndex = 0) {
  const url = (rel) => `${pathToFileURL(path.join(ROOT, rel)).href}?v=33`;
  const { loadTerrainFromBytes } = await import(url('dist/js/engine/terrain.js'));
  const { solveShotForWeapon } = await import(url('dist/js/engine/ai.js'));
  const { WEAPON_DEFS } = await import(url('dist/js/engine/constants.js'));
  const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'dist', 'data', `${mapId}.fore.map`)));
  const terrain = loadTerrainFromBytes(bytes);
  const a = state.actors[fromIndex];
  const b = state.actors[1 - fromIndex];
  const weaponId = fromIndex === 1 ? state.enemyWeapon : state.weapon;
  return solveShotForWeapon(
    { x: a.x, y: a.y, slope: a.slope ?? 0, alive: true },
    { x: b.x, y: b.y, alive: true, hitRect: b.hitRect },
    state.wind ?? 0, terrain, WEAPON_DEFS[weaponId] || WEAPON_DEFS['sbrick-1'], 14, 2000,
  );
}

async function waitState(api, predicate, timeout = 30000, label = 'state') {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = (await api.get('/api/state')).body;
    if (predicate(s)) return s;
    await sleep(120);
  }
  const last = (await api.get('/api/state')).body;
  console.error(`[waitState] ${label} last=`, JSON.stringify({
    phase: last.phase, turn: last.turn, winner: last.winner,
    pve: last.pve, actor: last.actors?.[1] && { id: last.actors[1].id, hp: last.actors[1].hp, alive: last.actors[1].alive },
  }));
  throw new Error(`waitState timeout: ${label}`);
}

async function ensurePlayerTurn(api, timeout = 30000, label = 'player turn') {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = (await api.get('/api/state')).body;
    if (s.phase === 'player') return s;
    if (s.phase === 'skill_pick' && s.skillDraft?.choices?.length) {
      await api.post('/api/command', {
        type: 'choose_skill', draft: s.skillDraft.index, index: 0, skill: s.skillDraft.choices[0],
      });
    }
    await sleep(120);
  }
  throw new Error(`ensurePlayerTurn timeout: ${label}`);
}

async function killBoss(api, mapId, label) {
  let s = await ensurePlayerTurn(api, 30000, `${label}: player turn`);
  assert.equal((await api.post('/api/command', { type: 'debug_set_hp', actor: 1, hp: 1 })).status, 200);
  s = (await api.get('/api/state')).body;
  const plan = await solveHit(s, mapId);
  assert.ok(Number.isFinite(plan.angle) && Number.isFinite(plan.force), `${label}: solver invalid`);
  assert.equal((await api.post('/api/command', {
    type: 'fire', actor: 0, angle: plan.angle, force: plan.force,
  })).status, 200, `${label}: fire rejected`);
}

async function subscribe(base) {
  const controller = new AbortController();
  const events = [];
  const ready = fetch(`${base}/api/events`, { signal: controller.signal }).then(async (res) => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const type = block.match(/^event: (.+)$/m)?.[1];
        const data = block.match(/^data: (.+)$/m)?.[1];
        if (type && data) {
          try { events.push({ type, data: JSON.parse(data) }); } catch {}
        }
      }
    }
  }).catch(() => {});
  return { events, close: () => controller.abort(), ready };
}

function dbHandle(dataDir) { return new DatabaseSync(path.join(dataDir, 'ddt.sqlite')); }

function countBoards(db, battleId) {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM reward_boards WHERE battle_id = ?').get(battleId).n);
}

async function forcePlayerLoss(api, mapId) {
  await ensurePlayerTurn(api, 30000, 'loss: player turn');
  // 先用玩家一次必然出界的发射把回合交给首领；随后在 enemy_aim 阶段用
  // 权威 debug fire 打一发必中的敌方炮弹，避免依赖首领随机预警命中。
  assert.equal((await api.post('/api/command', { type: 'fire', actor: 0, angle: 0, force: 320 })).status, 200);
  const s = await waitState(api, (x) => x.phase === 'enemy_aim' || x.phase === 'enemy_move', 20000, 'loss: enemy turn');
  assert.equal((await api.post('/api/command', { type: 'debug_set_hp', actor: 0, hp: 1 })).status, 200);
  const plan = await solveHit(s, mapId, 1);
  assert.ok(Number.isFinite(plan.angle) && Number.isFinite(plan.force), 'loss: solver invalid');
  assert.equal((await api.post('/api/command', {
    type: 'fire', actor: 1, angle: plan.angle, force: plan.force,
  })).status, 200, `loss: enemy fire rejected: ${JSON.stringify(s.enemyWeapon)}`);
  return waitState(api, (x) => x.winner !== null && x.winner !== undefined, 30000, 'loss: winner');
}

async function main() {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddt-pve-api-'));
  const handle = await startServer(port, dataDir);
  const api = client(handle.base);
  const eventsSub = await subscribe(handle.base);
  try {
    const room0 = (await api.get('/api/server/room')).body.room;
    assert.equal((await api.post('/api/server/room/map', { mapId: '1001' })).status, 200);
    const room = (await api.get('/api/server/room')).body.room;
    assert.equal(room.mapId, '1001');

    // 非法副本 / 客户端指定关卡必须被拒。
    const bad = await api.post('/api/server/room/start', { dungeonId: 'not-a-dungeon' });
    assert.equal(bad.status, 400);
    const forged = await api.post('/api/server/room/start', { dungeonId: 'gulu-kingdom', stageId: 'king', mapId: '1076' });
    assert.equal(forged.status, 200, 'API 应忽略 stageId');
    const first = (await api.get('/api/state')).body;
    assert.equal(first.pve.stageId, 'barlow');
    assert.equal(first.pve.mapId, '1073');
    assert.equal(first.actors[1].id, '1103');
    assert.equal(first.actors[1].hp, 17000);
    const battleId = (await api.get('/healthz')).body.battleId;
    assert.equal(first.mapId, '1073');
    assert.equal(first.battleId, battleId);
    assert.equal(first.canCarry, true);
    assert.equal(first.skillUses.extra2 > 0, true);

    const db = dbHandle(dataDir);
    try {
      assert.equal(db.prepare('SELECT dungeon_id, stage_id FROM battles WHERE id = ?').get(battleId).dungeon_id, 'gulu-kingdom');
      assert.equal(countBoards(db, battleId), 0);

      await killBoss(api, '1073', 'barlow');
      const king = await waitState(api, (x) => x.pve?.stageId === 'king', 30000, 'king stage');
      assert.equal(king.actors[1].id, '1105');
      assert.equal(king.actors[1].hp, 30000);
      assert.equal(king.winner, null, '中间关不得判胜');
      assert.equal(king.mapId, '1076');
      assert.equal(king.battleId, battleId);
      assert.equal(countBoards(db, battleId), 0, '巴罗夫死亡不得创建奖励盘');
      const stageRow = db.prepare('SELECT dungeon_id, stage_id, status FROM battles WHERE id = ?').get(battleId);
      assert.equal(stageRow.stage_id, 'king');
      assert.equal(stageRow.status, 'active');

      await killBoss(api, '1076', 'king-phase-1');
      const phase2 = await waitState(api, (x) => x.pve?.phaseIndex === 1, 30000, 'king phase 2');
      assert.equal(phase2.actors[1].id, '1106');
      assert.equal(phase2.actors[1].hp, 20000);
      assert.equal(phase2.winner, null);
      assert.equal(countBoards(db, battleId), 0);

      await killBoss(api, '1076', 'king-phase-2');
      const won = await waitState(api, (x) => x.winner === 0, 30000, 'final win');
      assert.equal(won.pve.stageId, 'king');
      const finished = db.prepare('SELECT status, winner, dungeon_id, stage_id FROM battles WHERE id = ?').get(battleId);
      assert.equal(finished.status, 'finished');
      assert.equal(finished.winner, 0);
      assert.equal(finished.dungeon_id, 'gulu-kingdom');
      assert.equal(finished.stage_id, 'king');
      assert.equal(countBoards(db, battleId), 1, '最终胜利只结算一次');
      const wallet1 = (await api.get('/api/server/player')).body.wallet.coins;
      await sleep(1200);
      assert.equal(countBoards(db, battleId), 1, '等待后仍只有一张奖励盘');
      assert.equal((await api.get('/api/server/player')).body.wallet.coins, wallet1, '等待后不重复发奖');
    } finally { db.close(); }

    // 失败重试：新开副本，把玩家打输，再 leave + 重新开始。
    await api.post('/api/server/room/leave', {});
    const replayStart = await api.post('/api/server/room/start', { dungeonId: 'gulu-kingdom' });
    assert.equal(replayStart.status, 200);
    const lost = await forcePlayerLoss(api, '1073');
    assert.equal(lost.winner, 1);
    const lostBattle = (await api.get('/healthz')).body.battleId;
    const db2 = dbHandle(dataDir);
    try {
      assert.equal(db2.prepare('SELECT status, winner FROM battles WHERE id = ?').get(lostBattle).winner, 1);
      assert.equal(countBoards(db2, lostBattle), 0, '失败不创建奖励盘');
    } finally { db2.close(); }
    await api.post('/api/server/room/leave', {});
    const retried = await api.post('/api/server/room/start', { dungeonId: 'gulu-kingdom' });
    assert.equal(retried.status, 200);
    assert.notEqual(retried.body.battleId, lostBattle);
    const retryState = (await api.get('/api/state')).body;
    assert.equal(retryState.pve.stageId, 'barlow', '重试回到首关');
    await api.post('/api/server/room/leave', {});

    for (const [dungeonId, firstMap, bossMap] of [
      ['amber-nest', '1901', '1902'], ['clockwork-keep', '1911', '1912'],
    ]) {
      const started = await api.post('/api/server/room/start', { dungeonId });
      assert.equal(started.status, 200, dungeonId);
      const { battleId } = started.body;
      const opening = (await api.get('/api/state')).body;
      assert.equal(opening.pve.mapId, firstMap);
      assert.ok(opening.pve.visual && opening.actors[1].hitRect);
      const wrongDungeon = await api.post('/api/server/room/start', { dungeonId: 'gulu-kingdom' });
      assert.equal(wrongDungeon.status, 409);
      assert.equal((await api.post('/api/server/room/start', { dungeonId })).body.battleId, battleId);

      await killBoss(api, firstMap, `${dungeonId}: wave 1`);
      const wave = await waitState(api, (x) => x.pve?.phaseIndex === 1, 20000, `${dungeonId}: wave 2`);
      assert.equal(wave.pve.mapId, firstMap);
      assert.notEqual(wave.actors[1].id, opening.actors[1].id);
      assert.equal(wave.winner, null);
      await killBoss(api, firstMap, `${dungeonId}: wave 2`);
      const boss = await waitState(api, (x) => x.pve?.mapId === bossMap, 20000, `${dungeonId}: boss`);
      assert.equal(boss.winner, null);
      assert.equal((await api.get('/healthz')).body.battleId, battleId);
      const dungeonDb = dbHandle(dataDir);
      try {
        assert.equal(countBoards(dungeonDb, battleId), 0);
        await killBoss(api, bossMap, `${dungeonId}: final`);
        const winner = await waitState(api, (x) => x.winner === 0, 20000, `${dungeonId}: finish`);
        assert.equal(winner.pve.mapId, bossMap);
        assert.equal(countBoards(dungeonDb, battleId), 1);
      } finally { dungeonDb.close(); }
      const rewards = await api.get(`/api/server/battles/${battleId}/rewards`);
      assert.equal(rewards.body.board.cards.length, 9);
      await api.post('/api/server/room/leave', {});
      console.log(`[pve-api] ${dungeonId}: 双批杂兵 → 首领 → 九宫格结算`);
    }

    // 回房后普通地图保留，普通对战没有 PVE 元数据。
    const roomAfter = (await api.get('/api/server/room')).body.room;
    assert.equal(roomAfter.mapId, '1001', '回房后保留普通对战地图');
    const normal = await api.post('/api/server/room/start', {});
    assert.equal(normal.status, 200);
    const normalState = (await api.get('/api/state')).body;
    assert.equal(normalState.pve, null);
    assert.ok(normalState.actors[1].name && !String(normalState.actors[1].id).match(/^110[356]$/));

    const stageEvents = eventsSub.events.filter((e) => e.type === 'game' && e.data?.type === 'pve_stage');
    const phaseEvents = eventsSub.events.filter((e) => e.type === 'game' && e.data?.type === 'pve_phase');
    const attackEvents = eventsSub.events.filter((e) => e.type === 'game' && e.data?.type === 'pve_attack');
    assert.equal(stageEvents.length, 3);
    assert.equal(phaseEvents.length, 3);
    assert.ok(attackEvents.length >= 1, `应有 pve_attack，实际 ${attackEvents.length}`);
    console.log(`[pve-api] 通过：端口 ${port}，临时库 ${dataDir}`);
    console.log(`[pve-api] 事件：pve_stage=${stageEvents.length} pve_phase=${phaseEvents.length} pve_attack=${attackEvents.length}`);
  } finally {
    eventsSub.close();
    await stopServer(handle);
  }
}

main().catch((e) => { console.error('[pve-api] 失败:', e.stack || e.message); process.exitCode = 1; });
