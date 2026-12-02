import { muzzlePoint, simulateShot } from './engine/physics.js?v=58';

// Rebuilt only after terrain changes, never once per candidate trajectory.
export function encodeTerrainRuns(mask) {
  const runs = [];
  for (let i = 0; i < mask.length;) {
    if (!mask[i]) { i++; continue; }
    const start = i;
    while (i < mask.length && mask[i]) i++;
    runs.push(start, i - start);
  }
  return new Float64Array(runs);
}

export async function loadWasmSearch() {
  const wasm = await import('../wasm/search/ballistic_search.js?v=1');
  await wasm.default({ module_or_path: new URL('../wasm/search/ballistic_search_bg.wasm?v=2', import.meta.url) });
  return wasm.searchShot;
}

export function solveWasmShot(searchShot, terrain, runs, job) {
  const s = job.shooter, t = job.target;
  const result = JSON.parse(searchShot(terrain.width, terrain.height, runs, new Float64Array([
    s.x, s.y, s.slope, t.x, t.y, job.wind, job.startAngle,
    job.angleMin, job.angleMax, job.maxSeconds, job.forceMax, t.alive ? 1 : 0,
  ])));
  const [angle, force, direction] = result;
  if (result.length !== 3 || !result.every(Number.isFinite) || angle < job.angleMin
    || angle > job.angleMax || force < 300 || force > job.forceMax
    || direction !== (t.x < s.x ? -1 : 1)) throw new Error('Invalid WASM aim result');
  // Keep the returned expected trajectory on the existing JS physics path.
  const muzzle = muzzlePoint(s, angle, direction);
  const expected = simulateShot(muzzle.x, muzzle.y, angle, force, direction, job.wind,
    t, terrain, job.maxSeconds, false);
  return { angle, force, direction, expected, solvedAngle: angle, solvedForce: force };
}
