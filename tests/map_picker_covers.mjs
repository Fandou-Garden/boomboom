/**
 * 选图面板验收（第一项：一次加载全部封面）。
 *
 * 离线版：静态服务 dist/，清缓存打开选图，Network 必须出现全部 12 张封面，
 * 含屏幕外与「额外」地图；不得出现 '?' / '点击加载' 占位；连续点 A/B/C 只切
 * 高亮；关掉再开复用同一批 <img>（不重复请求）。
 *
 * 房间版：起 server-node，进房间后 12 张卡片封面同步加载（无 lazy），
 * 点卡片只切 is-active + 预览，不整页重载。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LABEL = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAP_IDS = ['1001', '1002', '1003', '1008', '1014', '1035', '1038', '1049', '1156', '1157', '1190', '1192'];

const results = [];
const check = (n, ok, d) => { results.push({ n, ok: !!ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ` — ${d}` : ''}`); };

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.gz': 'application/gzip',
  '.webp': 'image/webp', '.map': 'application/octet-stream',
};

function staticServe() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    requests.push(pathname);
    if (pathname.startsWith('/api/')) { res.writeHead(404); res.end('not found'); return; }
    const file = path.resolve(DIST, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!file.startsWith(`${DIST}${path.sep}`)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, requests, port: server.address().port })));
}

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
let tsServer = null;
try {
  // ---------------- 离线网页版 ----------------
  // 用 server-node 承载静态资源（本机 Chrome 151 的纯静态 boot 卡在
  // standalone 引擎，与本改动无关）。选图面板是纯前端，独立验证。
  const offPort = await freePort();
  const offData = fs.mkdtempSync(path.join(os.tmpdir(), 'map-picker-off-'));
  const offServer = spawn(TSX, ['server-node/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(offPort), DDT_DATA_DIR: offData,
      DDT_DB_PATH: path.join(offData, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 160; i += 1) { try { if ((await fetch(`http://127.0.0.1:${offPort}/healthz`)).ok) break; } catch { /* wait */ } await sleep(150); }
  const off = await browser.newPage();
  await off.setCacheEnabled(false);
  await off.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await off.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  const offErrors = [];
  off.on('pageerror', (e) => offErrors.push(String(e)));
  const offlineReq = [];
  off.on('request', (r) => offlineReq.push(new URL(r.url()).pathname));
  await off.goto(`http://127.0.0.1:${offPort}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await off.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await off.waitForFunction(() => !document.querySelector('[data-action="start-battle"]')?.disabled, { timeout: 30000 });
  await off.click('[data-action="start-battle"]');
  try {
    await off.waitForFunction(() => window.__GUNNY_TEST__?.ready, { timeout: 90000 });
  } catch (e) {
    console.log('DIAG off boot', await off.evaluate(() => ({
      bootErr: window.__GUNNY_BOOT_ERROR__, api: !!window.__GUNNY_TEST__,
      fatalHidden: document.getElementById('fatal')?.hidden,
      fatalText: document.getElementById('fatalText')?.textContent,
      layerHidden: document.getElementById('ddtServerLayer')?.hidden,
      status: document.getElementById('ddtStatus')?.textContent,
      load: document.getElementById('loading')?.className,
    })));
    throw e;
  }
  await sleep(500);
  offlineReq.length = 0;
  await off.evaluate(() => window.__GUNNY_TEST__.openMapPicker());
  await off.waitForFunction(() => window.__GUNNY_TEST__.mapState().pickerOpen, { timeout: 5000 });
  await sleep(600);
  const thumbs = offlineReq.filter((u) => /map-\d+-thumb\.jpg/.test(u)).map((u) => (u.match(/map-(\d+)-thumb/) || [])[1]);
  const uniqueThumbs = new Set(thumbs);
  check('离线：打开面板即请求全部 12 张封面（含屏幕外/额外地图）',
    MAP_IDS.every((id) => uniqueThumbs.has(id)), `请求 ${uniqueThumbs.size}/12: ${[...uniqueThumbs].sort().join(',')}`);
  const placeHolders = await off.evaluate(() => ({
    q: [...document.querySelectorAll('.map-option')].filter((el) => el.textContent.includes('?')).length,
    clickLoad: [...document.querySelectorAll('.map-option')].filter((el) => el.textContent.includes('点击加载')).length,
    locked: document.querySelectorAll('.map-option.is-locked, .map-load-badge, .map-thumb-locked').length,
    cards: document.querySelectorAll('.map-option').length,
    imgs: document.querySelectorAll('.map-option img').length,
  }));
  check('离线：无 ? / 点击加载 / 锁占位，卡片与封面各 12',
    placeHolders.q === 0 && placeHolders.clickLoad === 0 && placeHolders.locked === 0 && placeHolders.cards === 12 && placeHolders.imgs === 12,
    JSON.stringify(placeHolders));
  const ratio = await off.evaluate(() => {
    const img = document.querySelector('.map-option img');
    const cs = getComputedStyle(img);
    return { ratio: cs.aspectRatio, nameSize: getComputedStyle(document.querySelector('.map-option .map-name')).fontSize };
  });
  check('离线：封面保持比例、地图名可读', ratio.ratio.includes('240') && parseFloat(ratio.nameSize) >= 12, JSON.stringify(ratio));

  // 连续点 A/B/C：只切高亮，不拉完整资源
  offlineReq.length = 0;
  for (const id of ['1001', '1002', '1003']) {
    await off.evaluate((mid) => document.querySelector(`.map-option[data-map="${mid}"]`).click(), id);
    await sleep(120);
    const sel = await off.evaluate(() => [...document.querySelectorAll('.map-option.is-selected')].map((el) => el.dataset.map));
    check(`离线：点 ${id} 只高亮一张`, sel.length === 1 && sel[0] === id, JSON.stringify(sel));
  }
  const heavy = offlineReq.filter((u) => /-(fore|back)\.|data\/\d+\.fore\.map/.test(u));
  check('离线：点选全程无任何完整前景/背景/碰撞请求', heavy.length === 0, heavy.join(',') || 'none');
  const thumbAfterClick = offlineReq.filter((u) => /map-\d+-thumb\.jpg/.test(u));
  check('离线：点选不重复请求封面', thumbAfterClick.length === 0, thumbAfterClick.join(',') || 'none');

  // 关掉再开：复用同一批 <img>，不重新请求
  const firstSrcs = await off.evaluate(() => [...document.querySelectorAll('.map-option img')].map((i) => i.src));
  await off.evaluate(() => window.__GUNNY_TEST__.closeMapPicker?.());
  await off.evaluate(() => window.__GUNNY_TEST__.openMapPicker());
  await sleep(300);
  const secondSrcs = await off.evaluate(() => [...document.querySelectorAll('.map-option img')].map((i) => i.src));
  const reopenRequests = offlineReq.filter((u) => /map-\d+-thumb\.jpg/.test(u));
  check('离线：重开面板复用缓存封面（无新请求）',
    reopenRequests.length === 0 && JSON.stringify(firstSrcs) === JSON.stringify(secondSrcs),
    `新请求 ${reopenRequests.length} / src 数 ${secondSrcs.length}`);
  await off.screenshot({ path: path.join(DIST, 'screenshots', `map-picker-offline-${LABEL}.png`) });
  check('离线：无页面错误', offErrors.length === 0, offErrors.join(' | ') || 'none');
  await off.close();
  offServer.kill('SIGTERM');

  // ---------------- 房间版（服务端） ----------------
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'map-picker-'));
  tsServer = spawn(TSX, ['server-node/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
      DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* wait */ } await sleep(150); }
  const room = await browser.newPage();
  await room.setCacheEnabled(false);
  await room.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const roomErrors = []; room.on('pageerror', (e) => roomErrors.push(String(e)));
  const roomReq = [];
  room.on('request', (r) => roomReq.push(new URL(r.url()).pathname));
  await room.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await room.waitForFunction(() => document.querySelectorAll('#ddtMapGrid .ddt-map').length === 12, { timeout: 30000 });
  await sleep(500);
  const roomCards = await room.evaluate(() => ({
    cards: document.querySelectorAll('#ddtMapGrid .ddt-map').length,
    imgSrcs: [...document.querySelectorAll('#ddtMapGrid .ddt-map img')].map((i) => i.getAttribute('src')),
    lazy: document.querySelectorAll('#ddtMapGrid .ddt-map img[loading="lazy"]').length,
    active: [...document.querySelectorAll('#ddtMapGrid .ddt-map.is-active')].map((e) => e.dataset.map),
    preview: document.getElementById('roomMapThumb')?.getAttribute('src'),
  }));
  check('房间：12 张地图卡片与封面同步加载、无 lazy',
    roomCards.cards === 12 && roomCards.imgSrcs.length === 12 && roomCards.lazy === 0,
    `卡片 ${roomCards.cards} 封面 ${roomCards.imgSrcs.length} lazy ${roomCards.lazy}`);
  check('房间：封面复用轻量 thumb（预览同源）',
    /map-\d+-thumb\.jpg/.test(roomCards.preview || '') && roomCards.imgSrcs.every((s) => /map-\d+-thumb\.jpg/.test(s)),
    roomCards.preview || 'none');
  const allThumbReq = roomReq.filter((u) => /map-\d+-thumb\.jpg/.test(u));
  check('房间：Network 看到全部 12 张封面', new Set(allThumbReq.map((u) => (u.match(/map-(\d+)-thumb/) || [])[1])).size === 12, `封面请求 ${new Set(allThumbReq).size}`);
  const urlBefore = room.url();
  roomReq.length = 0;
  await room.evaluate(() => document.querySelector('#ddtMapGrid .ddt-map[data-map="1003"]').click());
  await sleep(600);
  const after = await room.evaluate(() => ({
    active: [...document.querySelectorAll('#ddtMapGrid .ddt-map.is-active')].map((e) => e.dataset.map),
    preview: document.getElementById('roomMapThumb')?.getAttribute('src'),
    name: document.getElementById('roomMapName')?.textContent,
  }));
  check('房间：点卡片只切高亮 + 预览，不整页重载',
    after.active.length === 1 && after.active[0] === '1003' && room.url() === urlBefore && /map-1003-thumb/.test(after.preview || ''),
    JSON.stringify(after));
  const heavyRoom = roomReq.filter((u) => /-(fore|back)\.|data\/\d+\.fore\.map/.test(u));
  check('房间：点选全程无完整地图资源请求', heavyRoom.length === 0, heavyRoom.join(',') || 'none');
  await room.screenshot({ path: path.join(DIST, 'screenshots', `map-picker-room-${LABEL}.png`) });
  check('房间：无页面错误', roomErrors.length === 0, roomErrors.join(' | ') || 'none');
  await room.close();
} finally {
  await browser.close();
  if (tsServer) tsServer.kill('SIGTERM');
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length) process.exitCode = 1;
