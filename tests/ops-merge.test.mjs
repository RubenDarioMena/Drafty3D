import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { knifeCut } from '../learn/src/ops/knife.js';
import { invoke } from '../learn/src/operators.js';
import { deleteGeometry, edgeFaceAdd, merge, regionToLoop, selectAll } from '../learn/src/ops/merge.js';

function replay(mesh, step, selectMode) {
  if (step.id === 'mesh.select_mode.face') return mesh; // The initial mesh is fully selected.
  if (step.action === 'knife') return knifeCut(mesh, { points: step.knife.points, view: step.camera });
  if (step.action === 'tap') {
    const edit = toEdit(mesh);
    const centers = edit.faces.map(c => [0, 1, 2].map(i =>
      c.reduce((sum, v) => sum + edit.verts[v][i], 0) / c.length));
    const distances = centers.map(p => Math.hypot(...p.map((x, i) => x - step.value[i])));
    const face = [...mesh.faces.keys()][distances.indexOf(Math.min(...distances))];
    const result = selectAll(mesh, { action: 'DESELECT' });
    const cycle = result.faces.get(face);
    result.selection.faces.add(face);
    for (const [i, v] of cycle.entries()) {
      result.selection.verts.add(v);
      result.selection.edges.add(result.edgeBetween(v, cycle[(i + 1) % cycle.length]));
    }
    return result;
  }
  const params = invoke(step.operator);
  switch (step.operator) {
    case 'mesh.knife_tool': return knifeCut(mesh, { confirmed: false });
    case 'mesh.merge': return merge(mesh, { type: params['redo.mesh.merge.type'], selectMode });
    case 'mesh.delete':
      assert.equal(step.path.at(-1), 'menu.edit_mesh_delete.faces');
      return deleteGeometry(mesh, { type: 'FACE' });
    case 'mesh.select_all':
      assert.equal(step.path.at(-1), 'menu.select_edit_mesh.all');
      return selectAll(mesh);
    case 'mesh.select_boundary_loop_multi':
      return regionToLoop(mesh, { extend: params['redo.mesh.select_boundary_loop_multi.extend'] });
    case 'mesh.edge_face_add': return edgeFaceAdd(mesh);
    default: assert.fail(step.operator);
  }
}

for (const lesson of ['cut-and-join', 'cut-and-patch']) {
  const url = new URL('../learn/public/examples/modeling/' + lesson + '/timeline.json', import.meta.url);
  const { steps } = JSON.parse(await readFile(url, 'utf8'));
  const transform = steps[0].after.scene.objects.find(o => o.name === steps[0].edit.object);
  const editAt = i => steps.slice(0, i + 1).findLast(step => step.edit).edit;
  const expected = i => ({ ...editAt(i), selection: steps[i].after.selection });
  const selectMode = steps[1].value;
  for (const chained of [false, true]) {
    test(lesson + (chained ? ' chained' : ' isolated') + ' merge and post-Knife repair', () => {
      let mesh = fromEdit(expected(0), transform);
      for (let i = 1; i <= 10; i++) {
        if (!chained) mesh = fromEdit(expected(i - 1), transform);
        const before = toEdit(mesh);
        const out = replay(mesh, steps[i], selectMode);
        const result = compareEdit(toEdit(out), expected(i));
        assert.ok(result.ok, steps[i].id + ' ' + result.reason);
        assert.deepEqual(toEdit(mesh), before);
        mesh = out;
      }
    });
  }
}

const strip = () => fromEdit({ verts: [[0,0,0], [1,0,0], [1,1,0], [0,1,0], [2,0,0], [2,1,0]],
  faces: [[0,1,2,3], [1,4,5,2]], edges: [] });

test('region boundary excludes the shared edge and can replace or extend selection', () => {
  const mesh = selectAll(strip());
  const boundary = regionToLoop(mesh);
  assert.equal(boundary.selection.edges.size, 6);
  assert.ok(!boundary.selection.edges.has(mesh.edgeBetween(1, 2)));
  assert.equal(boundary.selection.faces.size, 0);
  assert.deepEqual(regionToLoop(mesh, { extend: true }).selection, mesh.selection);
});

test('delete removes only incident geometry and preserves unrelated loose elements', () => {
  for (const [type, counts] of [['FACE', [6,5,1]], ['EDGE', [8,7,0]], ['VERT', [7,5,0]]]) {
    const mesh = strip();
    mesh.addEdge(mesh.addVert([5,0,0]), mesh.addVert([6,0,0]));
    mesh.selection.faces.add(0);
    mesh.selection.edges.add(mesh.edgeBetween(1, 2));
    mesh.selection.verts.add(1);
    const out = deleteGeometry(mesh, { type });
    assert.deepEqual([out.verts.size, out.edges.size, out.faces.size], counts, type);
  }
});

test('merge destinations follow selection history and world cursor coordinates', () => {
  const mesh = strip();
  mesh.transform = { location: [2,0,0] };
  mesh.selection.verts = new Set([3,0]);
  for (const [type, expected] of [['FIRST', [2,1,0]], ['LAST', [2,0,0]],
    ['CENTER', [2,0.5,0]], ['CURSOR', [4,0,0]]]) {
    const edit = toEdit(merge(mesh, { type, cursor: [4,0,0] }));
    assert.deepEqual(edit.verts[edit.selection.verts[0]], expected);
    assert.deepEqual(edit.faces.map(c => c.length).sort(), [3,4]);
  }
});

test('two selected vertices create a reusable loose edge', () => {
  const mesh = strip();
  mesh.selection.verts = new Set([0, 5]);
  const out = edgeFaceAdd(mesh);
  assert.deepEqual(out.selection.edges, new Set([out.edgeBetween(0, 5)]));
  assert.equal(edgeFaceAdd(out).edges.size, mesh.edges.size + 1);
});

test('loose vertices form a polygon independently of selection order', () => {
  const mesh = fromEdit({ verts: [[0,0,0], [0,1,1], [0,1,0], [0,0,1]], edges: [], faces: [] });
  const out = edgeFaceAdd(selectAll(mesh));
  assert.equal(out.selection.faces.size, 1);
  assert.equal(out.selection.edges.size, 4);
  assert.equal(out.edgeBetween(0, 1), undefined);
  assert.equal(out.edgeBetween(2, 3), undefined);
});
