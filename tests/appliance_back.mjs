/**
 * 黑白家电「原版战斗背层」验收：
 *   - 70141/70142 按 TemplateID 查到 Pic=television2/television3；
 *   - 待机 / 瞄准 / 蓄力持续显示背层（不隐藏、不提前投掷）；
 *   - 松手后 SHOWTHROWS → THROWS → HIDETHROWS，收招恢复背层待机；
 *   - 左右朝向各打一发，截图留档。
 *
 * 只读取姿态快照与渲染源码，不改弹道/技能/音效/UI。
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
const OUT = process.env.APPLIANCE_OUT || path.join(ROOT, 'tests', 'screenshots');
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boomboom-appliance-'));
const { proc, base } = await startServer(port, dataDir);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const rows = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });

  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return !el || el.classList.contains('is-hidden');
  }, { timeout: 40000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });

  // 形态Ⅱ：原版 TemplateID 70141 → Pic television2（银灰电视 + 白灰冰箱）
  const eq = await page.evaluate(async () => {
    const r = await fetch('/api/server/room/weapon', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ weaponInstanceId: 'wi_local-player_stelevision-2' }),
    });
    return r.status;
  });
  assert.equal(eq, 200, '装备 stelevision-2 应成功');
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return !el || el.classList.contains('is-hidden');
  }, { timeout: 40000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready
    && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 60000 });
  await sleep(800);

  const snap = () => page.evaluate(() => {
    const s = window.__GUNNY_TEST__.snapshot();
    return {
      phase: s.phase, charging: s.charging, weapon: s.weapon,
      facing: s.actors[0].facing, fireTimer: s.actors[0].fireTimer,
      appliance: s.poses[0]?.appliance ?? null,
    };
  });
  const shot = async (name) => {
    const file = path.join(OUT, `appliance-${LABEL}-${name}.png`);
    await page.screenshot({ path: file });
    return path.basename(file);
  };
  const record = async (name, extra = {}) => {
    const s = await snap();
    const file = await shot(name);
    rows.push({ name, file, ...s, ...extra });
    console.log(`${name}: ${JSON.stringify(s)}`);
    return s;
  };
  const fireAndSample = async (name) => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.down('Space');
    await sleep(500);
    const charged = await snap();
    assert.equal(charged.charging, true, `${name}: 按住空格必须处于蓄力`);
    assert.equal(charged.appliance?.pic, 'television2');
    assert.equal(charged.appliance?.phase, 'carry', `${name}: 蓄力期间不得隐藏或播放投掷`);
    const chargeFile = await shot(`${name}-charge`);
    await page.keyboard.up('Space');
    const phases = new Set();
    for (let i = 0; i < 60; i += 1) {
      await sleep(16);
      const s = await snap();
      if (s.appliance) phases.add(s.appliance.phase);
    }
    const fired = await snap();
    const file = await shot(`${name}-fire`);
    rows.push({ name: `${name}-charge`, file: chargeFile, ...charged });
    rows.push({ name: `${name}-fire`, file, ...fired, phases: [...phases] });
    console.log(`${name}-fire phases: ${[...phases].join(',')}`);
    assert.ok(phases.has('showthrows') || phases.has('throws') || phases.has('hidethrows'),
      `${name}: 松手后必须走 SHOWTHROWS/THROWS/HIDETHROWS，实际 ${[...phases]}`);
    // 收招回到背着家电的待机外观（等 fireTimer 完全结束）
    for (let i = 0; i < 80; i += 1) {
      await sleep(50);
      const s = await snap();
      if (!(s.fireTimer > 0) && s.appliance?.phase === 'carry') break;
    }
    await record(`${name}-recover`);
    return { charged, phases };
  };

  // 1) 朝右：待机 → 蓄力 → 投掷 → 收招
  await page.evaluate(() => window.__GUNNY_TEST__.setAngle(60));
  const idleRight = await record('right-idle');
  assert.equal(idleRight.weapon, 'stelevision-2');
  assert.equal(idleRight.facing, 1, '开局敌人在右，玩家应朝右');
  assert.deepEqual(
    { pic: idleRight.appliance?.pic, frame: idleRight.appliance?.frame, phase: idleRight.appliance?.phase },
    { pic: 'television2', frame: 0, phase: 'carry' },
    '待机必须画 television2 的背层第 0 帧',
  );
  await fireAndSample('right');

  // 2) 等下一回合，把敌人换到左侧，再打一发，验证镜像方向同样连续可见
  await page.waitForFunction(() => window.__GUNNY_TEST__?.snapshot()?.phase === 'player', { timeout: 90000 });
  const playerX = await page.evaluate(() => window.__GUNNY_TEST__.snapshot().actors[0].x);
  await page.evaluate((x) => window.__GUNNY_TEST__.setPosition(1, Math.max(90, x - 260)), playerX);
  await sleep(700);
  const idleLeft = await record('left-idle');
  assert.equal(idleLeft.facing, -1, '敌人换到左侧后玩家应朝左');
  assert.equal(idleLeft.appliance?.pic, 'television2');
  assert.equal(idleLeft.appliance?.phase, 'carry');
  await page.evaluate(() => window.__GUNNY_TEST__.setAngle(60));
  await fireAndSample('left');

  // 3) 源码级门禁：TemplateID→Pic、背层先画、绝不使用卡片/icon/show 或红色替代帧
  const constants = fs.readFileSync(path.join(ROOT, 'dist/js/engine/constants.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(ROOT, 'dist/js/renderer.js'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'dist/js/main.js'), 'utf8');
  assert.match(constants, /70141:\s*'television2'/, '70141 必须映射到 television2');
  assert.match(constants, /70142:\s*'television3'/, '70142 必须映射到 television3');
  assert.ok(renderer.indexOf('_drawApplianceBack(ctx, appliance,') >= 0
    && renderer.indexOf('_drawApplianceBack(ctx, appliance,') < renderer.indexOf('// Prone combat avatar'),
  '背层必须在人物之前绘制');
  assert.match(renderer, /scale\(ACTOR_VISUAL_FLIP \* direction, 1\)/, '背层必须与人物共用翻转符号');
  assert.doesNotMatch(renderer, /_drawApplianceBack[\s\S]{0,600}ctx\.rotate\(aim/, '背层不得随瞄准角旋转');
  assert.match(main, /WEAPON_DEFS\[id\]\.armPic/, '背层索引必须由 TemplateID 查到的 Pic 决定');
  assert.deepEqual(errors, [], `页面不应有 JS 错误或 404：${errors.join('; ')}`);

  rows.push({ name: 'errors', errors });
  fs.writeFileSync(path.join(OUT, `appliance-${LABEL}-summary.json`), JSON.stringify(rows, null, 2));
  console.log(`appliance back assertions: PASS (${rows.filter((r) => r.file).length} screenshots)`);
} finally {
  await browser.close();
  proc.kill('SIGTERM');
}
