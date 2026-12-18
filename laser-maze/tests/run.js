// Checks the 50 levels: run counts, laser types per section, and that lasers fit between the sensors.
import assert from 'node:assert/strict';
import { LEVELS, runsFor, typesFor, makeLeg, beams, sectionOf, SAFE, distPointSeg } from '../public/levels.js';

assert.equal(runsFor(1), 3);
assert.equal(runsFor(LEVELS), 10);
for (let lv = 1; lv <= LEVELS; lv++) {
  assert.equal(typesFor(lv).length, sectionOf(lv));
  for (const len of [1.5, 3, 6, 10]) {
    for (let leg = 0; leg < 4; leg++) {
      const lasers = makeLeg(lv, leg, len, 42);
      assert.ok(lasers.length >= 1);
      const newest = typesFor(lv).at(-1).id;
      assert.ok(lasers.some((l) => l.type === newest), `level ${lv} has its new laser`);
      for (const l of lasers) {
        assert.ok(l.a >= SAFE - 1e-6 && l.a <= len - SAFE + 1e-6 || len < 2 * SAFE + 0.01, `laser inside corridor (lv ${lv}, len ${len})`);
        for (let t = 0; t < 6; t += 0.5) for (const [p, q] of beams(l, t, 0.5, 1.6)) for (const v of [...p, ...q]) assert.ok(Number.isFinite(v));
      }
    }
  }
}
// same seed = same lasers (a restarted run keeps its layout)
assert.deepEqual(makeLeg(12, 3, 5, 7), makeLeg(12, 3, 5, 7));
assert.ok(Math.abs(distPointSeg([0, 1, 0], [0, 0, -1], [0, 0, 1]) - 1) < 1e-9);
console.log('All Laser Maze tests passed.');
