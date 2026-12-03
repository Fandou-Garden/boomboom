import test from 'node:test';
import assert from 'node:assert/strict';
import { RenderQuality } from '../dist/js/render-quality.js';
import { Renderer } from '../dist/js/renderer.js';
import { BALL_ASSETS } from '../dist/js/ball-assets.js';
import { WEAPON_DEFS, THROW_ANIM_SECONDS, THROW_FRAME_SECONDS } from '../dist/js/engine/constants.js';

test('sustained slow frames reduce quality, recovery is deliberately slower', () => {
  const q = new RenderQuality();
  for (let i = 0; i < 61; i++) q.sample(34);
  assert.equal(q.scale, 0.875);
  for (let i = 0; i < 126; i++) q.sample(16);
  assert.equal(q.scale, 0.875);
  for (let i = 0; i < 510; i++) q.sample(16);
  assert.equal(q.scale, 1);
  for (let i = 0; i < 1000; i++) q.sample(34);
  assert.equal(q.scale, 0.5);
  q.sample(5000);
  assert.equal(q.elapsed, 0);
});

test('mobile and desktop backing stores respect total pixel budgets', () => {
  const q = new RenderQuality();
  for (const mobile of [false, true]) {
    for (const [w, h] of [[844, 390], [390, 844], [3840, 2160]]) {
      const dpr = q.dpr(w, h, 3, mobile);
      assert.ok(w * h * dpr * dpr <= (mobile ? 1000000 : 2400000) + 1);
    }
  }
});

test('duplicate resize preserves canvas and baked surfaces; quality changes resize', () => {
  const canvas = { getContext: () => ({}) };
  const r = new Renderer({ canvas });
  let bakes = 0;
  r._bakeOverlay = () => { bakes++; r._overlayCanvas = {}; };
  r._bakeGlow = () => { r._glowSprite = {}; };
  r.resize(844, 390, 1.5);
  r.resize(844, 390, 1.5);
  assert.equal(bakes, 1);
  r.resize(844, 390, 0.75);
  assert.equal(bakes, 2);
  assert.equal(canvas.width, 633);
});

test('all Sima forms keep the brick visible up to launch, with a presentation-only follow-through', () => {
  const weaponMovies = {};
  for (const def of Object.values(WEAPON_DEFS).filter((w) => w.family === 'sbrick')) {
    for (const [key, id] of [[def.id, def.ballId], [`${def.id}::pow`, def.specialBallId]]) {
      const movie = BALL_ASSETS.balls[id].weaponMovie;
      weaponMovies[key] = { ...movie, frames: Array(movie.frames).fill({}) };
    }
  }
  const r = new Renderer({ canvas: { getContext: () => ({}) }, images: { weaponMovies } });
  for (const key of Object.keys(weaponMovies)) {
    const [weapon, pow] = key.split('::');
    const actor = { index: 0, weapon, alive: true, firePow: !!pow };
    const game = { charging: true, chargeElapsed: 0.3, powSelected: !!pow };
    assert.equal(r.poseForActor(game, actor).weapon.movieFrame, 3, key);
    game.charging = false;
    const timeline = Array.from({ length: 10 }, (_, i) => r.poseForActor(game, {
      ...actor, fireTimer: THROW_ANIM_SECONDS - (i + .5) * THROW_FRAME_SECONDS,
    }).weapon);
    assert.deepEqual(timeline.slice(0, 5).map((p) => p.movieFrame), [3, 4, 5, 6, 6], key);
    assert.ok(timeline[4].dx > timeline[2].dx && timeline[4].sweep > 0, key);
    assert.ok(timeline.slice(5).every((p) => !p.visible && p.phase === 'hidethrows'), key);
    assert.ok(timeline[5].sweep > timeline[6].sweep && timeline[9].sweep === 0, key);
  }
});
