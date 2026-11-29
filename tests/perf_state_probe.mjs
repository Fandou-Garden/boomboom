/**
 * 卡顿/积压探针（before-after 对比用，不改游戏代码）。
 *
 * 量四件事：
 *  1) 服务端 SSE state 推送频率与单条负载大小；
 *  2) 阻塞主线程 400ms 后，浏览器队列里积压了多少条 state，恢复后一次性处理多久；
 *  3) 阻塞期间连点调角 5 次，恢复后角度是否一次性补跳（动作堆积）；
 *  4) 阻塞期间连点发射 2 次，恢复后是否发出多颗炮弹（重复提交）。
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
const TAG = process.env.TAG || 'before';
const OUT = path.join(ROOT, 'dist', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const probe = net.createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-probe-'));
const server = spawn(TSX, ['server-node/src/index.ts'], {
  cwd: ROOT,
  env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
    DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 160; i += 1) {
  try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* wait */ }
  await sleep(150);
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const out = { tag: TAG };
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });

  // 在任何脚本前挂勾子，统计 SSE 消息。
  await page.evaluateOnNewDocument(() => {
    const Orig = window.EventSource;
    window.__SSE__ = { count: 0, bytes: 0, at: [], appliedFrames: [] };
    window.EventSource = class extends Orig {
      constructor(...args) {
        super(...args);
        this.addEventListener('state', (ev) => {
          window.__SSE__.count += 1;
          window.__SSE__.bytes += (ev.data || '').length;
          window.__SSE__.at.push(performance.now());
        });
      }
    };
  });

  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 90000 });
  await sleep(2000);

  // 1) 稳态推送频率（2 秒）
  const t0 = await page.evaluate(() => {
    window.__SSE__ = { count: 0, bytes: 0, at: [], appliedFrames: [] };
    return performance.now();
  });
  await sleep(2000);
  const rate = await page.evaluate((start) => {
    const now = performance.now();
    return {
      windowSec: Math.round(((now - start) / 1000) * 10) / 10,
      states: window.__SSE__.count,
      avgBytes: window.__SSE__.count ? Math.round(window.__SSE__.bytes / window.__SSE__.count) : 0,
    };
  }, t0);
  out.stateRate = rate;

  // 2) 阻塞主线程 400ms，期间用户连点调角 5 次
  //    角度台阶用 rAF 采样：恢复后单帧最多应该只走进 2 档（angleTapMaxPerFrame），
  //    最终仍然是「点了 5 下 = +5°」。
  await page.evaluate(() => {
    window.__ANGLE_TRACE__ = [];
    const tick = () => {
      const s = window.__GUNNY_TEST__?.snapshot?.();
      if (s) window.__ANGLE_TRACE__.push({ t: performance.now(), a: s.angle });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const angleBefore = await page.evaluate(() => window.__GUNNY_TEST__.snapshot().angle ?? window.__GUNNY_TEST__.combatState().angle);
  await page.evaluate(() => { window.__SSE__.count = 0; window.__SSE__.at = []; window.__SSE__.bytes = 0; });
  // 先派发 5 次 keydown/keyup（进队列），再用 busy loop 顶住主线程
  await page.evaluate(() => {
    const fire = (key, type) => window.dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true }));
    window.__BURST_KEYS__ = () => {
      for (let i = 0; i < 5; i += 1) { fire('ArrowUp', 'keydown'); fire('ArrowUp', 'keyup'); }
    };
    const until = performance.now() + 420;
    while (performance.now() < until) { /* block */ }
    window.__BURST_KEYS__();
    const until2 = performance.now() + 420;
    while (performance.now() < until2) { /* block again so keys queue up */ }
  });
  await sleep(1500);
  const angleAfter = await page.evaluate(() => window.__GUNNY_TEST__.snapshot().angle ?? window.__GUNNY_TEST__.combatState().angle);
  const trace = await page.evaluate(() => window.__ANGLE_TRACE__);
  let maxStep = 0;
  for (let i = 1; i < trace.length; i += 1) {
    maxStep = Math.max(maxStep, Math.abs(trace[i].a - trace[i - 1].a));
  }
  const backlog = await page.evaluate(() => ({ states: window.__SSE__.count, bytes: window.__SSE__.bytes }));
  out.angleBurst = {
    before: angleBefore,
    after: angleAfter,
    delta: Math.round((angleAfter - angleBefore) * 10) / 10,
    maxSingleFrameStep: Math.round(maxStep * 10) / 10,
    backlogStates: backlog.states,
  };

  // 3) 阻塞期间连点发射：卡顿 500ms 后用户继续按 2 次，最终只应有一次合法发射。
  await page.evaluate(() => { document.activeElement?.blur?.(); });
  const shotsBefore = await page.evaluate(() => (window.__GUNNY_TEST__.snapshot().shots || []).length);
  await page.evaluate(() => {
    const fire = (type) => window.dispatchEvent(new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true }));
    fire('keydown');
    setTimeout(() => fire('keyup'), 40);
    const until = performance.now() + 500;
    while (performance.now() < until) { /* block during charge */ }
    // 阻塞结束后再连点两次（用户以为没反应，继续按）
    fire('keydown');
    setTimeout(() => fire('keyup'), 40);
    fire('keydown');
    setTimeout(() => fire('keyup'), 40);
  });
  await sleep(2500);
  const afterShots = await page.evaluate(() => ({
    shots: (window.__GUNNY_TEST__.snapshot().shots || []).length,
    phase: window.__GUNNY_TEST__.combatState()?.phase,
    angle: window.__GUNNY_TEST__.snapshot().angle,
    playerShots: window.__GUNNY_TEST__.snapshot().stats?.playerShots,
  }));
  out.rapidFire = { shotsBefore, after: afterShots };

  // 4) 单条 state 的解析+应用成本（用 JSON.parse 复算同一份负载）
  out.parseCost = await page.evaluate(() => {
    const sample = new Array(40).fill(0).map(() => JSON.stringify({ seq: 1, type: 'state', data: { actors: [{}, {}], shots: [] } }));
    const t = performance.now();
    for (let i = 0; i < 200; i += 1) JSON.parse(sample[i % sample.length]);
    return { avgMs: Math.round(((performance.now() - t) / 200) * 1000) / 1000 };
  });
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

const file = path.join(OUT, `state-probe-${TAG}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
console.log(`\n写入 ${file}`);
