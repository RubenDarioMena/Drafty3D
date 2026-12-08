import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit, applySelection } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { subdivide } from '../learn/src/ops/subdivide.js';
import { dissolveEdges, dissolveFaces, dissolveVerts } from '../learn/src/ops/dissolve.js';
import { deleteGeometry } from '../learn/src/ops/delete.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/topology-ops-blender.json', import.meta.url), 'utf8'));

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
    case 'mesh.subdivide': return subdivide(mesh, { cuts: params.number_cuts });
    case 'mesh.dissolve_verts': return dissolveVerts(mesh);
    case 'mesh.dissolve_edges': return dissolveEdges(mesh);
    case 'mesh.dissolve_faces': return dissolveFaces(mesh);
    case 'mesh.delete': return deleteGeometry(mesh, { type: params.type });
    default: assert.fail('Unknown topology operator: ' + entry.operator);
  }
}

function matches(mesh, edit, label) {
  const result = compareEdit(toEdit(mesh), expected(edit), { tol: 1e-4 });
  assert.ok(result.ok, label + ': ' + result.reason);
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

test('subdivide rejects a wrong cut count', () => {
  const entry = byName('subdivide-cube-top-1');
  const result = apply(build(entry.before), entry, { number_cuts: 2 });
  assert.equal(compareEdit(toEdit(result), expected(entry.after), { tol: 1e-4 }).ok, false);
});

for (const [name, operation] of [
  ['dissolve-verts-cube-face-centre', dissolveVerts],
  ['dissolve-edges-grid-cross', dissolveEdges],
  ['dissolve-faces-grid-centre', dissolveFaces],
]) {
  test(name + ' negative control leaves a mismatch when selection is cleared', () => {
    const entry = byName(name);
    const base = build(entry.before);
    base.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
    const result = operation(base);
    assert.equal(compareEdit(toEdit(result), expected(entry.after), { tol: 1e-4 }).ok, false);
  });
}

test('deleteGeometry rejects the wrong delete type', () => {
  const entry = byName('delete-vert-cube');
  const result = deleteGeometry(build(entry.before), { type: 'EDGE' });
  assert.equal(compareEdit(toEdit(result), expected(entry.after), { tol: 1e-4 }).ok, false);
});
