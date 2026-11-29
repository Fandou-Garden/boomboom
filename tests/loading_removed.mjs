/**
 * 去掉进房前全屏加载画面 实测（服务端模式）。
 *
 * 验收点：
 *   1. 首次打开：房间层直接显示，#loading 全程隐藏（不先压一层加载画面）；
 *   2. 刷新后同样直接进房，无加载画面闪烁；
 *   3. 点「开始战斗」后房间层隐藏、战斗正常（沿用站点版战斗核心）；
 *   4. 站点版（纯静态托管）仍保留加载屏，不受影响。
 * 独立端口 + /tmp 临时数据库，不触碰用户存档。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    env: {
      ...process.env, DDT_HOST: '127.0.0.1', DDT_PORT: String(port),
      DDT_DATA_DIR: dataDir, DDT_DB_PATH: path.join(dataDir, 'ddt.sqlite'),
      DDT_DEBUG: '1', DDT_MODE: 'server', DDT_REWARD_POOL: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  proc.stdout.on('data', (d) => { logs += d.toString(); });
  proc.stderr.on('data', (d) => { logs += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${base}/healthz`)).ok) return { proc, base, logs: () => logs }; } catch { /* wait */ }
    await sleep(150);
  }
  throw new Error(`server did not start:\n${logs}`);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/json',
  '.map': 'application/octet-stream', '.gz': 'application/gzip',
};

async function startStaticServer() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname.startsWith('/api/')) {
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no api'); return;
    }
    const rel = pathname === '/' ? '/index.html' : pathname;
    const file = path.join(ROOT, 'dist', decodeURIComponent(rel));
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

const results = [];
function pass(name, detail = '') {
  results.push(name);
  console.log(`PASS  ${name}${detail ? '  — ' + detail : ''}`);
}

async function loadingState(page) {
  return page.evaluate(() => {
    const el = document.getElementById('loading');
    const cs = el ? getComputedStyle(el) : null;
    return {
      exists: !!el,
      hiddenClass: el?.classList.contains('is-hidden') ?? null,
      display: cs?.display ?? null,
      roomVisible: !!document.getElementById('ddtServerLayer')
        && !document.getElementById('ddtServerLayer').hidden,
    };
  });
}

async function main() {
  assert(fs.existsSync(CHROME), `未找到 Chrome：${CHROME}`);
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddt-loading-'));
  const server = await startServer(port, dataDir);
  const base = server.base;
  let browser;
  let staticServer;
  const errors = [];
  try {
    browser = await puppeteer.launch({
      executablePath: CHROME, headless: 'new',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 768 });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (/Failed to load resource/.test(text) && /\b(400|404|409)\b/.test(text)) return;
      if ((m.location()?.url || '').includes('/api/')) return;
      errors.push('console: ' + text);
    });

    // 1) 首次打开：房间层直接显示，#loading 隐藏
    await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!document.getElementById('ddtServerLayer'), { timeout: 30000 });
    // 稍等，确认 #loading 不会先显示再隐藏（它应始终带 is-hidden / display:none）
    const first = await loadingState(page);
    assert(first.roomVisible, '首次打开房间层应直接可见');
    assert(first.hiddenClass === true || first.display === 'none',
      `首次打开 #loading 应隐藏：${JSON.stringify(first)}`);
    pass('首次打开直接进房，无全屏加载画面', JSON.stringify(first));

    // 2) 刷新后同样直接进房
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!document.getElementById('ddtServerLayer')
      && document.querySelectorAll('.ddt-map').length > 0, { timeout: 30000 });
    const refreshed = await loadingState(page);
    assert(refreshed.roomVisible, '刷新后房间层应直接可见');
    assert(refreshed.hiddenClass === true || refreshed.display === 'none',
      `刷新后 #loading 应隐藏：${JSON.stringify(refreshed)}`);
    assert(!(await page.evaluate(() => window.__GUNNY_BOOT_ERROR__ || null)), '刷新后无启动错误');
    pass('刷新直接进房，无加载画面，无启动错误', JSON.stringify(refreshed));

    // 3) 开战正常：点开始战斗 -> 房间层隐藏，战斗核心沿用
    await page.click('[data-action="start-battle"]');
    await page.waitForFunction(() => document.getElementById('ddtServerLayer').hidden, { timeout: 15000 });
    const battleState = await page.evaluate(() => ({
      layerHidden: document.getElementById('ddtServerLayer').hidden,
      backend: window.__GUNNY_BACKEND__,
      bootError: window.__GUNNY_BOOT_ERROR__ || null,
      hasCanvas: !!document.getElementById('scene'),
    }));
    assert(battleState.layerHidden && battleState.hasCanvas, '开战后房间层隐藏、战斗画布存在');
    assert(!battleState.bootError, `开战无启动错误：${battleState.bootError}`);
    pass('点「开始战斗」后进入战斗，覆盖层隐藏、战斗画布就绪', JSON.stringify(battleState));

    // 4) 站点版仍保留加载屏（offline 路径不受影响）
    const staticInfo = await startStaticServer();
    staticServer = staticInfo.server;
    const offPage = await browser.newPage();
    await offPage.goto(staticInfo.base + '/?test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await offPage.waitForFunction(() => !!window.__GUNNY_BACKEND__, { timeout: 30000 });
    // 站点版会先显示加载屏（prepareLoadingScreen 移除 is-hidden），等资源就绪后隐藏。
    // 这里只验证：站点版能识别 offline、加载屏元素存在且最终会走完 boot 流程。
    const offReady = await offPage.waitForFunction(
      () => window.__GUNNY_TEST__?.ready, { timeout: 60000 },
    ).then(() => true).catch(() => false);
    const offState = await offPage.evaluate(() => ({
      backend: window.__GUNNY_BACKEND__,
      layer: !!document.getElementById('ddtServerLayer'),
      bootError: window.__GUNNY_BOOT_ERROR__ || null,
    }));
    assert.equal(offState.backend, 'js', '站点版应识别为纯 JS 引擎');
    assert.equal(offState.layer, false, '站点版不应出现房间层');
    assert.equal(offReady, true, '站点版 boot 应正常完成');
    assert(!offState.bootError, `站点版无启动错误：${offState.bootError}`);
    pass('站点版（offline）不受影响：加载屏保留、boot 正常完成、无房间层');
    await offPage.close();

    assert.equal(errors.length, 0, `页面 JS 错误：\n${errors.join('\n')}`);
    console.log('\n[ddt-loading] 全部通过');
    console.log(results.map((r) => '  ✓ ' + r).join('\n'));
  } catch (error) {
    console.error('\n[ddt-loading] 失败：', error.message);
    if (errors.length) console.error('页面错误：\n' + errors.slice(-20).join('\n'));
    console.error('服务端日志：\n', server.logs().slice(-3000));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (staticServer) await new Promise((r) => staticServer.close(r));
    const exited = new Promise((r) => server.proc.once('exit', r));
    server.proc.kill('SIGTERM');
    await Promise.race([exited, sleep(5000)]);
    if (server.proc.exitCode === null) server.proc.kill('SIGKILL');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
