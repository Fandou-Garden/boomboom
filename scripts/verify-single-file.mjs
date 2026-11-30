#!/usr/bin/env node
/**
 * Smoke test for dist-single/index.html: opens the single file with no server,
 * records console errors, failed requests, and takes a screenshot.
 *
 * Usage: node scripts/verify-single-file.mjs [file]
 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = process.argv[2] || path.join(ROOT, 'dist-single', 'index.html');
const CHROME = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const errors = [];
const failed = [];
const consoleLines = [];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    consoleLines.push(`${m.type()}: ${m.text()}`);
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => failed.push(`${r.url().slice(0, 120)} ${r.failure()?.errorText}`));

  await page.goto('file://' + FILE, { waitUntil: 'load', timeout: 60000 });

  // Wait until the loader reports 100% or the canvas has non-trivial pixels.
  const deadline = Date.now() + 45000;
  let pct = '0';
  while (Date.now() < deadline) {
    pct = await page.$eval('#loadPct', (el) => el.textContent || '0').catch(() => '0');
    if (parseInt(pct, 10) >= 100) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  const info = await page.evaluate(() => ({
    assets: window.__SINGLE_FILE_ASSETS__ || 0,
    pct: document.getElementById('loadPct')?.textContent,
    fatal: document.getElementById('fatal')?.hidden === false,
    fatalText: document.getElementById('fatalText')?.textContent,
    canvas: (() => {
      const c = document.getElementById('scene');
      if (!c) return null;
      const ctx = c.getContext('2d');
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let nonBlank = 0;
      for (let i = 3; i < d.length; i += 4000) if (d[i] !== 0) nonBlank += 1;
      return { w: c.width, h: c.height, sampledNonBlank: nonBlank };
    })(),
  }));

  const shot = path.join(ROOT, 'docs', 'screenshots', 'single-file-smoke.png');
  await page.screenshot({ path: shot });

  console.log(JSON.stringify({ info, errors, failed, shot, consoleTail: consoleLines.slice(-8) }, null, 2));
} finally {
  await browser.close();
}
