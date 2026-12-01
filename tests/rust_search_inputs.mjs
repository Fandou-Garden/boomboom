import fs from 'node:fs';
import { loadTerrainFromBytes } from '../dist/js/engine/terrain.js';
import { searchShot } from '../rust/search-reference/search.js';

import { encodeTerrainRuns } from '../dist/js/search-wasm.js';

export function makeCases() {
  const cases = [];
  for (const id of ['1156', '1001', '1002', '1003', '1008', '1014', '1035', '1038', '1049', '1157', '1190', '1192']) {
    const terrain = loadTerrainFromBytes(fs.readFileSync(new URL(`../dist/data/${id}.fore.map`, import.meta.url)));
    for (let state = 0; state < 2; state++) {
      if (state) {
        terrain.carve(950, 800, '50', 'medium');
        terrain.carve(500, 700, '401', 'large');
      }
      const runs = Array.from(encodeTerrainRuns(terrain.mask));
      for (let i = 0; i < 4; i++) {
        const sx = i % 2 ? 1640 : 240, tx = i % 2 ? 240 : 1640;
        const sy = terrain.findGroundY(sx, 200, terrain.height - 1).y;
        const ty = terrain.findGroundY(tx, 200, terrain.height - 1).y;
        const shot = [sx, sy, (i - 2) * 7, tx, ty, (i - 1.5) * 2, 42, i > 1 ? 20 : 15, i > 1 ? 65 : 50, 14, 2000, 1];
        cases.push({ fn: 'searchShot', args: [terrain.width, terrain.height, runs, shot] });
      }
    }
  }
  // Empty/full/boundary terrain, minimum force, fractional angles and a dead target.
  for (const runs of [[], [0, 256], [15, 2]]) {
    cases.push({ fn: 'searchShot', args: [16, 16, runs, [4, 5, 0, 12, 5, 0, 20, 15.5, 16.5, 0.04, 300, 0]] });
  }
  return cases;
}
if (process.argv[2] === '--write') {
  const file = process.argv[3];
  const cases = makeCases();
  fs.writeFileSync(file, cases.map(c => JSON.stringify(c)).join('\n') + '\n');
  console.log(`wrote ${cases.length} gameplay cases to ${file}`);
} else if (process.argv[2] === '--profile') {
  for (const c of makeCases().slice(0, 12)) searchShot(...c.args);
}
