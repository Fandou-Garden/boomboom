/**
 * 角色朝向冒烟：同一房间内验证「面向对手」这一唯一权威方向。
 *
 * 覆盖：开局、左右移动后松手、敌人换到左侧、开火瞬间的 facing 与炮弹 vx。
 * 只做冒烟，不做性能录制。输出 dist/screenshots/facing-*.png 便于人工核对。
 */
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = process.env.FACING_OUT || path.join(ROOT, 'dist', 'screenshots');
const LABEL = process.argv[2] || 'current';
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomboom-facing-'));
const { proc, base } = await startServer(port, dataDir);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const results = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 60000 });
  await sleep(1200);

  const state = () => page.evaluate(() => {
    const s = window.__GUNNY_TEST__.snapshot();
    return {
      phase: s.phase,
      actors: s.actors.map((a) => ({ id: a.id, x: Math.round(a.x), facing: a.facing, walkDirection: a.walkDirection })),
      shots: s.shots.map((sh) => ({ vx: Math.round(sh.vx), x: Math.round(sh.x) })),
      poses: s.poses.map((p) => p && { frame: p.frame, weaponVisible: p.weaponVisible, style: p.holdStyle ?? p.weapon?.style }),
    };
  });
  const shot = async (name) => {
    const file = path.join(OUT, `facing-${LABEL}-${name}.png`);
    await page.screenshot({ path: file });
    return file;
  };
  const record = async (name) => {
    const s = await state();
    const file = await shot(name);
    results.push({ name, ...s, file: path.basename(file) });
    console.log(`${name}: ${JSON.stringify(s)}`);
  };
  const holdKey = async (key, ms) => {
    await page.keyboard.down(key);
    await sleep(ms);
    await page.keyboard.up(key);
    await sleep(350);
  };

  await record('01-initial');
  await holdKey('ArrowLeft', 550);
  await record('02-after-left');
  await holdKey('ArrowRight', 550);
  await record('03-after-right');

  // 把敌人换到玩家左侧：面向对手应当变成 -1，且开炮弹道 vx 为负。
  const px = (await state()).actors[0].x;
  await page.evaluate((x) => window.__GUNNY_TEST__.setPosition(1, Math.max(90, x - 260)), px);
  await sleep(700);
  await record('04-enemy-left');

  // 蓄力并开火，捕捉炮弹初速方向。
  await page.keyboard.down('Space');
  await sleep(420);
  const charging = await state();
  await page.keyboard.up('Space');
  await sleep(120);
  const fired = await state();
  results.push({ name: '05-fire', charging, fired });
  console.log(`05-fire: ${JSON.stringify({ charging, fired })}`);
  await shot('05-fire');

  results.push({ name: 'errors', errors });
  fs.writeFileSync(path.join(OUT, `facing-${LABEL}-summary.json`), JSON.stringify(results, null, 2));

  // 回归断言：facing 恒等于「面向对手」，且与弹道 vx 同号。
  const face = (row, id) => row.actors.find((a) => a.id === id).facing;
  assert.equal(face(results[0], 'player'), 1, '开局：敌人在右，玩家应朝右');
  assert.equal(face(results[0], 'enemy'), -1, '开局：敌人在右，敌人应朝左');
  assert.equal(face(results[1], 'player'), 1, '向左走后松手：仍须面向右侧敌人');
  assert.equal(face(results[2], 'player'), 1, '向右走后松手：仍须面向右侧敌人');
  assert.equal(face(results[3], 'player'), -1, '敌人换到左侧：玩家应立刻朝左');
  assert.equal(face(results[3], 'enemy'), 1, '敌人换到左侧：敌人应立刻朝右');
  assert.equal(face(charging, 'player'), -1, '蓄力准备：朝向须与出手方向一致');
  assert.equal(face(fired, 'player'), -1, '开火：朝向不得突然翻转');
  assert.ok(fired.shots.length > 0 && fired.shots[0].vx < 0, '朝左开火时炮弹 vx 必须为负');
  assert.deepEqual(errors, [], '页面不应有 JS 错误或 404');
  console.log(`errors: ${JSON.stringify(errors)}`);
  console.log('facing assertions: PASS');
} finally {
  await browser.close();
  proc.kill('SIGTERM');
}
