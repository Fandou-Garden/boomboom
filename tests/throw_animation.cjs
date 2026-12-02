// Mobile room → battle regression. Observe real Canvas draws and foreground
// pixels, and pin the charge to an exact force on release for repeatability.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const puppeteer = require('puppeteer-core');
const root = path.resolve(__dirname, '..');
const out = path.join(__dirname, 'screenshots', 'battle-throw');
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function watchBattle(page, { weapon, facing }) {
  return page.evaluate(async ({ weapon, facing }) => {
    const m = window.__GUNNY_ENGINE__.match;
    const { Renderer } = await import(performance.getEntriesByType('resource').find(r => r.name.includes('/renderer.js?')).name);
    const { solveShotForWeapon } = await import('./js/engine/ai.js?v=61');
    const { simulateShot, muzzlePoint } = await import('./js/engine/physics.js?v=61');
    const { CHARGE_RATE } = await import('./js/engine/constants.js?v=61');
    const [player, target] = m.actors;
    if (facing < 0) {
      m.command({ type: 'debug_set_position', dir: 0, x: 1640 });
      m.command({ type: 'debug_set_position', dir: 1, x: 240 });
    }
    const plan = solveShotForWeapon(player, target, m.wind, m.terrain, m.playerWeapon(), 14, 2000);
    // The solver optimizes splash as well. For this fixture require body contact.
    let direct = null;
    for (let delta = 0; !direct && delta <= 80; delta++) {
      for (const force of [plan.force - delta, plan.force + delta]) {
        const hand = muzzlePoint(player, plan.angle, facing);
        const sim = simulateShot(hand.x, hand.y, plan.angle, force, facing, m.wind, target, m.terrain, 14, false);
        if (sim.hitActor) { direct = { angle: plan.angle, force }; break; }
      }
    }
    if (!direct) throw Error('No direct trajectory for ' + weapon + '/' + facing);
    m.command({ type: 'aim_absolute', value: direct.angle });
    const x = target.x, y = target.y, startingY = y;
    const rec = window.throwEvidence = {
      weapon, facing, x, startingY, direct, wind: m.wind, before: null, after: null,
      draws: [], captures: {}, impact: null, landedY: null,
    };
    // Read the same chunk canvases used by Terrain.draw(), including seam cases.
    function ground(renderer) {
      const tile = document.createElement('canvas');
      tile.width = 144; tile.height = 112;
      const c = tile.getContext('2d');
      for (const chunk of renderer.terrain.chunks) {
        c.drawImage(chunk.canvas, chunk.x - x + 72, chunk.y - y + 45);
      }
      const bytes = c.getImageData(72,45,1,1).data;
      return { alpha: bytes[3], mask: renderer.terrain.isSolid(x,y), authoritative: m.terrain.isSolid(x,y),
        image: tile.toDataURL() };
    }
    const actorDraw = Renderer.prototype._drawActor;
    Renderer.prototype._drawActor = function(ctx, g, actor) {
      if (actor.index !== 0) return actorDraw.call(this,ctx,g,actor);
      const calls = [], original = ctx.drawImage;
      ctx.drawImage = function(img,...args) {
        if (img.src) {
          const name = img.src.split('/assets/')[1];
          if (name && /^(arm\/|balls\/weapon-|character-player-sheet)/.test(name)) {
            calls.push({ name, sx: args[0], sy: args[1], dx: args.length === 8 ? args[4] : args[0], dy: args.length === 8 ? args[5] : args[1], flip: Math.sign(ctx.getTransform().a) });
          }
        }
        return original.call(this,img,...args);
      };
      try { actorDraw.call(this,ctx,g,actor); } finally { ctx.drawImage = original; }
      const pose = this.poseForActor(g,actor);
      const entry = { frame: pose.frame, phase: pose.weapon.phase, movie: pose.weapon.movieFrame, shot: !!g.shot, calls };
      if (JSON.stringify(entry) !== JSON.stringify(rec.draws.at(-1))) rec.draws.push(entry);
    };
    const draw = Renderer.prototype.draw;
    Renderer.prototype.draw = function(g, view, reduced) {
      draw.call(this,g,view,reduced);
      if (!rec.before) rec.before = ground(this);
      if (!rec.timeline) {
        // Sample the authored poses at exact frame midpoints separately from
        // wall-clock capture, where a busy host may miss a display refresh.
        rec.timeline = Array.from({ length: 10 }, (_, i) => {
          const actor = { ...g.player, fireTimer: .4 - (i + .5) * .04 };
          const pose = this.poseForActor(g, actor);
          return [pose.frame, pose.weapon.phase, pose.weapon.movieFrame];
        });
      }
      const last = rec.draws.at(-1);
      const key = last.phase === 'throws' ? 'throw-' + last.frame : last.phase;
      if (!rec.captures[key] && g.turn === 0) {
        const c = document.createElement('canvas');
        c.width = 144; c.height = 120;
        const factor = this.dpr * view.zoom;
        const sx = (view.left + (player.x - 72) * view.zoom) * this.dpr;
        const sy = (view.top + (player.y - 100) * view.zoom) * this.dpr;
        c.getContext('2d').drawImage(this.canvas,sx,sy,144*factor,120*factor,0,0,144,120);
        rec.captures[key] = c;
      }
      if (g.lastImpact?.owner === 0 && g.lastImpact.type === 'actor') {
        rec.impact = g.lastImpact;
        if (!rec.after && this.terrain.craters.length) rec.after = ground(this);
        if (!target.falling && target.y > startingY) rec.landedY = target.y;
      }
    };
    // Input still goes through the real fire button and charge_release. Set the
    // test force at that boundary so OS touch dispatch jitter can't change it.
    window.addEventListener('pointerup', () => {
      if (!m.charging) return;
      m.chargeElapsed = direct.force / CHARGE_RATE;
      m.chargeStarted = m.time - m.chargeElapsed;
    }, { capture: true, once: true });
  }, { weapon, facing });
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const app = express();
  app.use(express.static(path.join(root, 'dist')));
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage'] });
    const page = await browser.newPage();
    await page.setViewport({ width:844,height:390,deviceScaleFactor:1,isMobile:true,hasTouch:true });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const checks = [];
    for (const weapon of ['stelevision-1','sbrick-1']) {
      for (const facing of [1,-1]) {
        await page.goto('http://127.0.0.1:' + server.address().port + '/?mode=offline&test=1', {waitUntil:'domcontentloaded'});
        await page.waitForSelector('#loading.is-hidden');
        await page.$eval('[data-action="toggle-map-picker"]', el => el.click());
        await page.$eval('#ddtMapGrid [data-map="1156"]', el => el.click());
        await page.$eval('#roomMapPicker .cmp-ok', el => el.click());
        await page.tap('[data-action="weapon"][data-weapon="' + weapon + '"]');
        await page.tap('[data-action="start-battle"]');
        await page.waitForFunction(() => window.__GUNNY_HOOKS__?.battleState().active
          || document.querySelector('#ddtStatus.is-alert')?.textContent, {timeout:90000});
        assert.ok(await page.evaluate(() => window.__GUNNY_HOOKS__.battleState().active),
          await page.$eval('#ddtStatus', el => el.textContent));
        await watchBattle(page, {weapon, facing});
        await page.waitForFunction(() => !!window.throwEvidence?.captures.carry);
        const button = await page.$eval('#fire', el => {
          const r = el.getBoundingClientRect(); return {x:r.x + r.width/2, y:r.y + r.height/2};
        });
        await page.touchscreen.touchStart(button.x, button.y);
        await page.waitForFunction(() => window.throwEvidence.draws.some(d => d.phase === 'showthrows' && d.frame === 30));
        await page.touchscreen.touchEnd();
        await page.waitForFunction(() => window.throwEvidence.landedY !== null, {timeout:12000});
        const r = await page.evaluate(() => {
          const rec = window.throwEvidence;
          return { ...rec, captures: Object.fromEntries(Object.entries(rec.captures).map(([k,c])=>[k,c.toDataURL()])) };
        });
        for (const [name, image] of Object.entries({...r.captures, groundBefore:r.before.image, groundAfter:r.after.image})) {
          fs.writeFileSync(path.join(out, weapon + '-' + facing + '-' + name + '.png'), Buffer.from(image.split(',')[1], 'base64'));
        }
        const active = r.draws.filter(d => d.phase === 'throws');
        const frames = [...new Set(active.map(d => d.frame))];
        fs.writeFileSync(path.join(out,weapon + '-' + facing + '-trace.json'), JSON.stringify(r.draws,null,2));
        assert.deepEqual(r.timeline.slice(0,5).map(p => p[0]), [31,32,33,34,35]);
        assert.ok(r.timeline.slice(5).every(p => p[0] === 35 && p[1] === 'hidethrows'));
        assert.deepEqual(r.timeline.slice(0,5).map(p => p[2]),
          weapon.startsWith('sbrick') ? [3,4,5,6,7] : [3,4,5,6,6]);
        assert.ok(frames.length >= 3 && frames.every((f,i) => !i || f > frames[i-1]),
          'live throw did not advance through distinct authored frames: ' + frames);
        assert.ok(active.every(d => !d.shot), 'projectile visible during wind-up');
        assert.ok(r.draws.some(d => d.phase === 'hidethrows' && d.shot));
        for (const d of active) {
          const [pack,body,held] = d.calls;
          assert.ok(pack.name.includes(weapon + '-hold-1'));
          assert.ok(body.name.includes('character-player-sheet'));
          assert.ok(held.name.includes('/weapon-' + (weapon.startsWith('sbrick') ? '381' : '321')));
          assert.equal(body.sx, pack.sx); assert.equal(body.sy, pack.sy);
          const crop = weapon.startsWith('sbrick') ? [-4.5,0] : [-2.75,-2.75];
          assert.deepEqual([held.dx - pack.dx, held.dy - pack.dy], crop);
          assert.deepEqual([pack.flip,body.flip,held.flip], [facing,-facing,facing]);
        }
        assert.ok(r.before.mask && r.before.authoritative && r.before.alpha > 100);
        assert.ok(!r.after.mask && !r.after.authoritative && r.after.alpha === 0);
        assert.equal(r.impact.damage, 340);
        assert.ok(r.impact.removed > 0 && r.landedY > r.startingY);
        const row = {weapon,facing, ...r.direct, wind:r.wind, frames, timeline:r.timeline, alpha:[r.before.alpha,r.after.alpha],
          mask:[r.before.mask,r.after.mask], y:[r.startingY,r.landedY], impact:r.impact};
        checks.push(row);
        console.log(JSON.stringify(row));
      }
    }
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(out,'results.json'), JSON.stringify(checks,null,2));
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
