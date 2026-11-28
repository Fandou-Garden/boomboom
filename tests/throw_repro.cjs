/**
 * 复现「极·黑白家电」战斗投掷动作：抓取蓄力、发射瞬间、飞行中的截图与姿态数据。
 * 只读不改业务逻辑，输出到 tests/screenshots/throw-*.png
 */
const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL = process.env.GAME_URL || 'http://127.0.0.1:8077/?test=1';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--window-size=1280,760'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) console.log('CONSOLE-ERR', m.text()); });

  // 慢放引擎时钟：出手动画只有 280ms，直接截图抓不到中间帧。
  await page.evaluateOnNewDocument(() => {
    const realNow = performance.now.bind(performance);
    const t0 = realNow();
    performance.now = () => t0 + (realNow() - t0) * 0.12;
  });
  // 相机锁在出手者身上（只影响测试页），否则飞行相机会把人物甩出画面。
  await page.evaluateOnNewDocument(async () => {
    const cam = await import('/js/camera.js?v=33');
    const orig = cam.Camera.prototype.update;
    cam.Camera.prototype.update = function (opts) {
      return orig.call(this, { ...opts, mode: 'player', shot: null });
    };
  });

  await page.goto(`${URL}&fresh=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready, { timeout: 60000 });
  await sleep(1500);

  console.log('selectWeapon =', await page.evaluate(() => window.__GUNNY_TEST__.selectWeapon('stelevision-1')));
  await sleep(600);

  const snap = async () => page.evaluate(() => {
    const s = window.__GUNNY_TEST__.snapshot();
    return {
      phase: s.phase, charging: s.charging, angle: s.angle,
      poses: s.poses, fireTimer: s.actors.map((a) => a.fireTimer),
      shots: (s.shots || []).length,
      actorRect: window.__GUNNY_TEST__.controlRects().actors?.[0],
    };
  });

  console.log('idle   =', JSON.stringify(await snap()));
  await page.screenshot({ path: path.join(SHOTS, 'throw-00-idle.png') });

  // 蓄力
  await page.evaluate(() => {
    document.querySelector('#fire')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, isPrimary: true }));
  });
  await sleep(700);
  console.log('charge =', JSON.stringify(await snap()));
  await page.screenshot({ path: path.join(SHOTS, 'throw-01-charging.png') });

  // 松手发射，连抓出手帧
  await page.evaluate(() => {
    document.querySelector('#fire')?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, isPrimary: true }));
  });
  for (let i = 0; i < 7; i += 1) {
    const s = await snap();
    console.log(`fire#${i} =`, JSON.stringify({ poses: s.poses, fireTimer: s.fireTimer, shots: s.shots }));
    await page.screenshot({ path: path.join(SHOTS, `throw-02-fire-${i}.png`) });
  }

  await sleep(700);
  console.log('after  =', JSON.stringify(await snap()));
  await page.screenshot({ path: path.join(SHOTS, 'throw-03-flight.png') });

  await browser.close();
  console.log('done');
})().catch((e) => { console.error(e); process.exit(1); });
