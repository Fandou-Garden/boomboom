/**
 * 啵咕王城 + 加载优化浏览器验收。
 *
 * 同时覆盖 Node 服务端版和 dist 静态站：
 *  - 冷启动到房间首屏：零个战斗逐帧图 / 炮弹 / 完整地图 / NPC 请求；
 *  - 点 PvE 开局：只加载当前武器、1073 地图与当前关卡；
 *  - 巴罗夫过关转场：只加载 1076 当前关，不重复拉 1073；
 *  - 两场首领战、失败重试、回房与普通对战；
 *  - 用 Chrome CDP 记录已完成请求、HTTP 传输字节与缓存命中，复跑同一流程可比较。
 *
 * 运行：node tests/pve_loading.mjs
 * 对照旧 dist：BOOMBOOM_DIST_ROOT=/absolute/path/to/old/dist node tests/pve_loading.mjs
 * 单独测声音：BOOMBOOM_AUDIO_ONLY=1 node tests/pve_loading.mjs
 * 单独验证两类武器/房间面板：BOOMBOOM_GAMEPLAY_ONLY=1 node tests/pve_loading.mjs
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
const DIST = path.resolve(process.env.BOOMBOOM_DIST_ROOT || path.join(ROOT, 'dist'));
const AUDIO_ONLY = process.env.BOOMBOOM_AUDIO_ONLY === '1';
const GAMEPLAY_ONLY = process.env.BOOMBOOM_GAMEPLAY_ONLY === '1';
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromeOptions = {
  executablePath: CHROME, headless: true, pipe: true,
  args: ['--no-sandbox', '--disable-gpu', '--disable-background-networking', '--disable-dev-shm-usage'],
};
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
      DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test', DDT_DIST_ROOT: DIST,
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
  const proc = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', DIST], {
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
  const url = (rel) => pathToFileURL(path.join(DIST, rel)).href;
  const { loadTerrainFromBytes } = await import(url('js/engine/terrain.js'));
  const { solveShotForWeapon } = await import(url('js/engine/ai.js'));
  const { WEAPON_DEFS } = await import(url('js/engine/constants.js'));
  const bytes = new Uint8Array(fs.readFileSync(path.join(DIST, 'data', `${mapId}.fore.map`)));
  const terrain = loadTerrainFromBytes(bytes);
  for (const crater of state.craters || []) terrain.carve(crater.x, crater.y, crater.art, crater.kind);
  const a = state.actors[fromIndex];
  const b = state.actors[1 - fromIndex];
  const weaponId = fromIndex === 1 ? state.enemyWeapon : state.weapon;
  return solveShotForWeapon(
    { ...a, alive: true }, { ...b, alive: true },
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
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  const pending = new Map();
  const finished = [];
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (request.url.startsWith('http://127.0.0.1:')) pending.set(requestId, { url: request.url });
  });
  cdp.on('Network.requestServedFromCache', ({ requestId }) => {
    const row = pending.get(requestId);
    if (row) row.cached = true;
  });
  cdp.on('Network.responseReceived', ({ requestId, response }) => {
    const row = pending.get(requestId);
    if (row) row.cached ||= Boolean(response.fromDiskCache);
  });
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    const row = pending.get(requestId);
    pending.delete(requestId);
    if (row) finished.push({ ...row, bytes: encodedDataLength });
  });
  cdp.on('Network.loadingFailed', ({ requestId }) => pending.delete(requestId));
  return {
    mark: () => finished.length,
    slice: (from) => finished.slice(from),
    async heap(label) {
      await cdp.send('HeapProfiler.collectGarbage');
      const { usedSize, backingStorageSize } = await cdp.send('Runtime.getHeapUsage');
      const owned = await page.evaluate(() => window.__GUNNY_TEST__?.resourceUsage?.() ?? null);
      console.log('[pve-heap]', JSON.stringify({ label, usedSize, backingStorageSize, owned }));
    },
  };
}

const pathOf = (url) => { try { return new URL(url).pathname; } catch { return url; } };
const BATTLE_ASSET = /(?:\/assets\/(?:balls\/|arm\/|blastout|character-player-sheet\.png|skins\/[^/]+-sheet|shell-bomb\.png|projectile-carry\.png|crater-|map-\d+-(?:fore\.webp|back\.jpg))|\/data\/\d+\.fore\.map)/;

function report(label, rows, previous = []) {
  const isAsset = (r) => /^\/(assets|data)\//.test(pathOf(r.url));
  const paths = rows.filter(isAsset).map((r) => pathOf(r.url));
  const distinct = new Set(paths);
  const old = new Set(previous.filter(isAsset).map((r) => pathOf(r.url)));
  const repeatAssets = [...distinct].filter((name) => old.has(name));
  console.log('[pve-loading]', JSON.stringify({
    label, requests: rows.length, transferBytes: rows.reduce((n, r) => n + r.bytes, 0),
    assets: paths.length, uniqueAssets: distinct.size, cached: rows.filter((r) => r.cached).length,
    duplicateAssets: paths.length - distinct.size, repeatAssets: repeatAssets.length,
    repeatExamples: repeatAssets.slice(0, 8),
  }));
}

async function waitRoom(page) {
  await page.waitForFunction(() => {
    const l = document.getElementById('ddtServerLayer');
    return l && !l.hidden && !!document.querySelector('[data-action="start-pve"]');
  }, { timeout: 60000 });
  await sleep(250);
}

async function measureRooms(page, net, url, mode) {
  let mark = net.mark();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitRoom(page);
  const cold = net.slice(mark);
  assert.deepEqual(cold.map((r) => pathOf(r.url)).filter((p) => BATTLE_ASSET.test(p)), [],
    '房间首屏不得请求战斗资源');
  if (!process.env.BOOMBOOM_DIST_ROOT) {
    const deferred = /(?:\/assets\/(?:forge\/|audio\/|hud-classic\/|map-\d+-thumb\.jpg)|\/js\/(?:renderer|battle-assets|pve-art|effect-atlases)\.js)/;
    assert.deepEqual(cold.map((r) => pathOf(r.url)).filter((p) => deferred.test(p)), [], '首屏推迟面板、音频和战斗专用模块');
  }
  report(`${mode} 冷缓存房间`, cold);
  // 同标签从原位再次导航，允许浏览器照常使用已有缓存。
  mark = net.mark();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitRoom(page);
  report(`${mode} 热缓存房间`, net.slice(mark));
  await net.heap(`${mode} 房间基线`);
}

async function measureReplay(page, net, mode, initial, base = null) {
  // 连续用同一页进出战斗，观测回房后释放与热缓存复用。
  for (let round = 1; round <= 3; round += 1) {
    let mark = net.mark();
    await page.click('[data-action="start-pve"]');
    await waitActor(page, '1103', base);
    report(`${mode} 第 ${round} 次热缓存重开`, net.slice(mark), initial);
    if (round === 1) await net.heap(`${mode} 开战`);
    mark = net.mark();
    await page.evaluate(() => window.__GUNNY_SERVER_UI__.returnToRoom());
    await waitRoom(page);
    report(`${mode} 第 ${round} 次回房`, net.slice(mark));
    if (!process.env.BOOMBOOM_DIST_ROOT) {
      const owned = await page.evaluate(() => window.__GUNNY_TEST__.resourceUsage());
      assert.deepEqual(owned, {
        images: 0, rgbaBytes: 0, terrainChunks: 0, scenePixels: 1, minimapPixels: 0,
        searchWorker: false, localMatch: false, resultCards: 0,
      });
    }
    await net.heap(`${mode} 第 ${round} 次回房`);
  }
}

async function measureAudio(page, net, base) {
  await page.evaluateOnNewDocument(() => {
    window.audioDecodes = [];
    const Context = window.AudioContext;
    window.AudioContext = class extends Context {
      constructor() { super({ sampleRate: 48000 }); }
    };
    const nativeDecode = Context.prototype.decodeAudioData;
    Context.prototype.decodeAudioData = function (data, success, failure) {
      const bytes = data.byteLength;
      const record = (buffer) => {
        window.audioDecodes.push({ bytes, pcm: buffer.length * buffer.numberOfChannels * 4 });
        return buffer;
      };
      if (success) return nativeDecode.call(this, data, (buffer) => success(record(buffer)), failure);
      return nativeDecode.call(this, data).then(record);
    };
  });
  const initial = net.mark();
  const isAudio = (r) => pathOf(r.url).startsWith('/assets/audio/');
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded' });
  await waitRoom(page);
  await page.click('[data-action="start-pve"]');
  await waitActor(page, '1103', base);
  assert.deepEqual(net.slice(initial).filter(isAudio), [], '默认静音时无音频下载');
  const mark = net.mark();
  await page.click('#sound');
  await page.evaluate(() => window.__GUNNY_TEST__.audioReady());
  await page.waitForFunction(() => window.__GUNNY_HOOKS__.audioDebug().bgm.playing, { timeout: 10000 });
  await sleep(500);
  const debug = () => page.evaluate(() => window.__GUNNY_HOOKS__.audioDebug());
  const optedIn = await debug();
  const decode = await page.evaluate(() => window.audioDecodes);
  report('PvE 开启音效', net.slice(mark).filter(isAudio));
  console.log('[pve-audio]', JSON.stringify({
    samples: optedIn.samples, bgm: optedIn.bgm.cached, decodes: decode.length,
    decodedPcmBytes: decode.reduce((bytes, r) => bytes + r.pcm, 0),
  }));
  assert.ok(['008', '039', '019', '020', '116', '107', '113', '105', '023', '096'].every((id) => optedIn.samples.includes(id)));
  if (!process.env.BOOMBOOM_DIST_ROOT) {
    assert.ok(!optedIn.samples.some((id) => ['100', '110', '063', '064', '048'].includes(id)));
    assert.equal(decode.length, optedIn.samples.length, 'BGM 走媒体流，无整曲 PCM 解码');
  }

  await page.keyboard.down('Space');
  await page.waitForFunction(() => window.__GUNNY_TEST__.charging()
    && window.__GUNNY_HOOKS__.audioDebug().chargeLoop);
  await sleep(180);
  await page.keyboard.up('Space');
  await page.waitForFunction(() => window.__GUNNY_HOOKS__.audioDebug().events.some((event) =>
    event.name === 'charge-release' && event.sample === '019' && event.peak > 0));
  for (let i = 0; i < 2; i += 1) {
    await page.evaluate(() => window.__GUNNY_TEST__.audioPlay('land'));
    await sleep(180);
  }
  const playing = await debug();
  assert.ok(playing.events.some((event) => event.name === 'charge-loop' && event.sample === '020' && event.peak > 0));
  assert.ok(playing.events.filter((event) => event.name === 'land').length >= 2);
  if (!process.env.BOOMBOOM_DIST_ROOT) assert.equal(playing.synthBuffers, 1);

  await page.click('#sound');
  const muted = await debug();
  assert.equal(muted.userMuted, true);
  if (!process.env.BOOMBOOM_DIST_ROOT) {
    assert.deepEqual([muted.samples.length, muted.pendingSamples, muted.synthBuffers], [0, 0, 0]);
    assert.equal(muted.bgm.playing, false);
    await page.click('#sound');
    await page.evaluate(() => window.__GUNNY_TEST__.audioReady());
    await page.evaluate(() => window.__GUNNY_SERVER_UI__.returnToRoom());
    await waitRoom(page);
    const room = await debug();
    assert.deepEqual(room.samples.sort(), ['008', '039']);
    assert.equal(room.bgm.scene, 'room');
  }
}

async function verifyGameplay(page, base) {
  await page.evaluateOnNewDocument(() => {
    window.effectDraws = {};
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
      const id = args.length === 8 ? image.src?.match(/\/atlases\/([\d]+|teleport)-/)?.[1] : null;
      if (id) window.effectDraws[id] = (window.effectDraws[id] || 0) + 1;
      return drawImage.call(this, image, ...args);
    };
  });
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded' });
  await waitRoom(page);
  assert.equal(await page.$$eval('#ddtMapGrid img, #ddtForge img[src]', (images) => images.length), 0);
  await page.click('.room-map-select');
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('#ddtMapGrid img')];
    return images.length === 12 && images.every((image) => image.complete && image.naturalWidth);
  });
  await page.click('#roomMapPicker .cmp-ok');
  await page.click('[data-action="open-forge"]');
  await page.waitForFunction(() => !document.getElementById('ddtForge').hidden
    && document.querySelector('.ddt-strength-bg').naturalWidth > 0);
  await page.click('[data-action="close-forge"]');
  await waitRoom(page);

  const act = async (body) => assert.equal((await post(base, '/api/command', body)).status, 200, JSON.stringify(body));
  for (const [weapon, normal, special] of [['sbrick-4', '381', '391'], ['stelevision-4', '321', '331']]) {
    const { room } = await fetch(`${base}/api/server/room`).then((r) => r.json());
    const id = room.weapons.find((item) => item.weaponId === weapon).id;
    const button = `[data-weapon="${id}"]`;
    await page.click(button);
    await page.waitForSelector(`${button}.is-active`);
    await page.click('[data-action="start-pve"]');
    await waitActor(page, '1103', base);
    assert.deepEqual(await page.evaluate(() => window.__GUNNY_TEST__.explosionFrames()), { 3: 15, [normal]: 51, [special]: 51 });
    assert.equal((await apiState(base)).weapon, weapon);
    await page.waitForFunction(() => !document.getElementById('carryButton').hidden
      && document.querySelectorAll('.skill-button:not([hidden])').length === 8);
    for (const [art, pow] of [[normal, false], [special, true]]) {
      const state = await ensurePlayerTurn(base);
      if (pow) {
        await act({ type: 'debug_set_energy', value: 100 });
        await act({ type: 'pow', value: 100 });
      }
      const { angle, force } = await solveHit(state, '1073');
      await act({ type: 'fire', actor: 0, angle, force });
      await page.waitForFunction((key) => window.effectDraws[key] > 0, { timeout: 15000 }, art);
      const impact = (await apiState(base)).lastImpact;
      assert.equal(impact.owner, 0);
      assert.equal(impact.craterArt, art);
      assert.ok(impact.removed > 0, `${weapon} ${art} 挖坑`);
    }
    await ensurePlayerTurn(base);
    await page.evaluate(() => { window.effectDraws['3'] = 0; window.effectDraws.teleport = 0; });
    await act({ type: 'carry' });
    await act({ type: 'fire', actor: 0, angle: 45, force: 430 });
    await page.waitForFunction(() => window.effectDraws['3'] > 0 && window.effectDraws.teleport > 0, { timeout: 15000 });
    assert.equal((await apiState(base)).lastImpact.type, 'carry');
    assert.ok(await page.$eval('#skillDraft', (el) => el.hidden));
    await page.evaluate(() => window.__GUNNY_SERVER_UI__.returnToRoom());
    await waitRoom(page);
    console.log(`[pve-gameplay] ${weapon} 普攻 ${normal}、POW ${special}、飞行及挖坑通过`);
  }

  // Hold a current-stage foreground until after returning, then allow the old request to finish.
  let held = null;
  const onRequest = (request) => {
    if (!held && pathOf(request.url()).endsWith('/map-1901-fore.webp')) held = request;
    else void request.continue().catch(() => {});
  };
  await page.setRequestInterception(true);
  page.on('request', onRequest);
  await page.select('#roomDungeon', 'amber-nest');
  await page.click('[data-action="start-pve"]');
  for (let i = 0; i < 100 && !held; i += 1) await sleep(25);
  assert.ok(held, '已拦住第一关前景');
  await page.evaluate(() => window.__GUNNY_SERVER_UI__.returnToRoom());
  await waitRoom(page);
  await held.continue().catch(() => {});
  await page.setRequestInterception(false);
  page.off('request', onRequest);
  const released = await page.evaluate(() => window.__GUNNY_TEST__.resourceUsage());
  assert.equal(released.images, 0);
  assert.equal(released.terrainChunks, 0);
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_HOOKS__.battleState().active);
  assert.notEqual(await page.evaluate(() => window.__GUNNY_HOOKS__.battleState().mapId), '1901');
  assert.equal((await apiState(base)).pve, null);
  console.log('[pve-gameplay] 在途 1901 前景晚到，回房和下一局状态保持正确');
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
    browser = await puppeteer.launch(chromeOptions);
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 820 });
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.error('[pageerror]', e.message); });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[console]', msg.text());
    });
    const net = await attachNetwork(page);

    if (AUDIO_ONLY) {
      await measureAudio(page, net, server.base);
      assert.deepEqual(errors, []);
      return;
    }
    if (GAMEPLAY_ONLY) {
      await verifyGameplay(page, server.base);
      assert.deepEqual(errors, []);
      return;
    }

    await measureRooms(page, net, `${server.base}/?test=1`, 'Node');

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
    if (!process.env.BOOMBOOM_DIST_ROOT) {
      assert.deepEqual(transPaths.filter((p) => p.startsWith('/assets/') && !p.includes('map-1076-')), [], '转场沿用本局素材');
    }
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'king');
    report('Node 巴罗夫→国王转场', trans, enter);

    mark = net.mark();
    await serverKillBoss(server.base, '1076', 'king-1');
    await page.waitForFunction(() => window.__GUNNY_TEST__?.snapshot?.()?.actors?.[1]?.id === '1106', { timeout: 60000 });
    await serverKillBoss(server.base, '1076', 'king-2');
    await page.waitForFunction(() => {
      const m = document.getElementById('modal');
      return m && !m.hidden && m.classList.contains('is-result');
    }, { timeout: 60000 });
    await page.waitForSelector('.result-card');
    await sleep(250);
    report('Node 国王关→结算', net.slice(mark));

    const db = new DatabaseSync(path.join(dataDir, 'ddt.sqlite'));
    const battleIds = db.prepare('SELECT id FROM battles WHERE dungeon_id = ?').all('gulu-kingdom').map((r) => r.id);
    const boards = db.prepare(`SELECT COUNT(*) AS n FROM reward_boards WHERE battle_id IN (${battleIds.map(() => '?').join(',')})`).get(...battleIds).n;
    db.close();
    assert.equal(Number(boards), 1, '副本最终胜利只结算一次');

    // 胜利后回房 → 再开副本 → 失败 → 再战一局，确认回到首关。
    await page.click('.result-card:not([disabled])');
    await page.waitForSelector('.result-card.is-picked');
    await page.click('#claimReward');
    await waitRoom(page);
    const continueButton = '[data-action="continue-cards"]';
    const acceptsPointer = await page.$eval(continueButton, (button) => {
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
    if (process.env.BOOMBOOM_DIST_ROOT && !acceptsPointer) {
      // 旧版续领按钮与底栏重叠。用同一个事件处理器完成基线流程。
      await page.$eval(continueButton, (button) => button.click());
    } else {
      assert.ok(acceptsPointer, '续领按钮的点击区域不能被房间底栏遮挡');
      await page.click(continueButton);
    }
    await page.waitForSelector('#modal:not([hidden]) .result-card.is-picked', { visible: true });
    assert.equal(await page.$$eval('.result-card.is-picked', (cards) => cards.length), 1, '回房续领保留已选牌');
    await page.click('#claimReward');
    await waitRoom(page);
    await measureReplay(page, net, 'Node', enter, server.base);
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
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

async function runStatic() {
  assert.ok(fs.existsSync(CHROME), `未找到 Chrome：${CHROME}`);
  const port = await freePort();
  const server = startStaticServer(port);
  let browser;
  try {
    await sleep(400);
    browser = await puppeteer.launch(chromeOptions);
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 820 });
    const errors = [];
    page.on('pageerror', (e) => { errors.push(e.message); console.error('[pageerror]', e.message); });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[console]', msg.text());
    });
    const net = await attachNetwork(page);

    await measureRooms(page, net, `${server.base}/?mode=offline&test=1`, '静态站');

    let mark = net.mark();
    await page.click('[data-action="start-pve"]');
    await waitActor(page, '1103');
    const enterRows = net.slice(mark);
    const enter = enterRows.map((r) => pathOf(r.url));
    assert.ok(enter.some((p) => p.endsWith('/assets/map-1073-fore.webp')));
    assert.ok(enter.some((p) => p.includes('/data/1073.fore.map')));
    assert.ok(!enter.some((p) => p.includes('1076')));
    assert.ok(!enter.some((p) => p.includes('stelevision')));
    report('静态站 点开战→巴罗夫就绪', enterRows);

    mark = net.mark();
    await localKillBoss(page, '1073', 'barlow');
    await waitActor(page, '1105');
    const trans = net.slice(mark).map((r) => pathOf(r.url));
    assert.ok(trans.some((p) => p.endsWith('/assets/map-1076-fore.webp')), '静态站转场应加载 1076 前景');
    assert.ok(trans.some((p) => p.includes('/data/1076.fore.map')), '静态站转场应加载 1076 碰撞');
    assert.ok(!trans.some((p) => p.endsWith('/assets/map-1073-fore.webp')), '静态站转场不得重复加载 1073');
    if (!process.env.BOOMBOOM_DIST_ROOT) {
      assert.deepEqual(trans.filter((p) => p.startsWith('/assets/') && !p.includes('map-1076-')), [], '静态站转场沿用本局素材');
    }
    assert.equal(new URL(page.url()).searchParams.get('stage'), 'king', '静态站转场后 URL 应切到 king');
    report('静态站 巴罗夫→国王转场', net.slice(mark), enterRows);

    mark = net.mark();
    await localKillBoss(page, '1076', 'king-1');
    await page.waitForFunction(() => window.__GUNNY_TEST__?.snapshot?.()?.actors?.[1]?.id === '1106', { timeout: 60000 });
    await localKillBoss(page, '1076', 'king-2');
    await page.waitForFunction(() => {
      const m = document.getElementById('modal');
      return m && !m.hidden && m.classList.contains('is-result');
    }, { timeout: 60000 });
    await page.waitForSelector('.result-card');
    await sleep(250);
    report('静态站 国王关→结算', net.slice(mark));
    for (let i = 0; i < 3; i += 1) await page.click('.result-card:not([disabled])');
    assert.equal(await page.$$eval('.result-card.is-picked', (cards) => cards.length), 3);
    assert.equal(await page.$$eval('.result-card.is-preview', (cards) => cards.length), 6);

    await page.evaluate(() => window.__GUNNY_SERVER_UI__.returnToRoom());
    await waitRoom(page);
    await measureReplay(page, net, '静态站', enterRows);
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
  if (!AUDIO_ONLY && !GAMEPLAY_ONLY) await runStatic();
  console.log('[pve-loading] 全部通过');
}

main().catch((e) => { console.error('[pve-loading] 失败:', e.stack || e.message); process.exitCode = 1; });
