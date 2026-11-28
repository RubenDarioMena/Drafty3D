import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import {
  flushSelection,
  regionToLoop,
  selectEdgeLoopMulti,
  selectEdgeRingMulti,
  selectInvert,
  selectLess,
  selectLinked,
  selectMore,
} from '../learn/src/ops/select.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/selection-ops-blender.json', import.meta.url), 'utf8'));

function build(edit) {
  const mesh = fromEdit({ verts: edit.verts, edges: edit.edges, faces: edit.faces });
  applySelection(mesh, edit.select);
  return mesh;
}

function selection(mesh, value) {
  return Object.fromEntries(['verts', 'edges', 'faces'].map(kind => {
    const index = new Map(mesh.indexMap[kind].map((id, i) => [id, i]));
    return [kind, [...value[kind]].map(id => index.get(id)).sort((a, b) => a - b)];
  }));
}

function assertMatches(actual, expected, label) {
  for (const kind of ['verts', 'edges', 'faces']) {
    assert.deepEqual([...actual[kind]].sort((a, b) => a - b), [...expected[kind]].sort((a, b) => a - b), `${label}: ${kind}`);
  }
}

function apply(mesh, entry, params = entry.params) {
  switch (entry.operator) {
    case 'mesh.select_edge_loop_multi': return selectEdgeLoopMulti(mesh, entry.selectMode);
    case 'mesh.select_edge_ring_multi': return selectEdgeRingMulti(mesh, entry.selectMode);
    case 'mesh.select_more': return selectMore(mesh, entry.selectMode, params);
    case 'mesh.select_less': return selectLess(mesh, entry.selectMode, params);
    case 'mesh.select_linked': return selectLinked(mesh, entry.selectMode);
    case 'mesh.region_to_loop': return regionToLoop(mesh, entry.selectMode);
    case 'mesh.select_all': return selectInvert(mesh, entry.selectMode);
    default: assert.fail('Unknown selection operator: ' + entry.operator);
  }
}

for (const entry of fixture.cases) {
  test(`${entry.name} matches Blender 5.3`, () => {
    const base = build(entry.before);
    const snapshot = toEdit(base);
    const result = apply(base, entry);
    assertMatches(selection(base, result), entry.afterSelect, entry.name);
    assert.deepEqual(toEdit(base), snapshot, 'selection operator mutated its input');
  });
}

const byName = name => fixture.cases.find(entry => entry.name === name);
const mismatches = (entry, mesh, result) => {
  try {
    assertMatches(selection(mesh, result), entry.afterSelect, entry.name);
    return false;
  } catch {
    return true;
  }
};

test('edge loop negative control: ring traversal differs', () => {
  const entry = byName('loop-grid-edge');
  const base = build(entry.before);
  assert.ok(mismatches(entry, base, selectEdgeRingMulti(base, entry.selectMode)));
});

test('edge ring negative control: loop traversal differs', () => {
  const entry = byName('ring-grid-edge');
  const base = build(entry.before);
  assert.ok(mismatches(entry, base, selectEdgeLoopMulti(base, entry.selectMode)));
});

test('select more negative control: flipping use_face_step differs', () => {
  const entry = byName('more-grid-vert');
  const base = build(entry.before);
  assert.ok(mismatches(entry, base, selectMore(base, entry.selectMode, { use_face_step: false })));
});

test('select less negative control: cleared selection yields a mismatch', () => {
  const entry = byName('less-grid-faces');
  const base = build(entry.before);
  base.selection.faces.clear();
  assert.ok(mismatches(entry, base, selectLess(base, entry.selectMode, entry.params)));
});

test('select linked negative control: cleared seed yields a mismatch', () => {
  const entry = byName('linked-two-cubes');
  const base = build(entry.before);
  base.selection.verts.clear();
  assert.ok(mismatches(entry, base, selectLinked(base, entry.selectMode)));
});

test('region to loop negative control: cleared faces yield a mismatch', () => {
  const entry = byName('region-to-loop-grid');
  const base = build(entry.before);
  base.selection.faces.clear();
  assert.ok(mismatches(entry, base, regionToLoop(base, entry.selectMode)));
});

test('select invert negative control: a no-op flush leaves a mismatch', () => {
  const entry = byName('invert-cube-faces');
  const base = build(entry.before);
  assert.ok(mismatches(entry, base, flushSelection(base, base.selection, entry.selectMode)));
});

test('flushSelection negative control: vertex flushing does not add edge endpoints', () => {
  const entry = byName('loop-grid-edge');
  const base = build(entry.before);
  const result = flushSelection(base, { verts: new Set(), edges: new Set(base.selection.edges), faces: new Set() }, 'VERT');
  assert.ok(mismatches(entry, base, result));
});
