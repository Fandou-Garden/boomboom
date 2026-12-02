/**
 * 首屏进房露出验收（静态站，慢速 4G + 禁用缓存）：
 *   1. 首屏前加载页可见；
 *   2. 房间层一旦创建必须先 hidden，在首屏素材解码完成前加载页始终盖住，
 *      不露出只有文字的绿底房间，也不能提前点"开始战斗"；
 *   3. 房间显示时，座位/人物/主插画/武器图标/所选地图缩略图 + 木框 border-image
 *      一次性完整可见（img.complete && naturalWidth>0）。
 *
 * 只等房间首屏可见区，选图弹窗(#roomMapPicker)与铁匠铺(#ddtForge)内图片按需加载。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.gz': 'application/gzip',
  '.webp': 'image/webp', '.map': 'application/octet-stream',
};

function staticServe() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    if (pathname.startsWith('/api/')) { res.writeHead(404); res.end('not found'); return; }
    const file = path.resolve(DIST, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!file.startsWith(`${DIST}${path.sep}`)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () =>
    resolve({ server, port: server.address().port })));
}

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
let server;
try {
  const { server } = await staticServe();
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage();
  await page.setCacheEnabled(false);
  await page.setViewport({ width: 1120, height: 820, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // 慢速 4G：放大首屏素材加载窗口，让"加载页盖住半成品房间"的中间态可被采样。
  const client = await page.target().createCDPSession();
  await client.send('Network.enable');
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    downloadThroughput: 60 * 1024,
    uploadThroughput: 60 * 1024,
    latency: 400,
  });

  await page.goto(`${base}/?test=1&map=1156`, { waitUntil: 'domcontentloaded', timeout: 120000 });

  // 1. 加载页在首屏前可见。
  await page.waitForFunction(() => {
    const ld = document.getElementById('loading');
    return ld && !ld.classList.contains('is-hidden') && !ld.classList.contains('is-leaving');
  }, { timeout: 30000 });
  check('首屏前加载页可见', true);

  // 2. 房间层一旦创建必须先 hidden；显示前加载页始终盖住（无裸露），开始按钮不可点。
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 120000 });
  const earlyHidden = await page.evaluate(() => document.getElementById('ddtServerLayer').hidden);
  check('房间层创建后先隐藏', earlyHidden, `hidden=${earlyHidden}`);

  // 在房间显示前轮询：layer.hidden 应一直为 true，加载页应一直可见。
  let leaked = false;
  let startBtnVisibleEarly = false;
  const pollEnd = Date.now() + 120000;
  while (Date.now() < pollEnd) {
    const st = await page.evaluate(() => {
      const layer = document.getElementById('ddtServerLayer');
      const ld = document.getElementById('loading');
      const ldVisible = ld && !ld.classList.contains('is-hidden') && !ld.classList.contains('is-leaving');
      const btn = document.querySelector('[data-action="start-battle"]');
      const r = btn ? btn.getBoundingClientRect() : null;
      const btnVisible = r && r.width > 0 && r.height > 0;
      return { layerHidden: layer ? layer.hidden : null, ldVisible, btnVisible };
    });
    if (st.layerHidden === false) break;
    if (st.layerHidden === true && !st.ldVisible) leaked = true;
    if (st.layerHidden === true && st.btnVisible) startBtnVisibleEarly = true;
    await sleep(150);
  }
  check('房间显示前加载页始终盖住（无裸露）', !leaked, leaked ? '加载页提前消失' : '');
  check('房间显示前开始战斗按钮不可见', !startBtnVisibleEarly, startBtnVisibleEarly ? '提前可见' : '');

  // 3. 房间已显示：立即采样首屏可见 <img> 与木框 border-image。
  const firstPaint = await page.evaluate(async () => {
    const room = document.getElementById('ddtRoom');
    const imgs = Array.from(room.querySelectorAll('img')).filter((img) => {
      if (img.closest('#roomMapPicker')) return false;
      if (img.closest('#ddtForge')) return false;
      return true;
    });
    const imgStatus = imgs.map((img) => ({
      src: (img.currentSrc || img.src || '').split('/').pop(),
      complete: img.complete,
      w: img.naturalWidth,
    }));
    // CSS border-image 的木框 room-frame.png：<img> 等不到，单独复核。
    const frame = await new Promise((resolve) => {
      const im = new Image();
      const done = (ok) => resolve({ complete: ok, w: im.naturalWidth });
      im.onload = () => done(true);
      im.onerror = () => done(false);
      im.src = 'assets/room/room-frame.png';
      setTimeout(() => done(im.complete && im.naturalWidth > 0), 3000);
    });
    return { imgs: imgStatus, frame };
  });
  const bad = firstPaint.imgs.filter((i) => !(i.complete && i.w > 0));
  check('房间出现时首屏 <img> 全部加载完成', bad.length === 0,
    bad.length ? `未完成: ${bad.map((i) => i.src).join(', ')}` : `共 ${firstPaint.imgs.length} 张全部就绪`);
  check('房间出现时首屏图都有尺寸', firstPaint.imgs.every((i) => i.w > 0),
    `count=${firstPaint.imgs.length}`);
  check('木框 border-image room-frame.png 已加载', firstPaint.frame.complete,
    `w=${firstPaint.frame.w}`);

  // 4. 房间显示后开始战斗按钮可见。
  const startBtn = await page.evaluate(() => {
    const b = document.querySelector('[data-action="start-battle"]');
    const r = b ? b.getBoundingClientRect() : null;
    return { visible: r && r.width > 0 && r.height > 0, w: r ? r.width : 0 };
  });
  check('房间显示后开始战斗按钮可见', startBtn.visible, `w=${startBtn.w.toFixed(0)}`);

  check('全程无页面错误', errors.length === 0, errors[0] || 'none');

  await client.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: -1, uploadThroughput: -1, latency: 0 });
  await browser.close();
  server.close();
} catch (e) {
  console.error(e);
  try { await browser.close(); } catch {}
  try { server?.close(); } catch {}
  process.exit(1);
}

const failed = results.filter((r) => !r.ok);
console.log(`\nRESULT ${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);
