/** Chrome Performance 战斗基线/复测：同一本地房间、地图、武器与操作序列。 */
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
const LABEL = process.argv[2] || 'before';
const OUT = process.env.PERF_OUT || path.join(ROOT, 'dist', 'screenshots', 'performance');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(OUT, { recursive: true });

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
async function startServer(port, dataDir) {
  const proc = spawn(TSX, ['server-node/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
      DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  proc.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  proc.stderr.on('data', (chunk) => { logs += chunk.toString(); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${base}/healthz`)).ok) return { proc, base, logs: () => logs }; } catch { /* wait */ }
    await sleep(150);
  }
  proc.kill('SIGTERM');
  throw new Error(`server did not start:\n${logs}`);
}
function stats(values) {
  if (!values.length) return { frames: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    frames: values.length, meanMs: +mean.toFixed(2), fps: +(1000 / mean).toFixed(1),
    p50Ms: +pick(.5).toFixed(2), p95Ms: +pick(.95).toFixed(2), p99Ms: +pick(.99).toFixed(2),
    maxMs: +sorted.at(-1).toFixed(2), over33: values.filter((v) => v > 33.4).length,
    over50: values.filter((v) => v > 50).length,
  };
}
function segment(perf, start, end) {
  const a = perf.marks.find((m) => m.name === start)?.time;
  const b = perf.marks.find((m) => m.name === end)?.time;
  if (a == null || b == null) return { missing: [start, end] };
  const frames = perf.frames.filter((f) => f.time >= a && f.time <= b).map((f) => f.dt);
  const longTasks = perf.longTasks.filter((t) => t.start >= a && t.start <= b);
  return {
    durationMs: +(b - a).toFixed(1), ...stats(frames),
    longTasks: longTasks.length,
    longTaskMs: +longTasks.reduce((sum, t) => sum + t.duration, 0).toFixed(1),
    longestTaskMs: +Math.max(0, ...longTasks.map((t) => t.duration)).toFixed(1),
  };
}
async function stopTrace(client, done) {
  const complete = new Promise((resolve) => client.once('Tracing.tracingComplete', resolve));
  await client.send('Tracing.end');
  const { stream } = await complete;
  let text = '';
  for (;;) {
    const chunk = await client.send('IO.read', { handle: stream });
    text += chunk.data || '';
    if (chunk.eof) break;
  }
  await client.send('IO.close', { handle: stream });
  return JSON.parse(text);
}
async function run(browser, base, name, viewport, mobile) {
  const page = await browser.newPage();
  await page.setViewport({ ...viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => {
    performance.setResourceTimingBufferSize(2000);
    const perf = window.__COMBAT_PERF__ = { frames: [], longTasks: [], marks: [] };
    let previous = 0;
    const frame = (time) => {
      if (previous) perf.frames.push({ time, dt: time - previous });
      previous = time;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    try { new PerformanceObserver((list) => {
      for (const e of list.getEntries()) perf.longTasks.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: 'longtask', buffered: true }); } catch { /* unsupported */ }
    window.__perfMark = (name) => {
      const time = performance.now();
      perf.marks.push({ name, time });
      performance.mark(name);
    };
  });
  const client = await page.createCDPSession();
  await client.send('Page.enable');
  await client.send('Tracing.start', {
    categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing',
    transferMode: 'ReturnAsStream',
  });
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await page.evaluate(() => window.__perfMark('room'));
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 60000 });
  await page.evaluate(() => {
    window.__GUNNY_TEST__.selectWeapon('stelevision-1');
    window.__perfMark('battle-ready');
  });
  if (process.env.POW_EXPERIMENT === 'static') {
    await page.addStyleTag({ content: '.pow-button, .pow-button.is-ready, .pow-button.is-selected { animation: none !important; filter: none !important; transition: none !important; }' });
  }
  const mark = (name) => page.evaluate((n) => window.__perfMark(n), name);
  const center = async (selector) => page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, selector);
  const hold = async (selector, ms, key) => {
    if (!mobile) {
      await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); return;
    }
    const p = await center(selector);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    await sleep(ms);
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const tap = async (selector, key) => {
    if (!mobile) { await page.keyboard.press(key); return; }
    const p = await center(selector);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const waitBoom = async () => {
    try {
      await page.waitForFunction(() => window.__GUNNY_TEST__.booms().length > 0, { timeout: 20000, polling: 'raf' });
      return true;
    } catch {
      const state = await page.evaluate(() => ({ state: window.__GUNNY_TEST__.combatState(), booms: window.__GUNNY_TEST__.booms() }));
      console.warn(`[${LABEL} ${name}] explosion not observed: ${JSON.stringify({ phase: state.state?.phase, winner: state.state?.winner, shots: state.state?.playerShots, booms: state.booms })}`);
      return false;
    }
  };
  const waitPlayer = async () => {
    await sleep(400);
    await page.waitForFunction(() => {
      const s = window.__GUNNY_TEST__.combatState();
      return s?.phase === 'player' || s?.winner != null;
    }, { timeout: 30000 });
  };
  await sleep(2500);
  await mark('steady-end');
  await hold('#right', 600, 'ArrowRight');
  await mark('move-end');
  await hold('#fire', 650, 'Space');
  await mark('normal-fired');
  await waitBoom(); await mark('normal-boom');
  await sleep(600); await mark('normal-settled');
  await waitPlayer();
  await tap('#skillExtra2', 'Digit1'); await mark('skill-selected');
  await page.waitForFunction(() => window.__GUNNY_TEST__.combatState()?.selectedSkill === 'extra2', { timeout: 3000 });
  const skillShots = await page.evaluate(() => window.__GUNNY_TEST__.combatState()?.playerShots || 0);
  await hold('#fire', 650, 'Space'); await mark('skill-fired');
  await page.waitForFunction((count) => (window.__GUNNY_TEST__.combatState()?.playerShots || 0) > count, { timeout: 3000 }, skillShots);
  await waitBoom(); await mark('skill-boom');
  await sleep(600); await mark('skill-settled');
  await waitPlayer();
  await page.evaluate(() => window.__GUNNY_TEST__.setEnergy(100));
  await page.waitForFunction(() => !document.querySelector('#pow')?.disabled, { timeout: 3000 });
  if (process.env.POW_EXPERIMENT === 'static') {
    await page.evaluate(() => document.querySelector('#pow')?.getAnimations().forEach((animation) => animation.cancel()));
  }
  const powShots = await page.evaluate(() => window.__GUNNY_TEST__.combatState()?.playerShots || 0);
  await tap('#pow', 'r'); await mark('pow-selected');
  await page.waitForFunction(() => window.__GUNNY_TEST__.combatState()?.powSelected === true, { timeout: 3000 });
  await hold('#fire', 650, 'Space'); await mark('pow-fired');
  await page.waitForFunction((count) => (window.__GUNNY_TEST__.combatState()?.playerShots || 0) > count, { timeout: 3000 }, powShots);
  await waitBoom(); await mark('pow-boom');
  await sleep(600); await mark('pow-settled');
  const data = await page.evaluate(() => ({
    perf: window.__COMBAT_PERF__,
    resources: performance.getEntriesByType('resource').map((e) => ({
      name: e.name, start: e.startTime, duration: e.duration, transferSize: e.transferSize, decodedBodySize: e.decodedBodySize,
    })),
    snapshot: window.__GUNNY_TEST__.snapshot(),
    workerReady: window.__GUNNY_TEST__.searchWorkerReady(),
    explosionFrames: window.__GUNNY_TEST__.explosionFrames(),
  }));
  const trace = await stopTrace(client);
  const traceEvents = Array.isArray(trace) ? trace : trace.traceEvents;
  fs.writeFileSync(path.join(OUT, `${LABEL}-${name}-trace.json`), JSON.stringify({ traceEvents }));
  const completed = traceEvents.filter((e) => e.ph === 'X' && e.dur > 0);
  const byName = {};
  for (const e of completed) {
    const row = byName[e.name] ||= { count: 0, totalMs: 0, maxMs: 0 };
    row.count += 1; row.totalMs += e.dur / 1000; row.maxMs = Math.max(row.maxMs, e.dur / 1000);
  }
  for (const row of Object.values(byName)) {
    row.totalMs = +row.totalMs.toFixed(1); row.maxMs = +row.maxMs.toFixed(1);
  }
  const blast = data.resources.filter((r) => r.name.includes('/boom-'));
  const summary = {
    label: LABEL, viewport: name, mapId: data.snapshot.mapId, weapon: data.snapshot.weapon,
    searchWorkerReady: data.workerReady,
    explosionFrames: data.explosionFrames,
    segments: {
      bootToBattle: segment(data.perf, 'room', 'battle-ready'),
      steady: segment(data.perf, 'battle-ready', 'steady-end'),
      move: segment(data.perf, 'steady-end', 'move-end'),
      normal: segment(data.perf, 'normal-fired', 'normal-settled'),
      skill: segment(data.perf, 'skill-selected', 'skill-settled'),
      pow: segment(data.perf, 'pow-selected', 'pow-settled'),
    },
    resources: {
      total: data.resources.length, blastPngs: blast.length,
      blastTransferBytes: blast.reduce((s, r) => s + (r.transferSize || 0), 0),
      blastDecodedBytes: blast.reduce((s, r) => s + (r.decodedBodySize || 0), 0),
      blastDurationMs: +blast.reduce((s, r) => s + r.duration, 0).toFixed(1),
    },
    traceTasks: Object.fromEntries(Object.entries(byName).sort((a, b) => b[1].totalMs - a[1].totalMs).slice(0, 24)),
  };
  fs.writeFileSync(path.join(OUT, `${LABEL}-${name}-summary.json`), JSON.stringify(summary, null, 2));
  console.log(`\n[${LABEL} ${name}] ${JSON.stringify(summary.segments, null, 2)}`);
  console.log(`resources=${JSON.stringify(summary.resources)}`);
  await page.close();
}

const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddt-perf-'));
const server = await startServer(port, dataDir);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
try {
  if (process.env.PERF_VIEWPORTS !== 'mobile') await run(browser, server.base, 'desktop', { width: 1366, height: 768 }, false);
  if (process.env.PERF_VIEWPORTS !== 'desktop') await run(browser, server.base, 'mobile-landscape', { width: 844, height: 390 }, true);
} catch (error) {
  console.error(error.stack || error);
  console.error(server.logs().slice(-4000));
  process.exitCode = 1;
} finally {
  await browser.close();
  const exited = new Promise((resolve) => server.proc.once('exit', resolve));
  server.proc.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (server.proc.exitCode === null) server.proc.kill('SIGKILL');
}
