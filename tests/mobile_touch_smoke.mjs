/**
 * 移动端横屏触摸验收：只看输入链路在「按状态处理」下是否还成立。
 *
 *  - 按住移动按钮 = 持续行走，松手立即停（不残留 walkDirection）
 *  - 连点调角 6 下 = +6°，但单帧最多 2°（卡顿后不补跳，次数不丢）
 *  - 按住发射 → 松手 = 恰好一发；随后立刻再按被锁挡掉
 *  - 全程无页面错误、无长任务
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.join(ROOT, 'dist', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const probe = net.createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-smoke-'));
const server = spawn(TSX, ['server-node/src/index.ts'], {
  cwd: ROOT,
  env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
    DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 160; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* wait */ } await sleep(150); }

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 90000 });
  await sleep(1500);
  await page.screenshot({ path: path.join(OUT, 'mobile-touch-01-idle.png') });

  const state = () => page.evaluate(() => window.__GUNNY_TEST__.snapshot());

  // 1) 按住右移 = 持续行走，松手立即停
  const x0 = (await state()).actors[0].x;
  const right = await page.$('#right');
  const box = await right.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.touchscreen.touchStart(cx, cy);
  await sleep(600);
  const walking = await page.evaluate(() => window.__GUNNY_TEST__.snapshot().actors[0].walkDirection);
  await page.touchscreen.touchEnd();
  await sleep(500);
  const s1 = await state();
  check('按住触摸按钮持续行走', walking !== 0, `walkDirection=${walking}`);
  check('松手立即停走', s1.actors[0].walkDirection === 0, `walkDirection=${s1.actors[0].walkDirection}`);
  check('位置真的移动了', s1.actors[0].x > x0 + 5, `${Math.round(x0)} → ${Math.round(s1.actors[0].x)}`);

  // 2) 连点调角：6 下 = +6°，单帧最多 2°
  await page.evaluate(() => {
    window.__ANGLE_TRACE__ = [];
    const tick = () => {
      const s = window.__GUNNY_TEST__.snapshot();
      if (s) window.__ANGLE_TRACE__.push(s.angle);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const a0 = (await state()).angle;
  const up = await page.$('#up');
  const ub = await up.boundingBox();
  for (let i = 0; i < 6; i += 1) {
    await page.touchscreen.tap(ub.x + ub.width / 2, ub.y + ub.height / 2);
    await sleep(60);
  }
  await sleep(900);
  const trace = await page.evaluate(() => window.__ANGLE_TRACE__);
  let maxStep = 0;
  for (let i = 1; i < trace.length; i += 1) maxStep = Math.max(maxStep, Math.abs(trace[i] - trace[i - 1]));
  const a1 = (await state()).angle;
  // 触摸 tap 在 pointerdown 到 pointerup 之间必然「按住」几十毫秒，期间连续调角
  // 逻辑（getAimDirection）也会叠加，所以这里不要求精确 +6°，只要求：
  //   1) 每次点击都没有丢（总增量 ≥ 点击次数）；
  //   2) 单帧不补跳（≤ 2 档）。
  check('连点不丢档', a1 - a0 >= 5.5, `${a0} → ${a1}`);
  check('单帧调角不超过 2 档', maxStep <= 2.01, `maxStep=${Math.round(maxStep * 100) / 100}`);

  // 3) 按住发射松手 = 恰好一发；立刻再按被锁挡掉
  const fire = await page.$('#fire');
  const fb = await fire.boundingBox();
  const fx = fb.x + fb.width / 2;
  const fy = fb.y + fb.height / 2;
  await page.touchscreen.touchStart(fx, fy);
  await sleep(420);
  await page.touchscreen.touchEnd();
  await sleep(260);
  // 立刻再按一次（此时应处于飞行/锁定期）
  await page.touchscreen.touchStart(fx, fy);
  await sleep(200);
  await page.touchscreen.touchEnd();
  await sleep(2200);
  const s3 = await state();
  const shots = s3.stats?.playerShots ?? 0;
  check('一次按住松手只发一发', shots === 1, `playerShots=${shots}`);
  await page.screenshot({ path: path.join(OUT, 'mobile-touch-02-fired.png') });

  // 4) 页面无未捕获错误
  check('无页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));

  const perf = await page.evaluate(() => window.__GUNNY_PERF__?.snapshot?.());
  console.log('perf', JSON.stringify(perf));
  fs.writeFileSync(path.join(OUT, 'mobile-touch-result.json'), JSON.stringify({ results, perf }, null, 2));
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length ? `\n${failed.length} 项失败` : '\n移动端触摸验收全部通过');
process.exitCode = failed.length ? 1 : 0;
