/**
 * 落点镜头验收：
 *   A 同点连发（攻击+2，3 发同轨迹）——镜头留在落点看完爆炸与挖坑，
 *     不回射手、不在 volley 内来回跳；
 *   B 分散落点（三向散射）——新落点出现后镜头平滑转移并收敛过去。
 *
 * 原版依据：SimpleBomb.moveTo() 每帧重建 PhysicalObjFocusAnimation(_life=25)，
 * PhysicalObjFocusAnimation.canReplace() 不允许旧弹抢回新弹焦点。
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
const LABEL = process.argv[2] || 'impact';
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'camera-impact-'));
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

  const enterBattle = async () => {
    await page.goto(`http://127.0.0.1:${port}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => {
      const el = document.getElementById('loading');
      return !el || el.classList.contains('is-hidden');
    }, { timeout: 40000 });
    await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
    await page.click('[data-action="start-battle"]');
    await page.waitForFunction(() => window.__GUNNY_TEST__?.ready
      && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 90000 });
    await sleep(900);
  };

  const sample = () => page.evaluate(() => {
    const s = window.__GUNNY_TEST__.snapshot();
    const c = s.camera || {};
    const li = s.lastImpact;
    return {
      phase: s.phase, mode: s.effectiveCameraMode,
      fire: +(s.actors?.[0]?.fireTimer || 0).toFixed(2),
      cx: Math.round(c.cameraX || 0), cy: Math.round(c.cameraY || 0),
      ix: li ? Math.round(li.x) : null, iy: li ? Math.round(li.y) : null,
      shells: (s.shots || []).length,
    };
  });

  const fireVolley = async (skill, captureAt = []) => {
    await page.click(`.skill-button[data-skill="${skill}"]`);
    await sleep(300);
    const selected = await page.evaluate(() => window.__GUNNY_TEST__.snapshot().selectedSkill);
    check(`选中 ${skill} 技能`, selected === skill, `selected=${selected}`);
    await page.evaluate(() => document.querySelector('#fire')
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, isPrimary: true })));
    await sleep(800);
    await page.evaluate(() => document.querySelector('#fire')
      .dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, isPrimary: true })));
    const rows = [];
    for (let i = 0; i < 150; i += 1) {
      rows.push(await sample());
      if (captureAt.includes(i)) {
        await page.screenshot({ path: path.join(OUT, `camera-${LABEL}-${skill}-${i}.png`) });
      }
      await sleep(35);
    }
    return rows;
  };

  // ------------------------------------------------ A 同点连发
  await enterBattle();
  const volley = await fireVolley('extra2', [55, 75]);
  const firstIdx = volley.findIndex((r) => r.ix != null);
  const turnEnd = volley.findIndex((r, i) => i > firstIdx && r.phase === 'enemy_move');
  const mine = volley.slice(firstIdx, turnEnd < 0 ? undefined : turnEnd);
  const impactFrames = mine.filter((r) => r.phase === 'flight');
  const held = impactFrames.filter((r) => r.mode === 'impact').length;
  check('三连发产生落点', firstIdx >= 0, `首落点=${volley[firstIdx]?.ix},${volley[firstIdx]?.iy}`);
  check('后续弹飞行时镜头留在落点', impactFrames.length >= 20 && held / impactFrames.length >= 0.9,
    `impact ${held}/${impactFrames.length} 帧`);
  const maxDrift = Math.max(0, ...impactFrames.map((r) => Math.abs(r.cx - r.ix)));
  check('volley 内镜头不回射手', maxDrift < 300, `最远=${maxDrift}px`);
  const settled = impactFrames.slice(-10);
  check('镜头收敛到落点附近', settled.length > 0 && settled.every((r) => Math.abs(r.cx - r.ix) < 90),
    `末帧 cx=${settled.at(-1)?.cx} 落点 x=${settled.at(-1)?.ix}`);
  await page.screenshot({ path: path.join(OUT, `camera-${LABEL}-01-same-point.png`) });

  // ------------------------------------------------ B 分散落点
  await enterBattle();
  const scatter = await fireVolley('scatter', [55]);
  const sImpacts = scatter.filter((r) => r.ix != null);
  const distinct = [...new Set(sImpacts.map((r) => `${r.ix},${r.iy}`))];
  check('散射产生多个不同落点', distinct.length >= 2, `落点=${distinct.join(' | ')}`);
  const sResolve = scatter.filter((r) => r.phase === 'resolve' && r.ix != null);
  check('散射结算也保持落点镜头', sResolve.length > 0 && sResolve.every((r) => r.mode === 'impact'),
    `模式=${[...new Set(sResolve.map((r) => r.mode))].join(',')}`);
  const finalIx = sResolve.at(-1)?.ix;
  const tail = sResolve.filter((r) => r.ix === finalIx);
  const firstDist = Math.abs(tail[0]?.cx - finalIx);
  const lastDist = Math.abs(tail.at(-1)?.cx - finalIx);
  check('镜头平滑转移到新落点', tail.length >= 5 && lastDist < 100 && lastDist <= firstDist,
    `cx ${tail[0]?.cx}→${tail.at(-1)?.cx} 落点 x=${finalIx}`);
  await page.screenshot({ path: path.join(OUT, `camera-${LABEL}-02-scatter.png`) });

  check('全程无页面错误', errors.length === 0, errors.join(' | ') || 'none');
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
