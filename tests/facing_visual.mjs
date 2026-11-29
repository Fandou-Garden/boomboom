/**
 * 朝向视觉 A/B：同一房间、同一帧，分别用「发布版 scaleX = -facing」与
 * 「旧版 scaleX = +facing」渲染，输出两张截图，用来和用户实拍画面对照，
 * 避免再靠主观猜翻转符号。
 *
 * 用法：CHROME_PATH=... node tests/facing_visual.mjs
 * 输出：dist/screenshots/facing-visual-{shipped,legacy}.png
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
const RENDERER = path.join(ROOT, 'dist', 'js', 'renderer.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

async function freePort() {
  const probe = net.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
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
  proc.stdout.on('data', (c) => { logs += c.toString(); });
  proc.stderr.on('data', (c) => { logs += c.toString(); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${base}/healthz`)).ok) return { proc, base }; } catch { /* wait */ }
    await sleep(150);
  }
  proc.kill('SIGTERM');
  throw new Error(`server did not start:\n${logs}`);
}

const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomboom-facing-visual-'));
const { proc, base } = await startServer(port, dataDir);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const rendererSource = fs.readFileSync(RENDERER, 'utf8');
const marker = 'const ACTOR_VISUAL_FLIP = -1;';
const legacy = rendererSource.replace(marker, 'const ACTOR_VISUAL_FLIP = 1;');
if (rendererSource === legacy) throw new Error('renderer.js 未找到 ACTOR_VISUAL_FLIP = -1');
console.log(`人物绘制点数量：${(rendererSource.match(/ctx\.scale\(ACTOR_VISUAL_FLIP \* direction/g) || []).length}`);

try {
  for (const label of ['shipped', 'legacy']) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (req.url().includes('/js/renderer.js')) {
        req.respond({ status: 200, contentType: 'text/javascript; charset=utf-8',
          body: label === 'legacy' ? legacy : rendererSource });
      } else req.continue();
    });
    await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
    await page.click('[data-action="start-battle"]');
    await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 60000 });
    await sleep(1400);
    const st = await page.evaluate(() => {
      const s = window.__GUNNY_TEST__.snapshot();
      return { actors: s.actors.map((a) => ({ id: a.id, x: Math.round(a.x), facing: a.facing })), angle: Math.round(s.angle) };
    });
    const file = path.join(OUT, `facing-visual-${label}.png`);
    await page.screenshot({ path: file });
    console.log(`${label}: ${JSON.stringify(st)} -> ${file}`);
    await page.close();
  }
} finally {
  await browser.close();
  proc.kill('SIGTERM');
}
