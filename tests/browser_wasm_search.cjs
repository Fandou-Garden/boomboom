const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');
const root = path.resolve(__dirname, '../dist');
let denyWasm = false, deniedRequests = 0;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://local');
  if (denyWasm && url.pathname.endsWith('.wasm')) { deniedRequests++; res.writeHead(404); res.end(); return; }
  if (url.pathname === '/test.html') { res.end('<!doctype html><title>Search parity</title>'); return; }
  const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (e, data) => {
    if (e) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', ({ '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg' })[path.extname(file)] || 'application/octet-stream');
    res.end(data);
  });
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${server.address().port}/test.html`);
    const result = await page.evaluate(async () => {
      const { loadTerrainFromBytes } = await import('./js/engine/terrain.js');
      const { solveShotForWeapon } = await import('./js/engine/ai.js');
      const { encodeTerrainRuns, loadWasmSearch, solveWasmShot } = await import('./js/search-wasm.js');
      const start = performance.now();
      const kernel = await loadWasmSearch();
      const initMs = performance.now() - start;
      const compare = (terrain, job, runs) => {
        const original = solveShotForWeapon(job.shooter, job.target, job.wind, terrain, job, job.maxSeconds, job.forceMax);
        const port = solveWasmShot(kernel, terrain, runs, job);
        if (JSON.stringify(original) !== JSON.stringify(port)) throw new Error(`search mismatch: ${JSON.stringify({original,port})}`);
      };
      let count = 0, bench;
      for (const id of ['1156', '1001', '1002', '1003', '1008', '1014', '1035', '1038', '1049', '1157', '1190', '1192']) {
        const terrain = loadTerrainFromBytes(new Uint8Array(await (await fetch(`./data/${id}.fore.map`)).arrayBuffer()));
        for (let state = 0; state < 2; state++) {
          if (state) terrain.carve(500, 700, '401', 'large');
          const runs = encodeTerrainRuns(terrain.mask);
          for (const direction of [1, -1]) {
            const sx = direction > 0 ? 240 : 1640, tx = direction > 0 ? 1640 : 240;
            const job = {
              shooter: { x: sx, y: terrain.findGroundY(sx, 200, 1019).y, slope: -7 },
              target: { x: tx, y: terrain.findGroundY(tx, 200, 1019).y, alive: true },
              wind: direction * 2.5, startAngle: 42, angleMin: 15, angleMax: 65, maxSeconds: 14, forceMax: 2000,
            };
            compare(terrain, job, runs); count++;
            if (id === '1156' && state === 0 && direction === 1) bench = { terrain, job, runs };
          }
        }
      }
      const { terrain, job } = bench;
      // Benchmark a fresh terrain snapshot after the parity loop's cratering.
      const runs = encodeTerrainRuns(terrain.mask);
      const js = [], wasm = [];
      const time = fn => { const t = performance.now(); fn(); return performance.now() - t; };
      for (let i = 0; i < 24; i++) {
        job.wind = (i % 7 - 3) * 0.5;
        const a = () => solveShotForWeapon(job.shooter, job.target, job.wind, terrain, job, job.maxSeconds, job.forceMax);
        const b = () => solveWasmShot(kernel, terrain, runs, job);
        let ta, tb;
        if (i % 2) { tb = time(b); ta = time(a); } else { ta = time(a); tb = time(b); }
        if (i >= 4) { js.push(ta); wasm.push(tb); }
      }
      const stats = a => { a.sort((a,b) => a-b); return { p50: a[Math.floor(a.length / 2)], p95: a[Math.floor(a.length * .95)], mean: a.reduce((a,b)=>a+b,0)/a.length }; };
      const coldRunsMs = time(() => encodeTerrainRuns(terrain.mask));
      const j = stats(js), w = stats(wasm);
      window.checkSearchWorker = async (mode, expectedBackend) => {
        const worker = new Worker(`./js/search-worker.js?wasm=${mode}`, { type: 'module' });
        const pending = new Map();
        let seq = 0;
        const send = (type, payload = {}) => new Promise((resolve, reject) => {
          const id = ++seq;
          const key = type === 'init' ? 'ready' : `${type}:${id}`;
          const timer = setTimeout(() => { pending.delete(key); reject(new Error(`worker timeout ${type}`)); }, 10000);
          pending.set(key, msg => { clearTimeout(timer); resolve(msg); });
          worker.postMessage({ type, id, ...payload });
        });
        worker.onmessage = ({ data }) => {
          const key = data.type === 'ready' ? 'ready' : `${data.type}:${data.id}`;
          const done = pending.get(key);
          if (done) { pending.delete(key); done(data); }
        };
        const map = await (await fetch('./data/1156.fore.map')).arrayBuffer();
        let local = loadTerrainFromBytes(new Uint8Array(map));
        const checkAI = async () => {
          const got = await send('ai', { job });
          const expected = solveShotForWeapon(job.shooter, job.target, job.wind, local, job, job.maxSeconds, job.forceMax);
          if (got.error || JSON.stringify(got.result) !== JSON.stringify(expected)) throw new Error(`worker result differs: ${got.error || ''}`);
          const hash = (await send('hash')).value;
          if (hash.hash !== local.hash()) throw new Error('worker terrain differs');
        };
        try {
          await send('init', { map, mapId: '1156' });
          let backend;
          for (let i = 0; i < 100; i++) {
            backend = (await send('hash')).value.backend;
            if (backend === expectedBackend) break;
            await new Promise(r => setTimeout(r, 20));
          }
          if (backend !== expectedBackend) throw new Error(`expected ${expectedBackend}, got ${backend}`);
          await checkAI();
          const crater = { x: 500, y: 700, art: '401', kind: 'large' };
          local.carve(crater.x, crater.y, crater.art, crater.kind);
          worker.postMessage({ type: 'craters', list: [crater] });
          await checkAI();
          local.reset();
          worker.postMessage({ type: 'craters', reset: true, list: [] });
          await checkAI();
          const nextMap = await (await fetch('./data/1003.fore.map')).arrayBuffer();
          local = loadTerrainFromBytes(new Uint8Array(nextMap));
          await send('init', { map: nextMap, mapId: '1003' });
          await checkAI();
          return backend;
        } finally { worker.terminate(); }
      };
      const workerWasm = await window.checkSearchWorker('auto', 'wasm');
      const workerJS = await window.checkSearchWorker('off', 'js');
      return { cases: count, initMs, encodeTerrainMs: coldRunsMs, js: j, wasm: w, speedup: j.mean / w.mean, workerWasm, workerJS };
    });
    denyWasm = true;
    result.workerFallback = await page.evaluate(() => window.checkSearchWorker('auto', 'js'));
    assert.ok(deniedRequests > 0, 'missing WASM resource must exercise fallback');
    denyWasm = false;
    await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html?test=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__GUNNY_TEST__?.ready, { timeout: 60000 });
    await page.waitForSelector('[data-action="start-battle"]', { visible: true });
    await page.evaluate(() => document.querySelector('[data-action="start-battle"]').click());
    await page.waitForFunction(() => window.__GUNNY_HOOKS__?.battleState().active);
    await page.waitForFunction(() => window.__GUNNY_TEST__?.snapshot()?.phase === 'player', { timeout: 60000 });
    await page.waitForFunction(async () => (await window.__GUNNY_SEARCH__?.hash?.())?.backend === 'wasm', { timeout: 10000 });
    assert.equal(await page.evaluate(() => {
      window.__GUNNY_TEST__.setCountdown(false);
      return window.__GUNNY_TEST__.firePlayer(45, 1000);
    }), true);
    await page.waitForFunction(() => {
      const state = window.__GUNNY_TEST__.snapshot();
      return state.stats.enemyShots >= 1 && state.phase === 'player';
    }, { timeout: 60000, polling: 100 });
    result.gameRound = await page.evaluate(async () => ({
      phase: window.__GUNNY_TEST__.snapshot().phase,
      shots: window.__GUNNY_TEST__.snapshot().stats,
      backend: (await window.__GUNNY_SEARCH__.hash()).backend,
    }));
    assert.equal(result.gameRound.backend, 'wasm');
    assert.equal(result.cases, 48);
    assert.deepEqual(errors, []);
    fs.mkdirSync(path.join(__dirname, 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(__dirname, 'screenshots/wasm-search.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } finally {
    if (browser) await browser.close();
    await new Promise(r => server.close(r));
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
