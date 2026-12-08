import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { fill, gridFill, makeEdgeFace } from '../learn/src/ops/fill.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/fill-ops-blender.json', import.meta.url), 'utf8'));

function build(edit) {
  const mesh = fromEdit({ verts: edit.verts, edges: edit.edges, faces: edit.faces });
  applySelection(mesh, edit.select);
  return mesh;
}

function expected(edit) {
  return { verts: edit.verts, edges: edit.edges, faces: edit.faces, selection: edit.select };
}

function apply(mesh, entry, params = entry.params) {
  switch (entry.operator) {
    case 'mesh.edge_face_add': return makeEdgeFace(mesh);
    case 'mesh.fill': return fill(mesh, { beauty: params.use_beauty });
    case 'mesh.fill_grid': return gridFill(mesh, params);
    default: assert.fail('Unknown fill operator: ' + entry.operator);
  }
}

function matches(mesh, edit, label, tol = 1e-4) {
  const result = compareEdit(toEdit(mesh), expected(edit), { tol });
  assert.ok(result.ok, label + ': ' + result.reason);
  return result;
}

for (const entry of fixture.cases) {
  test(entry.name + ' matches Blender 5.3', () => {
    const base = build(entry.before);
    const snapshot = toEdit(base);
    const result = apply(base, entry);
    matches(result, entry.after, entry.name);
    assert.deepEqual(toEdit(base), snapshot, 'operator mutated its input');
  });
}

const byName = name => fixture.cases.find(entry => entry.name === name);

test('makeEdgeFace leaves a mismatch when selection is cleared', () => {
  const entry = byName('make-face-cube-open-top');
  const base = build(entry.before);
  base.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  assert.equal(compareEdit(toEdit(makeEdgeFace(base)), expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('fill leaves a mismatch when beauty is disabled', () => {
  const entry = byName('fill-circle');
  assert.equal(compareEdit(toEdit(fill(build(entry.before), { beauty: false })), expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('gridFill simple interpolation blends the four boundary points', () => {
  const entry = byName('grid-fill-cylinder-cap-offset');
  const edit = structuredClone(entry.after);
  // Blender 5.3, same cylinder and offset with use_interp_simple enabled.
  edit.verts.splice(entry.before.verts.length, 3, [0.433013, -0.25, 1], [0, 0, 1], [-0.433013, 0.25, 1]);
  matches(apply(build(entry.before), entry, { ...entry.params, use_interp_simple: true }), edit, entry.name);
});

test('gridFill leaves a mismatch with the wrong span', () => {
  const entry = byName('grid-fill-cube-sub-top');
  assert.equal(compareEdit(toEdit(gridFill(build(entry.before), { span: 2, offset: 0 })),
    expected(entry.after), { tol: 1e-4 }).ok, false);
});
