/**
 * 啵咕王城 + 加载优化浏览器验收。
 *
 * 同时覆盖 Node 服务端版和 dist 静态站：
 *  - 冷启动到房间首屏：零个战斗逐帧图 / 炮弹 / 完整地图 / NPC 请求；
 *  - 点 PvE 开局：只加载当前武器、1073 地图与当前关卡；
 *  - 巴罗夫过关转场：只加载 1076 当前关，不重复拉 1073；
 *  - 两场首领战、失败重试、回房与普通对战；
 *  - 用 Chrome requestfinished 响应头 content-length 记录实测请求数与字节。
 *
 * 运行：node tests/pve_loading.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  return port;
}

async function startNodeServer(port, dataDir) {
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
  proc.stdout.on('data', (d) => { logs += d.toString(); });
  proc.stderr.on('data', (d) => { logs += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i += 1) {
    try { if ((await fetch(`${base}/healthz`)).ok) return { proc, base, logs: () => logs }; } catch {}
    await sleep(150);
  }
  throw new Error(`server did not start:\n${logs}`);
}

function startStaticServer(port) {
  const proc = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'dist')], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  return { proc, base: `http://127.0.0.1:${port}` };
}

async function stopServer(handle) {
  if (!handle?.proc || handle.proc.exitCode !== null) return;
  const exited = new Promise((r) => handle.proc.once('exit', r));
  handle.proc.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (handle.proc.exitCode === null) handle.proc.kill('SIGKILL');
}

async function post(base, p, body = {}) {
  const res = await fetch(base + p, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, body: data };
}

async function apiState(base) { return (await fetch(`${base}/api/state`)).json(); }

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
    { x: b.x, y: b.y, alive: true },
    state.wind ?? 0, terrain, WEAPON_DEFS[weaponId] || WEAPON_DEFS['sbrick-1'], 14, 2000,
  );
}

async function ensurePlayerTurn(base) {
  for (let i = 0; i < 300; i += 1) {
    const s = await apiState(base);
    if (s.phase === 'player') return s;
    if (s.phase === 'skill_pick' && s.skillDraft?.choices?.length) {
      await post(base, '/api/command', {
        type: 'choose_skill', draft: s.skillDraft.index, index: 0, skill: s.skillDraft.choices[0],
      });
    }
    await sleep(120);
  }
  throw new Error('等待玩家回合超时');
}

async function serverKillBoss(base, mapId, label) {
  const s = await ensurePlayerTurn(base);
  assert.equal((await post(base, '/api/command', { type: 'debug_set_hp', actor: 1, hp: 1 })).status, 200);
  const plan = await solveHit(s, mapId, 0);
  assert.ok(Number.isFinite(plan.angle) && Number.isFinite(plan.force), `${label}: 弹道求解失败`);
  assert.equal((await post(base, '/api/command', {
    type: 'fire', actor: 0, angle: plan.angle, force: plan.force,
  })).status, 200, `${label}: fire 被拒`);
}

async function serverForceLoss(base) {
  await ensurePlayerTurn(base);
  assert.equal((await post(base, '/api/command', { type: 'fire', actor: 0, angle: 0, force: 320 })).status, 200);
  let s;
  for (let i = 0; i < 200; i += 1) {
    s = await apiState(base);
    if (s.phase === 'enemy_aim' || s.phase === 'enemy_move') break;
    await sleep(80);
  }
  assert.ok(s && ['enemy_aim', 'enemy_move'].includes(s.phase), '未进入敌方回合');
  assert.equal((await post(base, '/api/command', { type: 'debug_set_hp', actor: 0, hp: 1 })).status, 200);
  const plan = await solveHit(s, '1073', 1);
  assert.equal((await post(base, '/api/command', {
    type: 'fire', actor: 1, angle: plan.angle, force: plan.force,
  })).status, 200);
}

// ---------------------------------------------------------------- 静态站本地引擎

async function localState(page) {
  return page.evaluate(() => JSON.parse(window.__GUNNY_ENGINE__.snapshot()));
}

async function localCommand(page, body) {
  return page.evaluate((b) => window.__GUNNY_ENGINE__.command(JSON.stringify(b)), body);
}

async function localEnsurePlayerTurn(page) {
  for (let i = 0; i < 300; i += 1) {
    const s = await localState(page);
    if (s.phase === 'player') return s;
    if (s.phase === 'skill_pick' && s.skillDraft?.choices?.length) {
      await localCommand(page, {
        type: 'choose_skill', draft: s.skillDraft.index, index: 0, skill: s.skillDraft.choices[0],
      });
    }
    await sleep(120);
  }
  throw new Error('静态站等待玩家回合超时');
}

async function localKillBoss(page, mapId, label) {
  const s = await localEnsurePlayerTurn(page);
  assert.equal(await localCommand(page, { type: 'debug_set_hp', actor: 1, hp: 1 }), '', `${label}: setHp`);
  const plan = await solveHit(s, mapId, 0);
  assert.equal(await localCommand(page, {
    type: 'fire', actor: 0, angle: plan.angle, force: plan.force,
  }), '', `${label}: fire`);
}

// ---------------------------------------------------------------- 网络计量

async function attachNetwork(page) {
  // Puppeteer 的 requestfinished 在导航前挂上即可覆盖整段加载；content-length
  // 是本地静态服务/Express 实际响应头，作为实测响应字节数（不含 TCP 开销）。
  const finished = [];
  page.on('requestfinished', (req) => {
    const res = req.response();
    const len = Number(res?.headers()?.['content-length'] || 0);
    finished.push({ url: req.url(), bytes: len });
  });
  page.on('requestfailed', (req) => finished.push({ url: req.url(), bytes: 0 }));
  return {
    mark: () => ({ index: finished.length, bytes: finished.reduce((n, r) => n + r.bytes, 0) }),
    slice: (from) => finished.slice(from.index),
    all: () => finished.slice(),
  };
}

const pathOf = (url) => { try { return new URL(url).pathname; } catch { return url; } };
const BATTLE_ASSET = /(\/assets\/balls\/|\/assets\/arm\/|\/assets\/blastout|\/assets\/character-player-sheet\.png|\/assets\/shell-bomb\.png|\/assets\/projectile-carry\.png|\/assets\/crater-|\/assets\/map-\d+-(fore\.webp|back\.jpg)|\/data\/\d+\.fore\.map)/;

function report(label, rows) {
  const bytes = rows.reduce((n, r) => n + r.bytes, 0);
  console.log(`[pve-loading] ${label}: ${rows.length} 请求 / ${bytes} bytes`);
  return { count: rows.length, bytes };
}

async function waitRoom(page) {
  await page.waitForFunction(() => {
    const l = document.getElementById('ddtServerLayer');
    return l && !l.hidden && !!document.querySelector('[data-action="start-pve"]');
  }, { timeout: 60000 });
  await sleep(250);
}

async function waitActor(page, id, base = null) {
  try {
    await page.waitForFunction((npcId) => {
      const s = window.__GUNNY_TEST__?.snapshot?.();
      return s?.actors?.[1]?.id === npcId && s?.phase === 'player';
    }, { timeout: 60000 }, id);
  } catch (error) {
    const raw = await page.evaluate(() => {
      const s = window.__GUNNY_TEST__?.snapshot?.();
      return {
        url: location.href,
        backend: window.__GUNNY_BACKEND__,
        layerHidden: document.getElementById('ddtServerLayer')?.hidden,
        test: !!window.__GUNNY_TEST__,
        battleError: window.__GUNNY_BATTLE_ERROR__ || '',
        bootError: window.__GUNNY_BOOT_ERROR__ || '',
        snap: s ? { phase: s.phase, winner: s.winner, actor1: s.actors?.[1]?.id, hp1: s.actors?.[1]?.hp } : null,
        net: window.__GUNNY_TEST__?.netState?.() || null,
        hidden: document.hidden,
        visibility: document.visibilityState,
        modalHidden: document.getElementById('modal')?.hidden,
        rotateHidden: document.getElementById('rotateNotice')?.hidden,
        weaponHidden: document.getElementById('weaponPicker')?.hidden,
        pauseHidden: document.getElementById('pauseMenu')?.hidden,
        uiStatus: document.getElementById('roomStatus')?.textContent || '',
      };
    }).catch((e) => ({ evalError: e.message }));
    if (base) {
      const s = await apiState(base).catch((e) => ({ error: e.message }));
      raw.serverState = s ? {
        phase: s.phase, winner: s.winner, pve: s.pve,
        actor1: s.actors?.[1]?.id, hp1: s.actors?.[1]?.hp,
        battleId: (await fetch(base + '/healthz').then((r) => r.json()).catch(() => ({})).catch(() => ({})))?.battleId,
      } : null;
    }
    console.error('[waitActor]', JSON.stringify(raw));
    throw error;
  }
  await sleep(250);
}

// ---------------------------------------------------------------- 场景

async function runServer() {
  assert.ok(fs.existsSync(CHROME), `未找到 Chrome：${CHROME}`);
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddt-pve-loading-'));
  const server = await startNodeServer(port, dataDir);
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: CHROME, headless: 'new',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 820 });
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.error('[pageerror]', e.message); });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[console]', msg.text());
    });
    const net = await attachNetwork(page);

    const coldMark = net.mark();
    await page.goto(`${server.base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitRoom(page);
    const cold = net.slice(coldMark);
    const coldBattle = cold.filter((r) => BATTLE_ASSET.test(pathOf(r.url)));
    assert.deepEqual(coldBattle.map((r) => pathOf(r.url)), [], '房间首屏不得请求战斗资源');
    report('Node 冷启动→房间首屏', cold);

    let mark = net.mark();
    await page.click('[data-action="start-pve"]');
    await waitActor(page, '1103', server.base);
    const enter = net.slice(mark);
    const enterPaths = enter.map((r) => pathOf(r.url));
    assert.ok(enterPaths.some((p) => p.endsWith('/assets/map-1073-fore.webp')), '开局应加载 1073 前景');
    assert.ok(enterPaths.some((p) => p.endsWith('/assets/map-1073-back.jpg')), '开局应加载 1073 背景');
    assert.ok(enterPaths.some((p) => p.includes('/data/1073.fore.map')), '开局应加载 1073 碰撞');
    assert.ok(enterPaths.some((p) => p.includes('/assets/arm/')), '开局应加载当前武器持武图');
    assert.ok(!enterPaths.some((p) => p.includes('1076')), '巴罗夫关不得加载 1076');
    assert.ok(!enterPaths.some((p) => p.includes('stelevision')), '司马砸缸开局不得拉黑白家电逐帧图');
    report('Node 点开战→巴罗夫就绪', enter);

    mark = net.mark();
    await serverKillBoss(server.base, '1073', 'barlow');
    await waitActor(page, '1105', server.base);
    const trans = net.slice(mark);
    const transPaths = trans.map((r) => pathOf(r.url));
    assert.ok(transPaths.some((p) => p.endsWith('/assets/map-1076-fore.webp')), '转场应加载 1076 前景');
    assert.ok(transPaths.some((p) => p.includes('/data/1076.fore.map')), '转场应加载 1076 碰撞');
    assert.ok(!transPaths.some((p) => p.endsWith('/assets/map-1073-fore.webp')), '转场不得重复加载 1073 前景');
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'king');
    report('Node 巴罗夫→国王转场', trans);

    await serverKillBoss(server.base, '1076', 'king-1');
    await page.waitForFunction(() => window.__GUNNY_TEST__?.snapshot?.()?.actors?.[1]?.id === '1106', { timeout: 60000 });
    await serverKillBoss(server.base, '1076', 'king-2');
    await page.waitForFunction(() => {
      const m = document.getElementById('modal');
      return m && !m.hidden && m.classList.contains('is-result');
    }, { timeout: 60000 });

    const db = new DatabaseSync(path.join(dataDir, 'ddt.sqlite'));
    const battleIds = db.prepare('SELECT id FROM battles WHERE dungeon_id = ?').all('gulu-kingdom').map((r) => r.id);
    const boards = db.prepare(`SELECT COUNT(*) AS n FROM reward_boards WHERE battle_id IN (${battleIds.map(() => '?').join(',')})`).get(...battleIds).n;
    db.close();
    assert.equal(Number(boards), 1, '副本最终胜利只结算一次');

    // 胜利后回房 → 再开副本 → 失败 → 再战一局，确认回到首关。
    await page.click('#claimReward');
    await waitRoom(page);
    await page.click('[data-action="start-pve"]');
    await waitActor(page, '1103', server.base);
    await serverForceLoss(server.base);
    await page.waitForFunction(() => {
      const m = document.getElementById('modal');
      return m && !m.hidden && m.classList.contains('is-result');
    }, { timeout: 60000 });
    const replay = await page.$('#resultReplay');
    assert.ok(replay, '失败结算应有再战一局按钮');
    await replay.click();
    await waitActor(page, '1103', server.base);
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'barlow');

    // 回房后普通对战仍可用，且未被副本地图污染。
    await page.evaluate(() => window.__GUNNY_SERVER_UI__.returnToRoom());
    await waitRoom(page);
    const roomMap = await page.evaluate(() => document.querySelector('[data-action="map"].is-active')?.dataset.map || null);
    await page.click('[data-action="start-battle"]');
    await page.waitForFunction(() => {
      const s = window.__GUNNY_TEST__?.snapshot?.();
      return s?.phase === 'player' && !['1103', '1105', '1106'].includes(s?.actors?.[1]?.id);
    }, { timeout: 60000 });
    assert.ok(roomMap === null || roomMap !== '1076', '回房后普通地图不应变成国王地图');
    assert.deepEqual(errors, [], `浏览器错误：${errors.join('; ')}`);
  } finally {
    if (browser) await browser.close();
    await stopServer(server);
  }
}

async function runStatic() {
  assert.ok(fs.existsSync(CHROME), `未找到 Chrome：${CHROME}`);
  const port = await freePort();
  const server = startStaticServer(port);
  let browser;
  try {
    await sleep(400);
    browser = await puppeteer.launch({
      executablePath: CHROME, headless: 'new',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 820 });
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.error('[pageerror]', e.message); });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[console]', msg.text());
    });
    const net = await attachNetwork(page);

    const coldMark = net.mark();
    await page.goto(`${server.base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitRoom(page);
    const cold = net.slice(coldMark);
    assert.deepEqual(cold.filter((r) => BATTLE_ASSET.test(pathOf(r.url))).map((r) => pathOf(r.url)), [],
      '静态站房间首屏不得请求战斗资源');
    report('静态站 冷启动→房间首屏', cold);

    let mark = net.mark();
    await page.click('[data-action="start-pve"]');
    await waitActor(page, '1103');
    const enter = net.slice(mark).map((r) => pathOf(r.url));
    assert.ok(enter.some((p) => p.endsWith('/assets/map-1073-fore.webp')));
    assert.ok(enter.some((p) => p.includes('/data/1073.fore.map')));
    assert.ok(!enter.some((p) => p.includes('1076')));
    assert.ok(!enter.some((p) => p.includes('stelevision')));
    report('静态站 点开战→巴罗夫就绪', net.slice(mark));

    mark = net.mark();
    await localKillBoss(page, '1073', 'barlow');
    await waitActor(page, '1105');
    const trans = net.slice(mark).map((r) => pathOf(r.url));
    assert.ok(trans.some((p) => p.endsWith('/assets/map-1076-fore.webp')), '静态站转场应加载 1076 前景');
    assert.ok(trans.some((p) => p.includes('/data/1076.fore.map')), '静态站转场应加载 1076 碰撞');
    assert.ok(!trans.some((p) => p.endsWith('/assets/map-1073-fore.webp')), '静态站转场不得重复加载 1073');
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'king', '静态站转场后 URL 应切到 king');
    report('静态站 巴罗夫→国王转场', net.slice(mark));

    await localKillBoss(page, '1076', 'king-1');
    await page.waitForFunction(() => window.__GUNNY_TEST__?.snapshot?.()?.actors?.[1]?.id === '1106', { timeout: 60000 });
    await localKillBoss(page, '1076', 'king-2');
    await page.waitForFunction(() => {
      const m = document.getElementById('modal');
      return m && !m.hidden && m.classList.contains('is-result');
    }, { timeout: 60000 });

    await page.evaluate(() => window.__GUNNY_SERVER_UI__.returnToRoom());
    await waitRoom(page);
    await page.click('[data-action="start-battle"]');
    await page.waitForFunction(() => {
      const s = window.__GUNNY_TEST__?.snapshot?.();
      return s?.phase === 'player' && !['1103', '1105', '1106'].includes(s?.actors?.[1]?.id);
    }, { timeout: 60000 });
    assert.deepEqual(errors, [], `浏览器错误：${errors.join('; ')}`);
  } finally {
    if (browser) await browser.close();
    await stopServer(server);
  }
}

async function main() {
  await runServer();
  await runStatic();
  console.log('[pve-loading] 全部通过');
}

main().catch((e) => { console.error('[pve-loading] 失败:', e.stack || e.message); process.exitCode = 1; });
