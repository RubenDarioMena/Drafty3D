import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KDTree3D } from '../learn/src/uv/kdtree.js';

const probes = JSON.parse(readFileSync(new URL('./fixtures/kdtree-blender.json', import.meta.url)));
for (const [name, { points, query, radius, distances, runs }] of Object.entries(probes)) {
  test(`Blender KDTree tie order on ${name}`, () => {
    for (const { order, first, nearest, within } of runs) {
      const tree = new KDTree3D();
      for (const index of order) tree.insert(points[index], index);
      tree.balance();
      assert.equal(tree.find(query).index, first);
      const seen = new Set();
      for (const expected of nearest) {
        const hit = tree.find(query, index => !seen.has(index));
        assert.equal(hit.index, expected);
        assert.equal(hit.distance, distances[expected]);
        seen.add(hit.index);
      }
      assert.equal(tree.find(query, index => !seen.has(index)), null);
      assert.deepEqual(tree.findRange(query, radius), within.map(index => ({ index, distance: distances[index] })));
    }
  });
}
