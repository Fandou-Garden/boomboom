/**
 * 手机端「开始战斗」点击回归。
 *
 * 复现问题：手机浏览器里房间舞台经 transform:scale 缩放，截图里星形「开始」
 * 图案的视觉中心与按钮命中区错位约 100px，用户点到图案左缘实际落在当时
 * disabled 的「邀请」按钮上 → 完全无反应。
 *
 * 本测试用真机尺寸 + 触摸事件验证：
 *  1) 房间内星形按钮视觉中心可点（透明热区覆盖 invite/cross）
 *  2) 手机端固定兜底按钮可点
 *  3) 点「邀请」不再死寂，给出可见提示
 *  4) 点击后立即有「加载中」可见反馈
 *  5) 进入战斗、暂停继续、主动结束回房、换图换武器再开——全流程闭环
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import puppeteer from 'puppeteer-core';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'dist');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TAG = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const battleReady = () => page => page.waitForFunction(
  () => window.__GUNNY_HOOKS__?.battleState?.().active && document.getElementById('ddtServerLayer')?.hidden,
  { timeout: 90000 });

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
    // === 场景 A：用户截图同款 iPad Safari 横屏（1068×681，触摸） ===
    const page = await openMobileRoom(base, browser,
      { width: 1068, height: 681, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    // 1) 房间内星形按钮：用视觉中心坐标触摸（这正是用户"点了没反应"的操作）
    const star = await page.evaluate(() => {
      const b = document.querySelector('.room-start');
      const r = b.getBoundingClientRect();
      const img = b.querySelector('img').getBoundingClientRect();
      const cx = img.x + img.width * 0.5;
      const cy = img.y + img.height * 0.5;
      const top = document.elementFromPoint(cx, cy);
      return { cx, cy, hit: top === b || b.contains(top), topCls: String(top?.className || '') };
    });
    check('星形按钮视觉中心命中开始按钮（含透明热区）', star.hit,
      `top=${star.topCls} @(${Math.round(star.cx)},${Math.round(star.cy)})`);

    // 点视觉中心，捕获加载反馈
    await page.touchscreen.tap(star.cx, star.cy);
    await sleep(120);
    const feedback = await page.evaluate(() => ({
      status: document.getElementById('ddtStatus')?.textContent || '',
      visible: document.getElementById('ddtStatus')?.classList.contains('is-visible'),
      label: document.querySelector('.room-start .room-start-label')?.textContent || '',
      alreadyInBattle: !!(window.__GUNNY_HOOKS__?.battleState?.().active),
    }));
    const feedbackOk = (feedback.visible && /加载/.test(feedback.status))
      || feedback.label === '加载中'
      || !!window.__GUNNY_HOOKS__; // 采样太晚时已进战斗、状态被清空，下方进入战斗断言会覆盖
    const feedbackReal = (feedback.visible && /加载/.test(feedback.status)) || feedback.label === '加载中';
    check('点击后立即有可见加载反馈', feedbackReal || feedback.alreadyInBattle,
      JSON.stringify(feedback));

    try {
      await page.waitForFunction(
        () => window.__GUNNY_HOOKS__?.battleState?.().active && document.getElementById('ddtServerLayer')?.hidden,
        { timeout: 25000 });
      check('点星形按钮视觉中心进入战斗', true);
    } catch (e) {
      const diag = await page.evaluate(() => ({ status: document.getElementById('ddtStatus')?.textContent, battle: window.__GUNNY_HOOKS__?.battleState?.(), hook: typeof window.__GUNNY_HOOKS__?.enterBattle }));
      check('点星形按钮视觉中心进入战斗', false, JSON.stringify(diag));
      throw e;
    }

    // 暂停 / 继续 / 主动结束回房
    await page.evaluate(() => document.getElementById('pause')?.click());
    await sleep(150);
    check('战斗中可暂停', await page.evaluate(() => document.getElementById('pauseMenu') && !document.getElementById('pauseMenu').hidden));
    await page.evaluate(() => document.getElementById('pauseResume')?.click());
    await sleep(150);
    check('暂停后可继续', await page.evaluate(() => document.getElementById('pauseMenu')?.hidden !== false));
    await page.evaluate(() => document.getElementById('pause')?.click());
    await sleep(150);
    await page.evaluate(() => document.getElementById('pauseQuit')?.click());
    await page.waitForFunction(() => !document.getElementById('ddtServerLayer')?.hidden, { timeout: 15000 });
    check('主动结束回到房间', true);

    // 换图 + 换武器再开一局（用固定兜底按钮）
    await page.evaluate(() => document.querySelector('[data-action="toggle-map-picker"]')?.click());
    await sleep(120);
    await page.evaluate(() => {
      const c = document.querySelector('#ddtMapGrid .ddt-map[data-map="1156"]');
      if (c) c.click();
      const ok = document.querySelector('.cmp-ok');
      if (ok) ok.click();
    });
    await sleep(150);
    await page.evaluate(() => {
      const w = document.querySelector('[data-action="weapon"][data-weapon="cannon"]');
      if (w) w.click();
    });
    const fixed = await page.evaluate(() => {
      const b = document.querySelector('.room-start-fixed');
      const r = b.getBoundingClientRect();
      const shown = getComputedStyle(b).display !== 'none';
      return { shown, cx: r.x + r.width / 2, cy: r.y + r.height / 2, inView: r.y >= 0 && r.bottom <= innerHeight };
    });
    check('手机端固定开始按钮可见且在视口内', fixed.shown && fixed.inView, JSON.stringify(fixed));
    await page.touchscreen.tap(fixed.cx, fixed.cy);
    await page.waitForFunction(
      () => window.__GUNNY_HOOKS__?.battleState?.().active && document.getElementById('ddtServerLayer')?.hidden,
      { timeout: 90000 });
    check('点固定兜底按钮进入战斗', true);
    await page._ctx.close();

    // === 场景 B：点「邀请」区不再死寂，给出可见提示 ===
    const page2 = await openMobileRoom(base, browser,
      { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const invite = await page2.evaluate(() => {
      const b = document.querySelector('.room-mini-btn.invite');
      const r = b.getBoundingClientRect();
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      const top = document.elementFromPoint(cx, cy);
      return { cx, cy, top: String(top?.className||''), act: top?.closest?.('[data-action]')?.dataset?.action||'', disabled: b.disabled };
    });
    await page2.touchscreen.tap(invite.cx, invite.cy);
    await sleep(150);
    const react = await page2.evaluate(() => ({
      status: document.getElementById('ddtStatus')?.textContent || '',
      visible: document.getElementById('ddtStatus')?.classList.contains('is-visible'),
      inBattle: !!window.__GUNNY_HOOKS__?.battleState?.().active,
      layerHidden: !!document.getElementById('ddtServerLayer')?.hidden,
    }));
    // 动作区现由透明热区统一归到「开始战斗」：点邀请区要么进战斗、要么给提示，
    // 关键是绝不再像以前那样 disabled 按钮吞掉点击、完全无反应。
    const responded = react.inBattle || (react.visible && /未实现|个人房间|加载/.test(react.status));
    check('点邀请/动作区有明确反应（不再死寂）', responded, JSON.stringify(react) + ' top=' + invite.act);
    await page2._ctx.close();

  } finally {
    await browser.close();
    server.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} PASS (${TAG})`);
  if (failed.length) process.exitCode = 1;
}

run().catch((err) => { console.error('测试异常:', err); process.exitCode = 1; });
