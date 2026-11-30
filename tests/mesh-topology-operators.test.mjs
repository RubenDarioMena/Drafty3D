import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/engine.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const cases = JSON.parse(readFileSync(new URL('./fixtures/mesh-topology-operators-blender.json', import.meta.url)));
const commands = new Map(new FormaEngine().listCommands().map(command => [command.id, command]));
const float32Tolerance = Number(process.env.FORMA_FIXTURE_FLOAT32_TOLERANCE ?? 2 ** -21);

test('mesh topology Blender target IDs are registered', () => {
  for (const item of cases) {
    assert.equal(item.status, 'FINISHED', `${item.operator} has a real Blender reference`);
    assert.ok(item.after, `${item.operator} has an after snapshot`);
    const command = commands.get(item.operator);
    assert.ok(command, `missing Forma command ${item.operator}`);
    assert.ok(command.params.every(parameter => Object.hasOwn(parameter, 'default')),
      `${item.operator} has a parameter without a default`);
    const expectedMode = item.operator.startsWith('mesh.primitive_') ? 'OBJECT' : 'EDIT';
    assert.deepEqual(command.mode, expectedMode, `${item.operator} mode`);
  }
});

function points(actual, expected, scale) {
  assert.equal(actual.length, expected.length);
  expected.forEach((value, index) => {
    const tolerance = float32Tolerance * Math.max(scale, Math.abs(value));
    assert.ok(Math.abs(actual[index] - value) <= tolerance,
      `index ${index}: Forma ${actual[index]} vs Blender 5.3 ${value} (±${tolerance})`);
  });
}

for (const item of cases) {
  const label = `${item.operator} / Blender 5.3`;
  const run = () => {
    const objects = item.before ? [{ name: 'Model', mesh: item.before,
      location: item.before.location, rotation: item.before.rotation, scale: item.before.scale }] : [];
    const engine = new FormaEngine({ objects, active: objects.length ? 'Model' : null,
      selected: objects.length ? ['Model'] : [], mode: item.mode, selectMode: item.selectMode });
    engine.execute(item.operator, item.params);
    if (!objects.length) {
      assert.equal(engine.state.objects.length, 1, 'Forma creates the primitive object');
      const result = engine.state.objects[0].mesh;
      assert.ok(result, 'Forma creates a primitive mesh');
      const canonicalEdges = edges => edges.map(edge => [...edge].sort((a, b) => a - b));
      assert.deepEqual(canonicalEdges(result.edges), canonicalEdges(item.after.edges), 'edges');
      assert.deepEqual(result.faces, item.after.faces, 'faces');
      assert.equal(result.verts.length, item.after.verts.length, 'vertex count');
      const scale = Math.max(1, ...item.after.verts.flat().map(Math.abs));
      result.verts.forEach((point, vertex) => points(point, item.after.verts[vertex], scale));
      return;
    }
    const result = engine.state.objects.find(object => object.name === 'Model')?.mesh;
    assert.ok(result, 'Forma keeps the edited mesh object');
    const canonicalEdges = edges => edges.map(edge => [...edge].sort((a, b) => a - b));
    assert.deepEqual(canonicalEdges(result.edges), canonicalEdges(item.after.edges), 'edges');
    assert.deepEqual(result.faces, item.after.faces, 'faces');
    for (const kind of ['verts', 'edges', 'faces']) {
      assert.deepEqual([...result.selection[kind]].sort((a, b) => a - b),
        [...item.after.selection[kind]].sort((a, b) => a - b), `${kind} selection`);
    }
    if (item.after.hidden) assert.deepEqual(result.hidden ?? { verts: [], edges: [], faces: [] }, item.after.hidden, 'hidden geometry');
    assert.equal(result.verts.length, item.after.verts.length, 'vertex count');
    const scale = Math.max(1, ...item.before.verts.flat().map(Math.abs));
    result.verts.forEach((point, vertex) => points(point, item.after.verts[vertex], scale));
    for (const field of ['edgeCreases', 'edgeBevelWeights', 'vertexCreases']) {
      if (item.after[field]) {
        assert.equal(result[field].length, item.after[field].length, field);
        result[field].forEach((value, index) => points([value], [item.after[field][index]], 1));
      }
    }
    for (const field of ['location', 'rotation', 'scale']) {
      const object = engine.state.objects.find(value => value.name === 'Model');
      points(object[field], item.after[field], Math.max(1, ...item.after[field].map(Math.abs)));
    }
  };
  // Blender's own edge/face order varies between runs for these operators; the
  // fixture stores it canonically and the up-to-order test below covers them.
  if (item.nondeterministic_order) continue;
  if (item.todo_stage) test.todo(`${label} · pendiente: ${item.todo_stage}`, run);
  else test(label, run);
}

// These produce Blender's mesh up to element order: same topology, winding and
// coordinates under a vertex bijection. Exact BMesh order stays a todo above.
const sameMeshUpToOrder = new Set(['mesh.extrude_region', 'mesh.extrude_context', 'mesh.extrude_context_move',
  'mesh.loopcut', 'mesh.extrude_repeat', 'mesh.solidify', 'mesh.decimate', 'mesh.offset_edge_loops']);
for (const item of cases.filter(entry => sameMeshUpToOrder.has(entry.operator))) {
  test(`${item.operator} / Blender 5.3 mesh up to element order`, () => {
    const objects = [{ name: 'Model', mesh: item.before,
      location: item.before.location, rotation: item.before.rotation, scale: item.before.scale }];
    const engine = new FormaEngine({ objects, active: 'Model', selected: ['Model'], mode: item.mode, selectMode: item.selectMode });
    engine.execute(item.operator, item.params);
    const mesh = engine.state.objects.find(object => object.name === 'Model').mesh;
    const scale = Math.max(1, ...item.after.verts.flat().map(Math.abs));
    const result = compareEdit({ ...mesh, selection: undefined }, { ...item.after, selection: undefined },
      { tol: float32Tolerance * scale });
    assert.ok(result.ok, result.reason);
  });
}
