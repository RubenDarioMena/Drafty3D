import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { bisect, duplicate, edgeSplit, rip, split } from '../learn/src/ops/cut.js';
import { poke } from '../learn/src/ops/poke.js';
import { symmetrize } from '../learn/src/ops/symmetrize.js';
import { verticesSmooth } from '../learn/src/ops/smooth.js';
import { invoke } from '../learn/src/operators.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/cut-ops-blender.json', import.meta.url), 'utf8'));

function build(edit) {
  const mesh = fromEdit({ verts: edit.verts, edges: edit.edges, faces: edit.faces });
  applySelection(mesh, edit.select);
  return mesh;
}

const expected = edit => ({ verts: edit.verts, edges: edit.edges, faces: edit.faces, selection: edit.select });
const byName = name => fixture.cases.find(entry => entry.name === name);

function apply(mesh, entry, params = entry.params) {
  switch (entry.operator) {
    case 'mesh.split': return split(mesh);
    case 'mesh.edge_split': return edgeSplit(mesh, params);
    case 'mesh.bisect': return bisect(mesh, params);
    case 'mesh.poke': return poke(mesh, params);
    case 'mesh.symmetrize': return symmetrize(mesh, params);
    case 'mesh.vertices_smooth': return verticesSmooth(mesh, params);
    case 'mesh.duplicate': return duplicate(mesh);
    default: assert.fail('Unknown cut operator: ' + entry.operator);
  }
}

for (const entry of fixture.cases) {
  test(`${entry.name} matches Blender 5.3`, () => {
    const base = build(entry.before), snapshot = toEdit(base);
    const result = apply(base, entry);
    const comparison = compareEdit(toEdit(result), expected(entry.after), { tol: 1e-4 });
    assert.ok(comparison.ok, `${entry.name}: ${comparison.reason}`);
    assert.deepEqual(toEdit(base), snapshot, 'operator mutated its input');
  });
}

test('rip on a grid vertex moves the face sector toward the chosen side', () => {
  const verts = [[-1,-1,0],[0,-1,0],[1,-1,0],[-1,0,0],[0,0,0],[1,0,0],[-1,1,0],[0,1,0],[1,1,0]];
  const faces = [[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]];
  const base = fromEdit({ verts, edges: [], faces });
  base.selection.verts.add(4);
  const expectedEdit = toEdit(fromEdit({ verts: [...verts,[0.25,0,0]], edges: [],
    faces: [faces[0], [1,2,5,9], faces[2], faces[3]], selection: { verts: [9], edges: [], faces: [] } }));
  const out = rip(base, { side: [1,0,0], distance: 0.25 });
  const result = compareEdit(toEdit(out), expectedEdit, { tol: 1e-4 });
  assert.ok(result.ok, result.reason);
  assert.equal(compareEdit(toEdit(rip(base, { side: [-1,0,0], distance: 0.25 })), expectedEdit, { tol: 1e-4 }).ok, false);
});

test('rip on a grid edge offsets the detached edge toward the requested side', () => {
  const verts = [[-1,-1,0],[0,-1,0],[1,-1,0],[-1,0,0],[0,0,0],[1,0,0],[-1,1,0],[0,1,0],[1,1,0]];
  const faces = [[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]];
  const base = fromEdit({ verts, edges: [], faces });
  const edge = base.edgeBetween(3, 4); base.selection.edges.add(edge);
  base.selection.verts.add(3); base.selection.verts.add(4);
  const target = fromEdit({ verts: [...verts,[-1,0.2,0],[0,0.2,0]], edges: [],
    faces: [faces[0], faces[1], [9,10,7,6], faces[3]] });
  target.selection = { verts: new Set([9,10]), edges: new Set([target.edgeBetween(9,10)]), faces: new Set() };
  const expectedEdit = toEdit(target);
  const result = compareEdit(toEdit(rip(base, { side: [0,1,0], distance: 0.2 })), expectedEdit, { tol: 1e-4 });
  assert.ok(result.ok, result.reason);
});

test('split negative control: cleared selection does not split the grid face', () => {
  const entry = byName('split-selected-face-grid'), base = build(entry.before);
  base.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  assert.equal(compareEdit(toEdit(split(base)), expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('edge split negative control: VERT mode differs from selected EDGE mode', () => {
  const entry = byName('edge-split-edge-grid');
  assert.equal(compareEdit(toEdit(edgeSplit(build(entry.before), { type: 'VERT' })), expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('bisect negative control: cutting the opposite half leaves a mismatch', () => {
  const entry = byName('bisect-cube-clear-outer-fill');
  const wrong = { ...entry.params, clear_inner: true, clear_outer: false };
  assert.equal(compareEdit(toEdit(bisect(build(entry.before), wrong)), expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('poke negative control: BOUNDS center differs from weighted center', () => {
  const entry = byName('poke-0-median_weighted');
  assert.equal(compareEdit(toEdit(poke(build(entry.before), { ...entry.params, center_mode: 'BOUNDS' })),
    expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('symmetrize negative control: opposite source direction preserves the wrong asymmetry', () => {
  const entry = byName('symmetrize-negative-x-asymmetric');
  assert.equal(compareEdit(toEdit(symmetrize(build(entry.before), { direction: 'POSITIVE_X' })),
    expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('smooth negative control: zero factor leaves the selected vertex unchanged', () => {
  const entry = byName('smooth-center-repeat-1');
  assert.equal(compareEdit(toEdit(verticesSmooth(build(entry.before), { ...entry.params, factor: 0 })),
    expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('duplicate negative control: cleared selection adds no copy', () => {
  const entry = byName('duplicate-selected-face-grid'), base = build(entry.before);
  base.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  assert.equal(compareEdit(toEdit(duplicate(base)), expected(entry.after), { tol: 1e-4 }).ok, false);
});

test('cut operators are registered with Blender 5.3 redo defaults', () => {
  assert.equal(invoke('mesh.split'), null);
  assert.equal(invoke('mesh.duplicate')['redo.mesh.duplicate.mode'], 1);
  assert.equal(invoke('mesh.rip')['redo.mesh.rip.use_fill'], false);
  assert.equal(invoke('mesh.edge_split')['redo.mesh.edge_split.type'], 'EDGE');
  assert.equal(invoke('mesh.poke')['redo.mesh.poke.center_mode'], 'MEDIAN_WEIGHTED');
  assert.equal(invoke('mesh.symmetrize')['redo.mesh.symmetrize.direction'], 'NEGATIVE_X');
  assert.equal(invoke('mesh.vertices_smooth')['redo.mesh.vertices_smooth.factor'], 0);
});
