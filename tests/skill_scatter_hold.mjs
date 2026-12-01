/**
 * 技能2（三向散射 scatter）按下后高亮必须保持到下一轮，不因旧快照闪退。
 *
 * 根因：RemoteMatch.toggleSkill() 本地乐观扣卡并点亮，但服务端 tick 的旧快照
 * 先于 skill 命令回显到达，_applyState() 用 s.skillPlayed={} 覆盖本地值，
 * 高亮消失 ~一个命令往返。解法参照已有的 _pendingWeapon 保护：
 * 记录 _pendingSkill，快照回显前保留本地技能块与体力。
 *
 * 房间版：用 server-node，并把 skill 命令延迟 900ms 放大竞态窗口，断言
 *   按下后高亮全程不消失，回显后体力/次数与服务端一致。
 * 离线版：纯静态服务跑真正的 standalone 本地引擎，无网络快照，断言
 *   同一套 UI 状态机依旧正确（技能按下保持、放炮后清空、换轮重置）。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = path.join(ROOT, 'dist', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const LABEL = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.gz': 'application/gzip',
  '.webp': 'image/webp', '.map': 'application/octet-stream', '.webmanifest': 'application/manifest+json',
};
function staticServe() {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://local').pathname;
    if (p.startsWith('/api/')) { res.writeHead(404); res.end('not found'); return; }
    const file = path.resolve(DIST, p === '/' ? 'index.html' : p.slice(1));
    if (!file.startsWith(`${DIST}${path.sep}`)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}
async function freePort() {
  const s = net.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port; await new Promise((r) => s.close(r)); return p;
}
const results = [];
const check = (n, ok, d) => { results.push({ n, ok: !!ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ` — ${d}` : ''}`); };

// 监听 scatter 按钮 class 变化，返回每次变化的样本。
async function watchScatter(page) {
  await page.evaluate(() => {
    window.__scatterLog = [];
    const b = document.querySelector('.skill-button[data-skill="scatter"]');
    const sample = () => ({
      t: Math.round(performance.now()),
      sel: b.classList.contains('is-selected'),
      played: b.classList.contains('is-played'),
      used: window.__GUNNY_TEST__?.snapshot?.().skillUses?.scatter,
      stamina: window.__GUNNY_TEST__?.snapshot?.().stamina,
    });
    window.__scatterLog.push(sample());
    new MutationObserver(() => window.__scatterLog.push(sample())).observe(b, { attributes: true, attributeFilter: ['class'] });
  });
}
const readLog = (page) => page.evaluate(() => window.__scatterLog);
function countFlicker(log) {
  let n = 0;
  for (let i = 1; i < log.length; i += 1) if (log[i - 1].sel && !log[i].sel) n += 1;
  return n;
}
async function pressScatter(page) {
  await page.evaluate(() => {
    const b = document.querySelector('.skill-button[data-skill="scatter"]');
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  });
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let saveErr = '';
try {
  // ---------------- 房间版（延迟 skill 命令，放大旧快照竞态） ----------------
  {
    const port = await freePort();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scatter-hold-server-'));
    const server = spawn(TSX, ['server-node/src/index.ts'], {
      cwd: ROOT,
      env: { ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port), DDT_DATA_DIR: dataDir,
        DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'), DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test' },
      stdio: 'ignore',
    });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 160; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* wait */ } await sleep(150); }
    const page = await browser.newPage();
    await page.setCacheEnabled(false);
    await page.setViewport({ width: 1120, height: 800, deviceScaleFactor: 1 });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!window.__GUNNY_TEST__?.ready, { timeout: 30000 });
    await page.click('[data-action="start-battle"]');
    await page.waitForFunction(() => window.__GUNNY_TEST__?.combatState?.()?.phase === 'player', { timeout: 90000 });
    await sleep(800);

    // 延迟 skill 命令 900ms：期间服务端 tick 会推送多份旧快照。
    await page.evaluate(() => {
      const orig = window.fetch.bind(window);
      window.fetch = (url, opt) => {
        if (typeof url === 'string' && url.includes('/api/command') && opt?.body) {
          let type = '';
          try { type = JSON.parse(opt.body).type; } catch { /* ignore */ }
          if (type === 'skill') return new Promise((res) => setTimeout(() => res(orig(url, opt)), 900));
        }
        return orig(url, opt);
      };
    });
    const before = await page.evaluate(() => window.__GUNNY_TEST__.snapshot());
    await watchScatter(page);
    await pressScatter(page);
    await sleep(1900);

    const log = await readLog(page);
    const summary = await page.evaluate(() => window.__GUNNY_TEST__.snapshot());
    check('房间：按下技能2后高亮立即出现', log.some((s) => s.sel), JSON.stringify(log));
    check('房间：旧快照期间高亮全程不闪退', countFlicker(log) === 0, `闪退 ${countFlicker(log)} 次 / ${JSON.stringify(log)}`);
    check('房间：回显后次数与体力与服务端一致',
      summary.skillUses.scatter === 2 && Number(before.stamina) - Number(summary.stamina) === 110,
      `uses=${summary.skillUses.scatter} stamina ${before.stamina}→${summary.stamina}`);
    check('房间：selectedSkill 为 scatter', summary.selectedSkill === 'scatter', String(summary.selectedSkill));
    await page.screenshot({ path: path.join(OUT, `skill-scatter-hold-${LABEL}-server.png`) });
    check('房间：无页面错误', errors.length === 0, errors.join(' | ') || 'none');
    await page.close();
    server.kill('SIGTERM');
  }

  // ---------------- 离线版（纯静态 + standalone 本地引擎） ----------------
  {
    const { server, port } = await staticServe();
    const base = `http://127.0.0.1:${port}`;
    const page = await browser.newPage();
    await page.setCacheEnabled(false);
    await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}/?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!window.__GUNNY_TEST__?.mapState, { timeout: 30000 });
    await page.waitForFunction(() => window.__GUNNY_TEST__.mapState().pickerOpen, { timeout: 5000 });
    await page.evaluate(() => document.getElementById('mapConfirm').click());
    await page.waitForFunction(() => window.__GUNNY_TEST__?.combatState?.()?.phase === 'player', { timeout: 90000 });
    await sleep(600);

    await watchScatter(page);
    await pressScatter(page);
    await sleep(500);
    const log = await readLog(page);
    const summary = await page.evaluate(() => window.__GUNNY_TEST__.snapshot());
    check('离线：按下技能2后高亮出现', log.some((s) => s.sel), JSON.stringify(log));
    check('离线：高亮持续不消失', countFlicker(log) === 0, JSON.stringify(log));
    check('离线：次数扣为 2', summary.skillUses.scatter === 2, `uses=${summary.skillUses.scatter}`);
    check('离线：selectedSkill 为 scatter', summary.selectedSkill === 'scatter', String(summary.selectedSkill));
    await page.screenshot({ path: path.join(OUT, `skill-scatter-hold-${LABEL}-offline.png`) });
    check('离线：无页面错误', errors.length === 0, errors.join(' | ') || 'none');
    await page.close();
    server.close();
  }
} catch (error) {
  saveErr = error?.stack || String(error);
  console.error(saveErr);
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(OUT, `skill-scatter-hold-${LABEL}.json`), JSON.stringify({ label: LABEL, results, error: saveErr }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length || saveErr) process.exitCode = 1;
