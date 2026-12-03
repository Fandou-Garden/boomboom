/**
 * 第二项验收：进入战斗才加载选中地图的完整资源。
 *
 * 房间版（服务端）：进房 + 连续点 A/B/C 三张地图，全程 Network 只有封面，
 *   没有 fore/back/collision，也不整页重载；点「开始战斗」后才加载选中地图
 *   （最后一张 C）的完整资源，且只加载 C，能移动/发射/挖坑。
 * 离线版：选图面板点 A/B/C 同样只切高亮；点「进入战场」后才加载 C 的完整
 *   资源；随后在当前页面（不重载）进入战斗，能移动/发射/挖坑。
 *
 * 房间版用 server-node；离线版用纯静态服务跑真正的 standalone 本地引擎。
 * 两阶段启动后，纯静态 boot 不再卡在碰撞引擎初始化，选图阶段可独立完成。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.join(ROOT, 'dist', 'screenshots'); fs.mkdirSync(OUT, { recursive: true });
const LABEL = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const A = '1001', B = '1002', C = '1003';
const heavyRe = /-(fore|back)\.(webp|png|jpg)|data\/\d+\.fore\.map/;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.gz': 'application/gzip',
  '.webp': 'image/webp', '.map': 'application/octet-stream', '.webmanifest': 'application/manifest+json',
};
function staticServe() {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://local').pathname;
    if (p.startsWith('/api/')) { res.writeHead(404); res.end('not found'); return; }
    const file = path.resolve(DIST, p === '/' ? 'index.html' : p.slice(1));
    if (!file.startsWith(`${DIST}${path.sep}`)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const results = [];
const check = (n, ok, d) => { results.push({ n, ok: !!ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ` — ${d}` : ''}`); };
const heavyOf = (arr) => arr.filter((u) => heavyRe.test(u));
const mapsOf = (arr) => [...new Set(heavyOf(arr).map((u) => (u.match(/map-(\d+)-(?:fore|back)/) || u.match(/data\/(\d+)\.fore\.map/) || [])[1]).filter(Boolean))].sort();

async function freePort() {
  const s = net.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port; await new Promise((r) => s.close(r)); return p;
}
function startServer(port, dataDir) {
  return spawn(TSX, ['server-node/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
      DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
async function waitHealth(base) {
  for (let i = 0; i < 160; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) return; } catch { /* wait */ } await sleep(150); }
  throw new Error('server not healthy');
}
async function waitPhase(page, timeout = 90000) {
  await page.waitForFunction(() => window.__GUNNY_TEST__?.battleState?.().active
    && window.__GUNNY_TEST__.combatState?.()?.phase === 'player', { timeout });
}
async function playAndAssert(page, tag) {
  const st = () => page.evaluate(() => window.__GUNNY_TEST__.snapshot());
  const before = await st();
  check(`${tag}：进入战斗后 phase=player、两名角色就位`,
    before.phase === 'player' && before.actors.length === 2, `phase=${before.phase} actors=${before.actors.length}`);

  // 移动：按住右键一段时间，玩家 x 应变化。
  const x0 = before.actors[0].x;
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.keyboard.down('ArrowRight'); await sleep(500); await page.keyboard.up('ArrowRight'); await sleep(300);
  const x1 = (await st()).actors[0].x;
  check(`${tag}：进入战斗后可正常移动`, Math.abs(x1 - x0) > 5, `x ${x0.toFixed(1)} → ${x1.toFixed(1)}`);

  // 发射：蓄力松手，玩家射击数应增加。
  const shots0 = (await st()).stats?.playerShots || 0;
  await page.evaluate(() => window.__GUNNY_TEST__.setAngle?.(45));
  const fire = await (await page.$('#fire')).boundingBox();
  await page.touchscreen.touchStart(fire.x + fire.width / 2, fire.y + fire.height / 2);
  await sleep(700); await page.touchscreen.touchEnd();
  await sleep(3200);
  const shots1 = (await st()).stats?.playerShots || 0;
  check(`${tag}：进入战斗后可正常发射`, shots1 > shots0, `shots ${shots0} → ${shots1}`);

  // 挖坑：落点后地形坑洞数增加（用引擎侧 craters 计数）。
  const craters = await page.evaluate(() => window.__GUNNY_TEST__.terrainCraters?.() ?? -1);
  check(`${tag}：进入战斗后可正常挖坑`, craters > 0, `craters=${craters}`);
  await page.screenshot({ path: path.join(OUT, `map-deferred-${tag}-${LABEL}.png`) });
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
let server = null;
try {
  // ---------------- 房间版 ----------------
  {
    const port = await freePort();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'map-defer-room-'));
    server = startServer(port, dataDir);
    const base = `http://127.0.0.1:${port}`;
    await waitHealth(base);
    const page = await browser.newPage();
    await page.setCacheEnabled(false);
    await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    const reqs = []; page.on('request', (r) => reqs.push(new URL(r.url()).pathname));
    await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('.room-map-select', { visible: true });
    await page.waitForFunction(() => !!window.__GUNNY_TEST__?.battleState, { timeout: 30000 });
    await sleep(400);

    // 进房后、开战前：battleState.active=false，且无任何地图完整资源。
    const bs0 = await page.evaluate(() => window.__GUNNY_TEST__.battleState());
    check('房间：进房后尚未进入战斗（terrain/renderer/game 均未建）',
      bs0.active === false && !bs0.terrainLoaded && !bs0.rendererLoaded && !bs0.gameReady, JSON.stringify(bs0));
    check('房间：进房阶段无任何完整地图资源请求', heavyOf(reqs).length === 0, heavyOf(reqs).join(',') || 'none');
    check('房间：打开选图前不请求地图封面', reqs.every((url) => !/map-\d+-thumb\.jpg/.test(url)));
    await page.click('.room-map-select');
    await page.waitForFunction(() => document.querySelectorAll('#ddtMapGrid .ddt-map').length === 12);

    // 连续点 A、B、C：只切高亮 + 预览，不重载、不加载完整资源。
    reqs.length = 0;
    const urlBefore = page.url();
    for (const [id, name] of [[A, 'A'], [B, 'B'], [C, 'C']]) {
      await page.evaluate((mid) => document.querySelector(`#ddtMapGrid .ddt-map[data-map="${mid}"]`).click(), id);
      await sleep(300);
      const active = await page.evaluate(() => [...document.querySelectorAll('#ddtMapGrid .ddt-map.is-active')].map((e) => e.dataset.map));
      check(`房间：点 ${name}(${id}) 只高亮一张`, active.length === 1 && active[0] === id, JSON.stringify(active));
    }
    check('房间：点 A/B/C 全程无完整地图资源请求', heavyOf(reqs).length === 0, heavyOf(reqs).join(',') || 'none');
    check('房间：点 A/B/C 不整页重载', page.url() === urlBefore, page.url());

    // 开始战斗：资源就绪后才开局计时，且只加载 C 的完整资源。
    await page.click('#roomMapPicker .cmp-ok');
    reqs.length = 0;
    await page.click('[data-action="start-battle"]');
    await waitPhase(page);
    await sleep(1200);
    const bsC = await page.evaluate(() => window.__GUNNY_TEST__.battleState());
    check('房间：开始战斗后进入战斗，地图为最后选中的 C', bsC.active === true && bsC.mapId === C, JSON.stringify(bsC));
    const loadedMaps = mapsOf(reqs);
    check('房间：只加载 C 的完整前景/背景/碰撞，未拉取 A/B',
      loadedMaps.length === 1 && loadedMaps[0] === C, `加载地图 ${loadedMaps.join(',') || 'none'}`);
    await playAndAssert(page, '房间');
    check('房间：无页面错误', errors.length === 0, errors.join(' | ') || 'none');
    await page.close();
    server.kill('SIGTERM'); server = null;
  }

  // ---------------- 离线版（纯静态 + standalone 本地引擎） ----------------
  {
    const { server: staticServer, port } = await staticServe();
    const base = `http://127.0.0.1:${port}`;
    const page = await browser.newPage();
    await page.setCacheEnabled(false);
    await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    const reqs = []; page.on('request', (r) => reqs.push(new URL(r.url()).pathname));
    await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!window.__GUNNY_TEST__?.battleState, { timeout: 30000 });
    await page.waitForSelector('.room-map-select', { visible: true });
    await page.click('.room-map-select');
    await sleep(400);

    const bs0 = await page.evaluate(() => window.__GUNNY_TEST__.battleState());
    check('离线：选图面板打开后尚未进入战斗', bs0.active === false && !bs0.terrainLoaded && !bs0.gameReady, JSON.stringify(bs0));
    check('离线：选图阶段无任何完整地图资源请求', heavyOf(reqs).length === 0, heavyOf(reqs).join(',') || 'none');

    reqs.length = 0;
    const urlBefore = page.url();
    for (const [id, name] of [[A, 'A'], [B, 'B'], [C, 'C']]) {
      await page.evaluate((mid) => document.querySelector(`.ddt-map[data-map="${mid}"]`).click(), id);
      await sleep(150);
      const sel = await page.evaluate(() => [...document.querySelectorAll('.ddt-map.is-active')].map((e) => e.dataset.map));
      check(`离线：点 ${name}(${id}) 只高亮一张`, sel.length === 1 && sel[0] === id, JSON.stringify(sel));
    }
    check('离线：点 A/B/C 全程无完整地图资源请求', heavyOf(reqs).length === 0, heavyOf(reqs).join(',') || 'none');

    // 进入战场：只加载 C 的完整资源，并在当前页面开战（不重载 URL）。
    reqs.length = 0;
    await page.click('#roomMapPicker .cmp-ok');
    await page.evaluate(() => document.querySelector('[data-action="start-battle"]').click());
    await waitPhase(page);
    await sleep(1200);
    const bsC = await page.evaluate(() => window.__GUNNY_TEST__.battleState());
    check('离线：进入战场后地图为最后选中的 C', bsC.active === true && bsC.mapId === C, JSON.stringify(bsC));
    check('离线：点进入战场不整页重载（URL 仅 replaceState 同步 ?map）',
      page.url().includes(`map=${C}`) && page.url() === page.url().replace(/(.*map=)[^&]*(.*)/, `$1${C}$2`),
      page.url());
    const loadedMaps = mapsOf(reqs);
    check('离线：只加载 C 的完整前景/背景/碰撞，未拉取 A/B',
      loadedMaps.length === 1 && loadedMaps[0] === C, `加载地图 ${loadedMaps.join(',') || 'none'}`);
    await playAndAssert(page, '离线');
    check('离线：无页面错误', errors.length === 0, errors.join(' | ') || 'none');
    await page.close();
    staticServer.close();
  }
} finally {
  await browser.close();
  if (server) server.kill('SIGTERM');
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length) process.exitCode = 1;
