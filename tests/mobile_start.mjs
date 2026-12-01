/** Verify the public room and battle controls with touch input at tablet and phone sizes. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import puppeteer from 'puppeteer-core';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'dist');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TAG = process.argv[2] || 'run';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}

const TYPES = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.gz': 'application/gzip', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

function staticServe(dir) {
  return http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    const f = path.join(dir, p === '/' ? 'index.html' : p);
    if (!f.startsWith(dir)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (err, buf) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
}

/** 建一个干净本地房间的手机浏览器上下文。 */
async function openMobileRoom(base, browser, viewport) {
  // 每次用全新无痕 context，localStorage 天然干净，避免 reload 打乱 boot 初始化。
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  await page.setViewport(viewport);
  await page.setCacheEnabled(false);
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__GUNNY_ROOM_UI__ && document.querySelector('[data-action="start-battle"]'), { timeout: 30000 });
  page._ctx = context;
  return page;
}

async function waitForBattle(page) {
  await page.waitForFunction(() => window.__GUNNY_HOOKS__?.battleState().active
    && document.getElementById('ddtServerLayer').hidden, { timeout: 90000 });
}

async function run() {
  const port = await freePort();
  const server = staticServe(DIR);
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const base = `http://127.0.0.1:${port}`;
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
  });

  try {
    const start = '[data-action="start-battle"]';
    for (const [width, height] of [[1068, 681], [844, 390], [568, 320]]) {
      const page = await openMobileRoom(base, browser, {
        width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      });
      // Wait for the boot overlay to release hit testing before the first tap.
      await page.waitForFunction((selector) => {
        const button = document.querySelector(selector);
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }, {}, start);
      const controls = await page.evaluate((selector) => {
        const boxes = Array.from(document.querySelectorAll('.ddt-weapon-row button'), b => {
          const r = b.getBoundingClientRect();
          return { width: r.width, height: r.height, visible: b.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 3)) };
        });
        return { starts: document.querySelectorAll(selector).length, boxes };
      }, start);
      check(`${width} 横屏只有一个开始入口，两排武器完整可点`, controls.starts === 1
        && controls.boxes.length === 8 && controls.boxes.every(b => b.visible));
      if (height < 550) check(`${width} 武器触区至少 44×44`, controls.boxes.every(b => b.width >= 44 && b.height >= 44));

      await page.tap('[data-action="toggle-map-picker"]');
      await page.waitForSelector('#roomMapPicker:not([hidden])');
      await page.tap('[data-map="1002"]');
      await page.tap('.cmp-ok');
      await page.waitForSelector('#roomMapPicker[hidden]');
      await page.tap('[data-action="weapon"][data-weapon="sbrick-2"]');
      await page.waitForSelector('[data-weapon="sbrick-2"][aria-pressed="true"]');
      // Capture the actual loading text even when a warm cache skips past it in one frame.
      await page.evaluate(() => {
        const label = document.querySelector('.room-start-label');
        const observer = new MutationObserver(() => {
          if (label.textContent === '加载中') {
            window.sawStartFeedback = true;
            observer.disconnect();
          }
        });
        observer.observe(label, { childList: true, subtree: true });
      });
      await page.tap(start);
      await waitForBattle(page);
      const state = await page.evaluate(() => ({
        ...window.__GUNNY_HOOKS__.battleState(),
        loading: window.sawStartFeedback,
        historyHidden: document.querySelector('#previousWind').hidden,
      }));
      check(`${width} 开战显示加载并带入实选地图和武器`, state.loading && state.mapId === '1002' && state.weaponId === 'sbrick-2');
      check(`${width} 首回合隐藏上一回合风力`, state.historyHidden);
      await page.waitForFunction(() => {
        const btn = document.getElementById('pause');
        const r = btn.getBoundingClientRect();
        return btn.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      await page.tap('#pause');
      await page.waitForSelector('#pauseMenu:not([hidden])');
      await page.tap('#pauseResume');
      await page.waitForSelector('#pauseMenu[hidden]');
      await page.tap('#pause');
      await page.waitForSelector('#pauseMenu:not([hidden])');
      await page.tap('#pauseQuit');
      await page.waitForFunction(() => !document.getElementById('ddtServerLayer').hidden);
      check(`${width} 暂停、继续、返回房间保留配置`, await page.evaluate(() => {
        const { mapId, weaponId } = window.__GUNNY_ROOM_UI__.getLoadout();
        return mapId === '1002' && weaponId === 'sbrick-2';
      }));
      await page._ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS (${TAG})`);
  if (failed.length) process.exitCode = 1;
}

run().catch((err) => { console.error('测试异常:', err); process.exitCode = 1; });
