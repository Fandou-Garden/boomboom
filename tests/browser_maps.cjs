/**
 * Staged map loading acceptance (static host, pure-JS engine).
 *
 * Verifies room-only selection, deferred terrain loading and a real shot on map 1049.
 *
 * Run: sh scripts/node.sh tests/browser_maps.cjs
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const ROOT = path.resolve(__dirname, '..', 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.map': 'application/octet-stream',
  '.gz': 'application/gzip', '.webp': 'image/webp',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    requests.push(pathname);
    if (pathname.startsWith('/api/')) { res.writeHead(404); res.end('not found'); return; }
    const file = path.resolve(ROOT, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!file.startsWith(`${ROOT}${path.sep}`) && file !== path.join(ROOT, 'index.html')) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, requests })));
}

async function main() {
  const { server, requests } = await serve();
  const port = server.address().port;
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const out = {};
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && !(m.location()?.url || '').includes('/api/server/config')) errors.push(m.text());
    });
    await page.goto(`http://127.0.0.1:${port}/?test=1&fresh=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__GUNNY_TEST__?.ready, { timeout: 60000 });

    await page.waitForSelector('.room-map-select', { visible: true });
    await page.click('.room-map-select');
    const heavy = requests.filter((u) => /map-\d+-(fore|back)|data\/\d+\.fore\.map/.test(u));
    assert.equal(heavy.length, 0, 'the room loads only previews');
    await page.click('.ddt-map[data-map="1049"]');
    await page.click('#roomMapPicker .cmp-ok');
    await page.click('[data-action="start-battle"]');
    await page.waitForFunction(() => window.__GUNNY_HOOKS__.battleState().active);
    const s = await page.evaluate(() => window.__GUNNY_TEST__.snapshot());
    out.mayaBoot = { map: s.mapId, world: s.world, backend: await page.evaluate(() => window.__GUNNY_BACKEND__) };
    assert.equal(s.mapId, '1049', 'engine must boot map 1049');
    assert.equal(await page.evaluate(() => window.__GUNNY_MAP_ID__), '1049');
    assert.equal(s.world.width, 1843);
    assert.equal(s.world.height, 1020);

    await page.keyboard.down('Space');
    await page.waitForFunction(() => window.__GUNNY_TEST__.snapshot().charging === true, { timeout: 3000 });
    await sleep(220);
    await page.keyboard.up('Space');
    await page.waitForFunction(() => window.__GUNNY_TEST__.snapshot().stats.playerShots >= 1, { timeout: 5000 });
    out.mayaShot = await page.evaluate(() => window.__GUNNY_TEST__.snapshot().stats.playerShots);

    out.errors = errors;
    assert.deepEqual(errors, [], 'no console/page errors');
    console.log(JSON.stringify(out, null, 2));
    console.log('STAGED MAP LOADING ACCEPTANCE PASS');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
