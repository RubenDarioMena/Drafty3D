import test from 'node:test';
import assert from 'node:assert/strict';
import { FormaEngine } from '../learn/src/forma/index.js';
import { fromEdit, Mesh } from '../learn/src/mesh.js';
import { grid } from '../learn/src/primitives.js';
import { clipNgon, clipQuadCorners } from '../learn/src/modifiers/polyfill.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';

function gridEngine(modifiers = []) {
  return new FormaEngine({ objects: [{ name: 'Grid', mesh: grid({ x_subdivisions: 24, y_subdivisions: 24 }), modifiers }],
    active: 'Grid', selected: ['Grid'] });
}

test('object transforms never read the mesh payload on the warm display path', () => {
  for (const modifiers of [[], [{ type: 'MIRROR', name: 'Mirror' }]]) {
    const engine = gridEngine(modifiers);
    const [display] = engine.meshes();
    const mesh = engine.state.objects[0].mesh;
    let reads = 0;
    for (const key of ['verts', 'edges', 'faces']) {
      const payload = mesh[key];
      Object.defineProperty(mesh, key, { get() { reads++; return payload; }, enumerable: true });
    }

    const events = [];
    engine.onChange(event => events.push([...event.changes].sort()));
    const translate = value => engine.execute('transform.translate', { value });
    translate([1, 2, 3]);
    assert.deepEqual(engine.meshes()[0].location, [1, 2, 3]);
    assert.equal(engine.snapshot().history.canUndo, true);
    engine.redoLast({ value: [4, 5, 6] });
    assert.deepEqual(engine.meshes()[0].location, [4, 5, 6]);
    assert.equal(engine.undo(), true);
    assert.deepEqual(engine.meshes()[0].location, [0, 0, 0]);
    assert.equal(engine.redo(), true);
    assert.deepEqual(engine.meshes()[0].location, [4, 5, 6]);

    assert.equal(reads, 0);
    assert.equal(engine.state.objects[0].mesh, mesh);
    assert.equal(engine.meshes()[0].positions, display.positions);
    assert.equal(engine.meshes()[0].normals, display.normals);
    assert.equal(engine.meshes()[0].indices, display.indices);
    assert.deepEqual(events, Array.from({ length: 4 }, () => ['history', 'transform']));
  }
});

test('the returned command state is detached and describes that command even when read later', () => {
  const engine = gridEngine();
  const result = engine.execute('transform.translate', { value: [1, 0, 0] });
  engine.execute('transform.translate', { value: [2, 0, 0] });
  const { state } = result;
  assert.deepEqual(state.objects[0].location, [1, 0, 0]);
  assert.equal(result.state, state);
  state.objects[0].mesh.verts[0][0] = 42;
  assert.equal(engine.state.objects[0].mesh.verts[0][0], -1);
});

test('translating a whole Edit Mode selection reuses topology and updates only coordinates', t => {
  const engine = gridEngine();
  engine.execute('object.mode_set', { mode: 'EDIT' });
  engine.selectAll();
  const before = engine.state.objects[0].mesh;
  assert.equal(before.selection.verts.length, before.verts.length);
  const addEdge = t.mock.method(Mesh.prototype, '_addEdge');

  engine.execute('transform.translate', { value: [0, 0, 1] });
  const after = engine.state.objects[0].mesh;
  assert.equal(addEdge.mock.callCount(), 0);
  for (const field of ['edges', 'faces', 'selection']) assert.equal(after[field], before[field]);
  assert.ok(after.verts.every(point => point[2] === 1));
  assert.equal(engine.undo(), true);
  assert.equal(engine.state.objects[0].mesh.verts, before.verts);
});

test('flat unmodified display builds no edge connectivity and a later modifier gets a complete base', t => {
  const engine = gridEngine();
  const addEdge = t.mock.method(Mesh.prototype, '_addEdge');
  const [unmodified] = engine.meshes();
  assert.equal(addEdge.mock.callCount(), 0);
  t.mock.restoreAll();

  engine.execute('object.modifier_add', { type: 'SUBSURF' });
  const [modified] = engine.meshes();
  assert.ok(modified.positions.length > unmodified.positions.length);
  assert.deepEqual(modified, new FormaEngine(engine.document).meshes()[0]);
  engine.undo();
  assert.deepEqual(engine.meshes()[0], unmodified);
});

test('quad display tessellation emits the same corner order as general polygon clipping', () => {
  const scratch = { rounded: Array.from({ length: 4 }, () => [0, 0, 0]),
    projected: Array.from({ length: 4 }, () => [0, 0]), turns: [0, 0, 0, 0] };
  const corners = [0, 1, 2, 3];
  const output = new Array(6);
  const cases = [
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    [[0, 0, 0], [2, 0, 0], [0.5, 0.5, 0], [0, 2, 0]],
    [[0, 0, 0], [2, 0, 0], [2, 2, 1], [0, 2, 0]],
    [[0, 0, 0], [2, 2, 0], [2, 0, 0], [0, 2, 0]],
    [[0, 0, 0], [0, 0, 0], [1, 1, 0], [2, 2, 0]],
  ];
  for (const points of cases) {
    for (const winding of [points, points.slice().reverse()]) {
      for (let offset = 0; offset < 4; offset++) {
        const cycle = winding.slice(offset).concat(winding.slice(0, offset));
        assert.deepEqual(clipQuadCorners(cycle, output, scratch), clipNgon(corners, cycle).flat());
      }
    }
  }
});

test('display modifier stages preserve exact geometry through topology consumers', () => {
  const edit = grid({ x_subdivisions: 3, y_subdivisions: 4 });
  edit.edges.push([0, edit.verts.length]);
  edit.verts.push([0.1, 1.3, 0.8]);
  const settings = [
    ['SUBSURF', { levels: 1 }], ['MIRROR', { axis_y: true }], ['BEVEL', { amount: 0.1 }],
  ];
  const stack = new ModifierStack(fromEdit(edit));
  for (const [type, params] of settings) stack.add(type, params);
  const full = stack.evaluate();
  const display = stack.evaluate({ displayOnly: true, consumeBase: true });
  for (const key of ['verts', 'edges', 'faces', 'vertexEdges', 'edgeFaces', 'materialIndices', 'smoothFaces']) {
    assert.deepEqual(display[key], full[key], key);
  }
});
