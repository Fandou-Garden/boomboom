import test from 'node:test';
import assert from 'node:assert/strict';
import { RenderQuality } from '../dist/js/render-quality.js';
import { Renderer } from '../dist/js/renderer.js';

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
