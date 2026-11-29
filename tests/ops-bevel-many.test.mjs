import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { bevelEdges } from '../learn/src/ops/bevel.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/bevel-many-segments-blender.json', import.meta.url)));
for (const { offset, segments, profile, verts, faces } of fixture.cases) {
  test(`Blender ADJ corner, ${segments} segments, offset ${offset}, profile ${profile}`, () => {
    const base = fromEdit({ ...fixture.base, edges: [] });
    const edges = base.vertexEdges.get(base.indexMap.verts[fixture.corner]);
    const actual = toEdit(bevelEdges(base, { edges, offset, segments, profile }));
    const reference = fromEdit({ verts, faces, edges: [] });
    const expected = { verts, faces, edges: toEdit(reference).edges };
    const comparison = compareEdit(actual, expected, { tol: 1e-4 });
    assert.ok(comparison.ok, comparison.reason);
  });
}
