// Real-time Chromium soak. Drive normal charge/release commands on the same
// Match the static site is displaying. No fast-forward or forced HP/outcome.
import assert from 'node:assert/strict';
import express from 'express';
import puppeteer from 'puppeteer-core';
import { MAPS } from '../dist/js/maps.js';
import { fileURLToPath } from 'node:url';

const minutes = Number(process.argv[2] || 30);
assert.ok(Number.isFinite(minutes) && minutes > 0);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const app = express();
app.use(express.static(dist));
const server = await new Promise(resolve => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const errors = [];
let browser;
const totals = { wallSeconds: 0, gameSeconds: 0, frames: 0, fires: 0, direct: 0, pits: 0, wins: 0, losses: 0 };
const maps = MAPS.map(map => map.id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

try {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true, args: ['--disable-dev-shm-usage', '--no-sandbox'],
  });
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const base = 'http://127.0.0.1:' + server.address().port;
  for (let round = 0; Math.min(totals.wallSeconds, totals.gameSeconds) < minutes * 60; round++) {
    const weapon = (round % 2 ? 'sbrick-' : 'stelevision-') + (Math.floor(round / 2) % 4 + 1);
    const map = maps[round % maps.length];
    await page.goto(base + '/?mode=offline&test=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loading.is-hidden', { timeout: 60000 });
    const click = selector => page.$eval(selector, el => el.click());
    await click('[data-action="toggle-map-picker"]');
    await click('#ddtMapGrid [data-map="' + map + '"]');
    await click('#roomMapPicker .cmp-ok');
    await click('[data-action="weapon"][data-weapon="' + weapon + '"]');
    await click('[data-action="start-battle"]');
    await page.waitForFunction(() => window.__GUNNY_HOOKS__?.battleState().active
      || document.querySelector('#ddtStatus.is-alert')?.textContent, { timeout: 90000 });
    assert.ok(await page.evaluate(() => window.__GUNNY_HOOKS__.battleState().active),
      await page.$eval('#ddtStatus', el => el.textContent));
    await page.evaluate(async ({ weapon, map }) => {
      const m = window.__GUNNY_ENGINE__.match;
      if (document.hidden) throw Error('Battle page hidden');
      if (m.playerWeaponId !== weapon || window.__GUNNY_MAP_ID__ !== map) throw Error('Room selection lost');
      const { solveShotForWeapon } = await import('./js/engine/ai.js?v=61');
      const { CHARGE_SWEEP_SECONDS } = await import('./js/engine/constants.js?v=61');
      const start = performance.now(), gameStart = m.time;
      const s = window.soak = { frames: 0, fires: 0, direct: 0, pits: 0, wins: 0, losses: 0, wallSeconds: 0, gameSeconds: 0 };
      let seq = m.seq, force = 0;
      function frame() {
        s.frames++;
        for (const event of m.eventsSince(seq)) {
          seq = event.seq;
          if (event.type === 'fire') s.fires++;
          if (event.type === 'impact' && event.data.type === 'actor') {
            s.direct++;
            if (event.data.removed > 0) s.pits++;
          }
        }
        s.wallSeconds = (performance.now() - start) / 1000;
        s.gameSeconds = m.time - gameStart;
        if (m.phase === 'over' || s.gameSeconds >= 105) {
          s.wins = Number(m.winner === 0);
          s.losses = Number(m.winner === 1);
          s.done = true;
          return;
        }
        if (m.skillDraft) {
          m.command({ type: 'choose_skill', draft: m.skillDraft.index, index: 0 });
        } else if (m.phase === 'player' && !m.actors[0].falling) {
          if (!m.charging) {
            const plan = solveShotForWeapon(m.actors[0], m.actors[1], m.wind, m.terrain, m.playerWeapon(), 14, 2000);
            m.command({ type: 'aim_absolute', value: plan.angle });
            force = plan.force;
            m.command({ type: 'charge_start' });
          } else if (m.force >= force - 5 || m.chargeElapsed >= CHARGE_SWEEP_SECONDS) {
            m.command({ type: 'charge_release' });
          }
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }, { weapon, map });
    let sample, previous = -1;
    while (true) {
      await sleep(2500);
      assert.deepEqual(errors, []);
      sample = await page.evaluate(() => window.soak);
      assert.ok(sample.frames > previous, 'render loop stopped');
      previous = sample.frames;
      if (sample.done || Math.min(totals.wallSeconds + sample.wallSeconds, totals.gameSeconds + sample.gameSeconds) >= minutes * 60) break;
      assert.ok(sample.wallSeconds < 180, 'battle clock stalled');
    }
    for (const key of Object.keys(totals)) totals[key] += sample[key];
    console.log(JSON.stringify({ at: new Date().toISOString(), round: round + 1, weapon, map, sample, totals }));
  }
  assert.ok(totals.fires > 0 && totals.direct > 0 && totals.pits > 0);
  console.log('PASS', JSON.stringify(totals));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
