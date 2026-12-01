import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTerrainFromBytes } from '../dist/js/engine/terrain.js';
import { solveShotForWeapon } from '../dist/js/engine/ai.js';
import { encodeTerrainRuns, solveWasmShot } from '../dist/js/search-wasm.js';
import { initSync, searchShot } from '../dist/wasm/search/ballistic_search.js';

initSync({ module: fs.readFileSync(new URL('../dist/wasm/search/ballistic_search_bg.wasm', import.meta.url)) });

test('WASM packaged artifact matches JS on additional seeded search inputs', () => {
  let seed = 20261201;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (const id of ['1156', '1001', '1003', '1192']) {
    const terrain = loadTerrainFromBytes(fs.readFileSync(new URL(`../dist/data/${id}.fore.map`, import.meta.url)));
    for (let i = 0; i < 24; i++) {
      if (i % 8 === 0) terrain.carve(400 + random() * 1000, 600 + random() * 300, '50', 'medium');
      const sx = 100 + random() * 1600, tx = 100 + random() * 1600;
      const job = {
        shooter: { x: sx, y: terrain.findGroundY(Math.floor(sx), 200, 1019).y, slope: random() * 40 - 20 },
        target: { x: tx, y: terrain.findGroundY(Math.floor(tx), 200, 1019).y, alive: i % 7 !== 0 },
        wind: random() * 8 - 4, startAngle: 42, angleMin: i % 3 === 0 ? 0 : 15.5, angleMax: i % 3 === 0 ? 90 : 65.5,
        maxSeconds: 14, forceMax: 2000,
      };
      const expected = solveShotForWeapon(job.shooter, job.target, job.wind, terrain, job, job.maxSeconds, job.forceMax);
      assert.deepEqual(solveWasmShot(searchShot, terrain, encodeTerrainRuns(terrain.mask), job), expected, `${id}/${i}`);
    }
  }
});

test('terrain encoding handles gaps and end runs; invalid native results are rejected', () => {
  assert.deepEqual(Array.from(encodeTerrainRuns(new Uint8Array([0,1,1,0,1]))), [1,2,4,1]);
  assert.throws(() => searchShot(1, 1, new Float64Array([0,2]), new Float64Array([0,0,0,1,1,0,42,15,65,14,2000,1])), /Invalid terrain/);
  const job = { shooter: {x:0,y:0,slope:0}, target: {x:1,y:0,alive:true}, wind:0,startAngle:42,angleMin:15,angleMax:65,maxSeconds:14,forceMax:2000 };
  assert.throws(() => solveWasmShot(() => '[null,1000,1]', {width:1,height:1}, [], job), /Invalid WASM/);
});
