/** 横屏加载页视觉/布局回归：桌面 + 手机横屏，真实进度且漫画不变形。 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = process.env.LOADING_SCREENSHOT_DIR || path.join(ROOT, 'dist', 'screenshots');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg',
  '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

function serve() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname.startsWith('/api/')) { res.writeHead(404); res.end(); return; }
    const rel = pathname === '/' ? '/index.html' : pathname;
    const file = path.join(ROOT, 'dist', decodeURIComponent(rel));
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    server, base: `http://127.0.0.1:${server.address().port}`,
  })));
}

async function checkViewport(browser, base, name, viewport, mobile) {
  const page = await browser.newPage();
  await page.setViewport({ ...viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setRequestInterception(true);
  let releaseCore;
  const coreHeld = new Promise((resolve) => { releaseCore = resolve; });
  page.on('request', async (request) => {
    const url = request.url();
    if (url.includes('character-enemy-sheet.png')) await coreHeld;
    await request.continue();
  });
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    const bar = document.getElementById('loadBar');
    // 加载页现在从 HTML 解析完就可见，必须等进度控件被真实初始化后再断言，
    // 否则会读到 aria-valuenow=0 而 bar 还没有内联 width。
    return el && !el.classList.contains('is-hidden') && bar?.style.width && document.getElementById('loadPct');
  }, { timeout: 30000 });
  await page.waitForFunction(() => {
    const image = document.querySelector('.load-manga');
    return image?.naturalWidth === 1024 && image.classList.contains('is-ready');
  }, { timeout: 15000 });
  const state = await page.evaluate(() => {
    const rect = (selector) => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    const image = document.querySelector('.load-manga');
    const loading = document.getElementById('loading');
    const track = document.getElementById('loadBarTrack');
    return {
      title: document.querySelector('.load-retro-title').textContent,
      status: document.getElementById('loadStep').textContent,
      percent: document.getElementById('loadPct').textContent,
      aria: track.getAttribute('aria-valuenow'),
      barWidth: document.getElementById('loadBar').style.width,
      loadingOpacity: getComputedStyle(loading).opacity,
      image: rect('.load-manga'), panel: rect('.load-manga-panel'),
      right: rect('.load-retro-panel'), progress: rect('.load-progress'),
      natural: [image.naturalWidth, image.naturalHeight],
      objectFit: getComputedStyle(image).objectFit,
      viewport: [innerWidth, innerHeight],
    };
  });
  assert.equal(state.title, 'BOOM，BOOM');
  assert.equal(state.status, '正在为您加载游戏，请稍候');
  assert.equal(state.percent, `${state.aria}%`);
  assert.equal(state.barWidth, `${state.aria}%`);
  assert.deepEqual(state.natural, [1024, 1225]);
  assert.equal(state.objectFit, 'contain');
  const expectedRatio = 1024 / 1225;
  assert.ok(Math.abs(state.image.width / state.image.height - expectedRatio) < 0.002,
    `${name} 漫画不能拉伸：${JSON.stringify(state.image)}`);
  for (const key of ['image', 'right', 'progress']) {
    const r = state[key];
    assert.ok(r.x >= -1 && r.y >= -1 && r.right <= state.viewport[0] + 1 && r.bottom <= state.viewport[1] + 1,
      `${name} ${key} 不能被裁切：${JSON.stringify(r)}`);
  }
  assert.ok(state.progress.width > 120, `${name} 进度条不能过窄`);
  assert.ok(state.right.x >= state.panel.right - 1, `${name} 右侧进度区不能压住漫画`);
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `loading-${name}.png`) });
  releaseCore();
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready, { timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('loading').classList.contains('is-hidden'), { timeout: 10000 });
  assert.equal(await page.evaluate(() => document.getElementById('loadStep').textContent), '正在为您加载游戏，请稍候');
  assert.deepEqual(errors, []);
  console.log(`PASS ${name}: ${viewport.width}x${viewport.height}, manga ${state.image.width.toFixed(1)}x${state.image.height.toFixed(1)}, progress ${state.percent}`);
  await page.close();
}

const { server, base } = await serve();
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  await checkViewport(browser, base, 'desktop', { width: 1366, height: 768 }, false);
  await checkViewport(browser, base, 'mobile-landscape', { width: 844, height: 390 }, true);
  await checkViewport(browser, base, 'small-landscape', { width: 667, height: 375 }, true);
  console.log('[loading-landscape] 全部通过');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
