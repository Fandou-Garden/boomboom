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

// FACING_URL 不设则起一个干净本地服务端；设了就直接对已发布站点做同一套冒烟。
const ONLINE = process.env.FACING_URL || '';
let proc = null;
let base = ONLINE;
if (!ONLINE) {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomboom-facing-'));
  ({ proc, base } = await startServer(port, dataDir));
}
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const results = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  const errors = [];
  const warnings = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => {
    if (r.status() < 400) return;
    const msg = `${r.status()} ${r.url()}`;
    // 线上分享码/命令门禁会拦掉 PWA manifest 与测试脚本发出的 /api/command，
    // 属站点层限制，与游戏逻辑无关；完整交互验证用本地干净服务端做。
    if (ONLINE && r.status() === 403 &&
        (r.url().includes('manifest.webmanifest') || r.url().includes('/api/command'))) warnings.push(msg);
    else errors.push(msg);
  });
  const testUrl = ONLINE
    ? `${base}${base.includes('?') ? '&' : '?'}test=1`
    : `${base}/?test=1`;
  await page.goto(testUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  // 所有入口都先显示横屏加载页，等真实资源就绪自动淡出后才能点房间层。
  const loadingSeen = await page.evaluate(() => {
    const el = document.getElementById('loading');
    return !!el && !el.classList.contains('is-hidden');
  });
  console.log(`loading screen visible on entry: ${loadingSeen}`);
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return !el || el.classList.contains('is-hidden');
  }, { timeout: 40000 });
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
    // 进房按钮可能仍持有焦点，先移走，否则 Space/方向键会被按钮吃掉。
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.down(key);
    await sleep(ms);
    await page.keyboard.up(key);
    await sleep(350);
  };
  const holdKeyCapture = async (key, ms, name) => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.down(key);
    await sleep(ms);
    const s = await state();
    const file = await shot(name);
    results.push({ name, ...s, file: path.basename(file) });
    await page.keyboard.up(key);
    await sleep(350);
    return s;
  };

  await record('01-initial');
  await holdKey('ArrowLeft', 550);
  await record('02-after-left');
  await holdKey('ArrowRight', 550);
  await record('03-after-right');

  // 原版左右键同时承担转身与移动：按住期间头/身体必须跟随 walkDirection。
  const heldLeft = await holdKeyCapture('ArrowLeft', 550, '04-left-held');
  const heldRight = await holdKeyCapture('ArrowRight', 550, '05-right-held');

  // 把敌人换到玩家左侧：面向对手应当变成 -1，且开炮弹道 vx 为负。
  const px = (await state()).actors[0].x;
  await page.evaluate((x) => window.__GUNNY_TEST__.setPosition(1, Math.max(90, x - 260)), px);
  await sleep(700);
  // 生产环境通常关闭 debug 换位；此时换边/开火断言的前提不成立，跳过即可。
  await record('06-enemy-left');

  // 蓄力并开火，捕捉炮弹初速方向。
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.keyboard.down('Space');
  await sleep(650);
  const charging = await state();
  await page.keyboard.up('Space');
  await sleep(120);
  const fired = await state();
  results.push({ name: '05-fire', charging, fired });
  console.log(`05-fire: ${JSON.stringify({ charging, fired })}`);
  await shot('05-fire');

  results.push({ name: 'errors', errors, warnings });
  fs.writeFileSync(path.join(OUT, `facing-${LABEL}-summary.json`), JSON.stringify(results, null, 2));

  // 引擎的 facing 只是数值；人物到底朝着哪边还取决于渲染层的水平翻转符号。
  // 这里锁死符号与四处绘制（正常 / 持武 / 黑白家电背层 / 倒地），避免以后再被改回去。
  const renderer = fs.readFileSync(path.join(ROOT, 'dist', 'js', 'renderer.js'), 'utf8');
  assert.match(renderer, /const ACTOR_VISUAL_FLIP = -1;/, '人物图集默认朝左，视觉翻转必须是 -facing');
  assert.equal((renderer.match(/ctx\.scale\(ACTOR_VISUAL_FLIP \* direction/g) || []).length, 4,
    '人物、持武图、黑白家电背层、倒地动画四处必须共用同一个翻转符号');
  assert.match(renderer,
    /const direction = actor\.walkDirection \? Math\.sign\(actor\.walkDirection\) : facing;/,
    '爬行走位时头/身体必须跟随移动方向，站定后才恢复面向对手；弹道仍用 actor.facing');

  // 回归断言：facing 恒等于「面向对手」，且与弹道 vx 同号。
  const row = (name) => results.find((r) => r.name === name);
  const face = (r, id) => r.actors.find((a) => a.id === id).facing;
  const walk = (r, id) => r.actors.find((a) => a.id === id).walkDirection;
  assert.equal(face(row('01-initial'), 'player'), 1, '开局：敌人在右，玩家应朝右');
  assert.equal(face(row('01-initial'), 'enemy'), -1, '开局：敌人在右，敌人应朝左');
  assert.equal(face(row('02-after-left'), 'player'), 1, '向左走后松手：仍须面向右侧敌人');
  assert.equal(face(row('03-after-right'), 'player'), 1, '向右走后松手：仍须面向右侧敌人');
  // 按住方向键的那一帧：视觉方向跟随移动方向，但 facing（弹道）不变。
  assert.equal(walk(heldLeft, 'player'), -1, '按住左键时 walkDirection=-1，头应朝左');
  assert.equal(walk(heldRight, 'player'), 1, '按住右键时 walkDirection=1，头应朝右');
  assert.equal(face(heldLeft, 'player'), 1, '走位时 facing 仍面向对手，弹道不跟着移动方向跑');
  assert.equal(face(heldRight, 'player'), 1, '走位时 facing 仍面向对手，弹道不跟着移动方向跑');
  // 无论敌人在左还是在右，炮弹初速方向都必须与人物朝向同号。
  if (fired.shots.length > 0) {
    const dir = face(fired, 'player');
    assert.equal(Math.sign(fired.shots[0].vx), dir, '炮弹方向必须与人物朝向一致');
    assert.equal(face(charging, 'player'), dir, '蓄力准备与开火朝向不得突变');
  }
  const enemyLeft = row('06-enemy-left');
  const swapped = enemyLeft.actors[1].x < enemyLeft.actors[0].x;
  if (swapped) {
    assert.equal(face(enemyLeft, 'player'), -1, '敌人换到左侧：玩家应立刻朝左');
    assert.equal(face(enemyLeft, 'enemy'), 1, '敌人换到左侧：敌人应立刻朝右');
    assert.equal(face(charging, 'player'), -1, '蓄力准备：朝向须与出手方向一致');
    assert.equal(face(fired, 'player'), -1, '开火：朝向不得突然翻转');
    assert.ok(fired.shots.length > 0 && fired.shots[0].vx < 0, '朝左开火时炮弹 vx 必须为负');
  } else {
    console.log('debug 换位不可用（生产环境）：跳过换边/开火断言');
  }
  assert.deepEqual(errors, [], '页面不应有 JS 错误或 404');
  console.log(`errors: ${JSON.stringify(errors)}; warnings: ${JSON.stringify(warnings)}`);
  console.log(`facing assertions: PASS${swapped ? '' : ' (partial)'}`);
} finally {
  await browser.close();
  proc?.kill('SIGTERM');
}
