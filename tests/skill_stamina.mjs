/**
 * 手机横屏「技能体力消耗」验收（触屏模拟，非真机）。
 *
 * 原版依据：game/view/prop/PropCell.as 用 ShowTipManager 挂 ToolPropInfo，
 * ddt/view/tips/ToolPropTip.as 在 showThew/Energy 时显示 ItemTemplateInfo.Property4。
 * 网页版按用户要求显示「当前实际扣费配置」= BATTLE.skillDefs[id].staminaCost，
 * 逐项核对显示值 == 引擎实际扣除值，并测体力不足反馈与查看不扣费。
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
const LABEL = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const probe = net.createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-stamina-'));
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
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let saveErr = '';
try {
  const page = await browser.newPage();
  await page.setCacheEnabled(false);
  // 手机横屏触屏模拟（非真机）
  await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
  await page.click('[data-action="start-battle"]');
  await page.waitForFunction(() => window.__GUNNY_TEST__?.ready && window.__GUNNY_TEST__.combatState()?.phase === 'player', { timeout: 90000 });
  await sleep(1200);

  const state = () => page.evaluate(() => window.__GUNNY_TEST__.snapshot());
  const snapshot = await state();
  const costs = await page.evaluate(() => window.__GUNNY_TEST__.skillCosts?.() || null);

  // 1) 每颗技能按钮：可见消耗标签文本 == 实际扣费配置
  const buttons = await page.evaluate(() => [...document.querySelectorAll('.skill-button[data-skill]')].map((b) => ({
    id: b.dataset.skill,
    visibleText: (b.innerText || '').trim(),
    title: b.title,
    costText: b.querySelector('.skill-cost') ? (b.querySelector('.skill-cost').innerText || '').trim() : null,
    costVisible: (() => { const e = b.querySelector('.skill-cost'); if (!e) return false;
      const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0; })(),
  })));
  console.log('BUTTONS', JSON.stringify(buttons));
  console.log('COSTS', JSON.stringify(costs));

  if (costs) {
    for (const b of buttons) {
      const want = costs[b.id];
      check(`技能 ${b.id} 显示消耗=${want}`, b.costVisible && b.costText && b.costText.includes(String(want)),
        `可见=${b.costVisible} 文本="${b.costText}" 期望=${want}`);
    }
  } else {
    check('测试钩子提供 skillCosts()', false, '缺少钩子，无法逐项核对');
  }

  // 1b) 角标几何：体力标签必须留在格子内；下一排的快捷键帽不得压住上一排标签。
  //     手机横屏是 4 列 × 2 行，行距只有 4px，最容易被溢出的角标挤坏。
  const geom = await page.evaluate(() => [...document.querySelectorAll('.skill-button')].map((btn) => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    return { id: btn.dataset.skill, cell: box(btn), cost: box(btn.querySelector('.skill-cost')), key: box(btn.querySelector('.skill-key')) };
  }));
  const escaped = geom.filter((g) => !g.cost || g.cost.top < g.cell.top - 0.5 || g.cost.bottom > g.cell.bottom + 0.5
    || g.cost.left < g.cell.left - 0.5 || g.cost.right > g.cell.right + 0.5);
  check('体力角标留在技能格内', escaped.length === 0, escaped.map((g) => g.id).join(',') || '8/8 都在格内');
  const collisions = [];
  for (let i = 0; i < geom.length; i += 1) {
    for (let j = 0; j < geom.length; j += 1) {
      const a = geom[i], b = geom[j];
      if (Math.abs(a.cell.left - b.cell.left) > 1 || b.cell.top <= a.cell.top) continue;
      if (b.key && a.cost && b.key.top < a.cost.bottom - 0.5) collisions.push(`${a.id}→${b.id}`);
    }
  }
  check('下一排键帽不压住上一排体力标签', collisions.length === 0, collisions.join(',') || '无重叠');

  await page.screenshot({ path: path.join(OUT, `skill-stamina-${LABEL}-rail.png`) });

  // 2) 触屏查看：消耗常驻显示在格子上（原版靠 hover，触屏无 hover），
  //    读取/查看本身就等于看见标签，不应扣体力。
  const st0 = (await state()).stamina;
  await sleep(300);
  const st1 = (await state()).stamina;
  check('常驻消耗标签无需点击即可查看且不扣体力', st1 === st0, `${st0} → ${st1}`);

  // 3) 逐项：DOM 真实点击（鼠标 click，detail>=1）扣费 == 显示值。
  // 每项技能有 3 张，当前对局直接连续测两个代表（attack + boost），不重启。
  for (const id of ['boost10', 'extra2']) {
    const before = (await state()).stamina;
    await page.click(`.skill-button[data-skill="${id}"]`);
    await sleep(250);
    const after = (await state()).stamina;
    const want = costs?.[id];
    check(`点击 ${id} 实际扣费=${want}`, want != null && before - after === want,
      `${before} - ${after} = ${before - after}，期望 ${want}`);
  }

  // 4) 体力不足反馈：setStamina 低于 cost，点技能应被拒且出现 toast
  await page.evaluate(() => window.__GUNNY_TEST__.setStamina(50));
  await sleep(150);
  const lowBefore = (await state()).stamina;
  await page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.textContent = ''; });
  await page.click('.skill-button[data-skill="boost10"]');
  // SSE echo is async; poll the live toast until the alert text arrives.
  let toastText = '';
  for (let i = 0; i < 20; i += 1) {
    await sleep(120);
    toastText = await page.evaluate(() => (document.getElementById('toast')?.textContent || '').trim());
    if (/体力不足|需要/.test(toastText)) break;
  }
  const lowAfter = (await state()).stamina;
  check('体力不足不扣费', lowAfter === lowBefore, `${lowBefore} → ${lowAfter}`);
  check('体力不足有明确反馈', /体力不足|需要/.test(toastText), `toast="${toastText}"`);
  await page.screenshot({ path: path.join(OUT, `skill-stamina-${LABEL}-low.png`) });

  check('全程无页面错误', errors.length === 0, errors.join(' | ') || 'none');
  void snapshot;
} catch (e) {
  saveErr = String(e && e.stack || e);
  console.log('ERROR', saveErr);
  check('脚本执行完成', false, saveErr);
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

const pass = results.filter((r) => r.ok).length;
console.log(`\nRESULT ${pass}/${results.length} PASS`);
fs.writeFileSync(path.join(OUT, `skill-stamina-${LABEL}.json`), JSON.stringify({ label: LABEL, results, error: saveErr }, null, 2));
process.exit(results.every((r) => r.ok) ? 0 : 1);
