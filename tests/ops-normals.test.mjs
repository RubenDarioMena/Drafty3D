import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { flipNormals, recalcNormals } from '../learn/src/ops/normals.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/primitives-blender.json', import.meta.url), 'utf8'));

function build(edit) {
  const mesh = fromEdit({ verts: edit.verts, edges: edit.edges, faces: edit.faces });
  applySelection(mesh, edit.select);
  return mesh;
}

function expected(edit) {
  return { verts: edit.verts, edges: edit.edges, faces: edit.faces, selection: edit.select };
}

function apply(mesh, entry) {
  return entry.operator === 'mesh.flip_normals' ? flipNormals(mesh) : recalcNormals(mesh, entry.params);
}

for (const entry of fixture.normals) {
  test(`${entry.name} matches Blender 5.3`, () => {
    const base = build(entry.before);
    const original = toEdit(base);
    const result = apply(base, entry);
    const comparison = compareEdit(toEdit(result), expected(entry.after), { tol: 1e-4 });
    assert.ok(comparison.ok, comparison.reason);
    assert.deepEqual(toEdit(base), original, 'operator mutated its input');
  });
}

test('recalculating normals does not match flip normals for the selected cube face', () => {
  const entry = fixture.normals.find(item => item.name === 'flip-top');
  const result = recalcNormals(build(entry.before));
  assert.equal(compareEdit(toEdit(result), expected(entry.after), { tol: 1e-4 }).ok, false);
});
