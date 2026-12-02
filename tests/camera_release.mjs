/**
 * 出手镜头验收：从蓄力到挥臂脱手，射手与手中武器必须留在画面里；
 * 动作播完（原版 ShootBombAction.execute 的 actionPlaying() == false）
 * 之后镜头才切到 shot 模式平滑跟弹。
 *
 * 只改镜头模式决策，不改发射/物理/伤害时序。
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
const LABEL = process.argv[2] || 'release';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const probe = net.createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'camera-release-'));
const server = spawn(TSX, ['server-node/src/index.ts'], {
  cwd: ROOT,
  env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
    DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
  stdio: 'ignore',
});
for (let i = 0; i < 160; i += 1) {
  try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) break; } catch { /* wait */ }
  await sleep(150);
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let fatal = '';
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return !el || el.classList.contains('is-hidden');
  }, { timeout: 40000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  // 固定装备第一形态黑白家电，避免上一局残留武器影响镜头目标。
  const eq = await page.evaluate(async () => {
    const r = await fetch('/api/server/room/weapon', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ weaponInstanceId: 'wi_local-player_stelevision-1' }),
    });
    return r.status;
  });
  check('装备第一形态黑白家电', eq === 200, `status=${eq}`);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return !el || el.classList.contains('is-hidden');
  }, { timeout: 40000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready
    && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 90000 });
  await sleep(900);

  const sample = () => page.evaluate(() => {
    const s = window.__GUNNY_TEST__.snapshot();
    const a = s.actors?.[0];
    const c = s.camera || {};
    const shot = (s.shots || [])[0] || null;
    return {
      phase: s.phase,
      mode: s.effectiveCameraMode,
      fire: +(a?.fireTimer || 0).toFixed(3),
      frame: s.poses?.[0]?.frame,
      shots: (s.shots || []).length,
      cx: +(c.cameraX || 0).toFixed(1),
      cy: +(c.cameraY || 0).toFixed(1),
      zoom: +(c.zoom || 0).toFixed(3),
      // 射手投影到屏幕的位置，用 camera.js 的 projectPoint 同一公式。
      actorScreenX: Math.round((c.left || 0) + (a?.x || 0) * (c.zoom || 1)),
      actorScreenY: Math.round((c.top || 0) + (a?.y || 0) * (c.zoom || 1)),
      shotX: shot ? Math.round(shot.x) : null,
      viewW: 1366,
    };
  });

  const charged = await sample();
  check('蓄力阶段镜头锁定射手', charged.mode === 'player', `mode=${charged.mode}`);
  await page.screenshot({ path: path.join(OUT, `camera-${LABEL}-01-charging.png`) });

  await page.evaluate(() => document.querySelector('#fire')
    .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, isPrimary: true })));
  await sleep(850);
  const charged2 = await sample();
  check('长按蓄力后仍锁定射手', charged2.mode === 'player' && charged2.fire === 0,
    `mode=${charged2.mode} fire=${charged2.fire}`);
  await page.evaluate(() => document.querySelector('#fire')
    .dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, isPrimary: true })));

  // 高频采样覆盖整段出手动画（含 200ms 挥臂），再往后看镜头是否接管弹道。
  const rows = [];
  for (let i = 0; i < 30; i += 1) {
    const r = await sample();
    rows.push(r);
    if (r.fire > 0 && r.fire < 0.16 && !rows.shotAtMid) {
      rows.shotAtMid = true;
      await page.screenshot({ path: path.join(OUT, `camera-${LABEL}-02-throw.png`) });
    }
    await sleep(20);
  }

  const during = rows.filter((r) => r.fire > 0 && !r.shots);
  check('松手后确实采到出手动画帧', during.length >= 3, `采到 ${during.length} 帧`);
  check('出手动画期间镜头保持 player 模式', during.length > 0 && during.every((r) => r.mode === 'player'),
    `模式=${[...new Set(during.map((r) => r.mode))].join(',')}`);
  check('出手动画期间射手始终在画面内',
    during.every((r) => r.actorScreenX > 20 && r.actorScreenX < r.viewW - 20 && r.actorScreenY > 0 && r.actorScreenY < 768),
    `x=${during.map((r) => r.actorScreenX).join(',')} y=${during.map((r) => r.actorScreenY).join(',')}`);
  const drift = during.length ? Math.max(...during.map((r) => Math.abs(r.cx - charged.cx))) : Infinity;
  check('出手动画期间镜头不朝弹道突跳', drift < 140, `最大偏移=${drift}`);

  const after = rows.filter((r) => r.fire === 0 && r.shots > 0);
  check('炮弹脱手后镜头切到 shot 跟弹', after.length > 0 && after.some((r) => r.mode === 'shot'),
    `模式=${[...new Set(after.map((r) => r.mode))].join(',')}`);
  const follow = after.filter((r) => r.mode === 'shot');
  check('跟弹阶段镜头朝弹道平移', follow.length >= 2 && Math.abs(follow.at(-1).cx - follow[0].cx) > 25,
    `cx ${follow[0]?.cx} → ${follow.at(-1)?.cx}`);
  await page.screenshot({ path: path.join(OUT, `camera-${LABEL}-03-flight.png`) });
  check('全程无页面错误', errors.length === 0, errors.join(' | ') || 'none');

  console.log('TIMELINE', JSON.stringify(rows.map((r) => `${r.fire}/${r.mode}/${r.cx}/${r.actorScreenX}`)));
} catch (e) {
  fatal = String(e && e.stack || e);
  console.log('ERROR', fatal);
  check('脚本执行完成', false, fatal);
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

const pass = results.filter((r) => r.ok).length;
console.log(`\nRESULT ${pass}/${results.length} PASS`);
fs.writeFileSync(path.join(OUT, `camera-${LABEL}.json`), JSON.stringify({ label: LABEL, results, fatal }, null, 2));
process.exit(results.every((r) => r.ok) ? 0 : 1);
