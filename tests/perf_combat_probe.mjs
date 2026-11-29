/**
 * 战斗卡顿探针：量化「帧间隔 / longtask / 各阶段耗时 / 输入响应延迟」。
 *
 * 用法：
 *   node tests/perf_combat_probe.mjs            # 桌面，无节流
 *   CPU=4 node tests/perf_combat_probe.mjs      # 4x CPU 节流，模拟低端手机
 *   MOBILE=1 node tests/perf_combat_probe.mjs   # 手机横屏视口 + 触摸输入
 *
 * 输出：JSON + 人读摘要，写入 dist/screenshots/perf-probe-<tag>.json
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
const CPU = Number(process.env.CPU || 1);
const MOBILE = process.env.MOBILE === '1';
const TAG = process.env.TAG || `${MOBILE ? 'mobile' : 'desktop'}-cpu${CPU}-${Date.now()}`;
const OUT = path.join(ROOT, 'dist', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const probe = net.createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-probe-'));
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

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
const report = { tag: TAG, cpu: CPU, mobile: MOBILE };

try {
  const page = await browser.newPage();
  if (MOBILE) {
    await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  } else {
    await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  }
  const client = await page.target().createCDPSession();
  await client.send('Performance.enable');
  if (CPU > 1) await client.send('Emulation.setCPUThrottlingRate', { rate: CPU });

  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 90000 });
  await sleep(2000);

  // 采集器：rAF 间隔 + longtask + 每帧游戏阶段耗时（若主循环已暴露）。
  await page.evaluate(() => {
    const w = window;
    w.__PERF__ = { frames: [], longtasks: [], phases: { update: [], render: [], ui: [], input: [] } };
    let last = performance.now();
    const tick = (t) => {
      const gap = t - last;
      last = t;
      w.__PERF__.frames.push(gap);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) w.__PERF__.longtasks.push(Math.round(entry.duration));
      }).observe({ entryTypes: ['longtask'] });
    } catch { /* unsupported */ }
  });

  const reset = () => page.evaluate(() => {
    window.__PERF__.frames.length = 0;
    window.__PERF__.longtasks.length = 0;
    for (const k of Object.keys(window.__PERF__.phases)) window.__PERF__.phases[k].length = 0;
    window.__GUNNY_PERF__?.reset?.();
  });
  const collect = () => page.evaluate(() => {
    const f = window.__PERF__.frames.slice().sort((a, b) => a - b);
    const pick = (q) => (f.length ? Math.round(f[Math.min(f.length - 1, Math.floor(f.length * q))] * 10) / 10 : null);
    const stat = (arr) => {
      if (!arr.length) return null;
      const s = arr.slice().sort((a, b) => a - b);
      return {
        n: s.length,
        p50: Math.round(s[Math.floor(s.length * 0.5)] * 100) / 100,
        p95: Math.round(s[Math.floor(s.length * 0.95)] * 100) / 100,
        max: Math.round(s[s.length - 1] * 100) / 100,
        sum: Math.round(s.reduce((a, b) => a + b, 0) * 10) / 10,
      };
    };
    const phases = {};
    for (const [k, v] of Object.entries(window.__PERF__.phases)) phases[k] = stat(v);
    return {
      frameCount: window.__PERF__.frames.length,
      frame: { p50: pick(0.5), p95: pick(0.95), max: Math.round(f[f.length - 1] * 10) / 10 },
      longFrames: window.__PERF__.frames.filter((x) => x > 50).length,
      longTasks: window.__PERF__.longtasks.slice(),
      longTaskTotal: window.__PERF__.longtasks.reduce((a, b) => a + b, 0),
      phases,
      // 主循环里按阶段打点：net（网络快照消费）/ update / render / ui。
      segment: window.__GUNNY_PERF__?.snapshot?.() ?? null,
    };
  });

  // ---- 场景 1：连续快速操作（移动+调角+蓄力+发射）----
  const ROUNDS = Number(process.env.ROUNDS || 12);
  await reset();
  const t0 = Date.now();
  for (let i = 0; i < ROUNDS; i += 1) {
    await page.evaluate(() => document.activeElement?.blur?.());
    // 移动：快按快放，模拟连点
    await page.keyboard.down(i % 2 ? 'ArrowLeft' : 'ArrowRight');
    await sleep(70);
    await page.keyboard.up(i % 2 ? 'ArrowLeft' : 'ArrowRight');
    // 调角连点
    for (let k = 0; k < 4; k += 1) {
      await page.keyboard.down(i % 2 ? 'ArrowUp' : 'ArrowDown');
      await page.keyboard.up(i % 2 ? 'ArrowUp' : 'ArrowDown');
      await sleep(30);
    }
    // 蓄力 + 发射
    await page.keyboard.down('Space');
    await sleep(180);
    await page.keyboard.up('Space');
    await sleep(900);
    // 若仍在飞行/结算，等待回到 player
    try {
      await page.waitForFunction(() => window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 12000 });
    } catch { /* 忽略：可能回合已结束 */ }
    await sleep(120);
  }
  const burst = await collect();
  report.burstMs = Date.now() - t0;
  report.burst = burst;

  // ---- 场景 2：待机基线（无输入）2 秒 ----
  await reset();
  await sleep(2000);
  report.idle = await collect();

  const metrics = await client.send('Performance.getMetrics');
  const map = Object.fromEntries(metrics.metrics.map((m) => [m.name, m.value]));
  report.metrics = {
    JSHeapUsedMB: Math.round((map.JSHeapUsedSize / 1048576) * 10) / 10,
    Nodes: map.Nodes,
    Documents: map.Documents,
    LayoutCount: map.LayoutCount,
    RecalcStyleCount: map.RecalcStyleCount,
    ScriptDurationMs: Math.round(map.ScriptDuration * 1000),
    LayoutDurationMs: Math.round(map.LayoutDuration * 1000),
    TaskDurationMs: Math.round(map.TaskDuration * 1000),
  };
  report.domNodes = await page.evaluate(() => document.getElementsByTagName('*').length);
  report.gunny = await page.evaluate(() => {
    const s = window.__GUNNY_TEST__?.snapshot?.();
    return s ? { phase: s.phase, actors: s.actors.length, poses: s.poses } : null;
  });
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

const file = path.join(OUT, `perf-probe-${TAG}.json`);
fs.writeFileSync(file, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log(`\n写入 ${file}`);
