import { Terrain } from '../../dist/js/engine/terrain.js';
import { solveShotInRange } from '../../dist/js/engine/ai.js';

/**
 * Data-only boundary for the worker's complete search. Runs are occupied
 * [start, length] pairs; shot is [sx, sy, slope, tx, ty, wind, startAngle,
 * angleMin, angleMax, maxSeconds, forceMax, targetAlive]. No match RNG crosses.
 * @param {number} width
 * @param {number} height
 * @param {number[]} runs
 * @param {number[]} shot
 * @returns {number[]}
 */
export function searchShot(width, height, runs, shot) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > 4096 || height > 4096 || runs.length % 2 || shot.length !== 12
    || !shot.every(Number.isFinite) || shot.slice(0, 6).some(v => Math.abs(v) > 8192)
    || shot[7] < 0 || shot[8] > 90 || shot[7] > shot[8]
    || shot[9] <= 0 || shot[9] > 20 || shot[10] < 300 || shot[10] > 3000
    || (shot[11] !== 0 && shot[11] !== 1)) throw new RangeError('Invalid search input');
  const mask = new Uint8Array(width * height);
  let end = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const start = runs[i], length = runs[i + 1];
    if (!Number.isInteger(start) || !Number.isInteger(length) || start < end || length < 1
      || start + length > mask.length) throw new RangeError('Invalid terrain runs');
    mask.fill(1, start, start + length);
    end = start + length;
  }
  const [x, y, slope, tx, ty, wind, startAngle, angleMin, angleMax, maxSeconds, forceMax, alive] = shot;
  const best = solveShotInRange({ x, y, slope }, { x: tx, y: ty, alive: !!alive }, wind,
    new Terrain(width, height, mask, {}), startAngle, angleMin, angleMax, maxSeconds, forceMax);
  return [best.angle, best.force, best.direction];
}
