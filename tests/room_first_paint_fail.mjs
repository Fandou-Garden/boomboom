/**
 * 首屏关键图片 404 验收：拦截 assets/room/room-frame.png 返回 404，
 * 验证 boot() catch 弹出 #fatal 面板，文案含"检查部署路径与文件名大小写"，
 * 且 #fatalRetry 重试按钮存在。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.json': 'application/json', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm',
};

let failFrame = true;
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  if (failFrame && pathname.endsWith('assets/room/room-frame.png')) { res.writeHead(404); res.end('not found'); return; }
  const file = path.resolve(DIST, pathname === '/' ? 'index.html' : pathname.slice(1));
  if (!file.startsWith(`${DIST}${path.sep}`)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
try {
  const page = await browser.newPage();
  await page.setCacheEnabled(false);
  await page.setViewport({ width: 1120, height: 820 });
  await page.goto(`${base}/?test=1&map=1156`, { waitUntil: 'domcontentloaded', timeout: 90000 });

  await page.waitForFunction(() => !document.getElementById('fatal')?.hidden, { timeout: 60000 });
  const info = await page.evaluate(() => {
    const text = document.getElementById('fatalText')?.textContent || '';
    const retry = !!document.getElementById('fatalRetry');
    return { text, retry };
  });
  check('关键图片 404 弹出 fatal 面板', true);
  check('fatal 文案提示检查部署路径与文件名大小写', /检查部署路径与文件名大小写/.test(info.text), info.text.slice(0, 80));
  check('fatal 文案包含失败的文件名', /room-frame\.png/.test(info.text), info.text.slice(0, 120));
  check('重试按钮 #fatalRetry 存在', info.retry);
  check('素材失败时房间层仍未显示', await page.$eval('#ddtServerLayer', (el) => el.hidden));
  failFrame = false;
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
    page.click('#fatalRetry'),
  ]);
  await page.waitForSelector('#ddtServerLayer:not([hidden])', { visible: true });
  check('素材恢复后点击重试进入完整房间', await page.$eval('#fatal', (el) => el.hidden));

  await browser.close();
  server.close();
} catch (e) {
  console.error(e);
  try { await browser.close(); } catch {}
  try { server.close(); } catch {}
  process.exit(1);
}

const failed = results.filter((r) => !r.ok);
console.log(`\nRESULT ${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);
