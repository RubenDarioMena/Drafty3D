import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/engine.js';

const cases = JSON.parse(readFileSync(new URL('./fixtures/transform-select-uv-operators-blender.json', import.meta.url)));
const ids = new Set(new FormaEngine().listCommands().map(command => command.id));
const float32Tolerance = Number(process.env.FORMA_FIXTURE_FLOAT32_TOLERANCE ?? 2 ** -25);

test('mesh/transform/uv Blender target IDs are registered', () => {
  const commands = new Map(new FormaEngine().listCommands().map(command => [command.id, command]));
  for (const item of cases) {
    const command = commands.get(item.operator);
    assert.ok(ids.has(item.operator), `missing Forma command ${item.operator}`);
    assert.ok(command.params.every(parameter => Object.hasOwn(parameter, 'default')),
      `${item.operator} has a parameter without a default`);
    const expectedMode = item.operator.startsWith('transform.') ? ['OBJECT', 'EDIT']
      : item.operator.startsWith('mesh.primitive_') ? 'OBJECT' : 'EDIT';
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
  const label = `${item.operator} / Blender 5.3 (${item.status})`;
  const run = () => {
    const objects = item.before ? [{ name: 'Model', mesh: item.before,
      location: item.before.location, rotation: item.before.rotation, scale: item.before.scale }] : [];
    const engine = new FormaEngine({ objects, active: objects.length ? 'Model' : null,
      selected: objects.length ? ['Model'] : [], mode: item.mode, selectMode: item.selectMode });
    if (item.beforeOrientation) {
      engine.state.transformOrientation = item.beforeOrientation.type;
      engine.state.transformOrientations = item.beforeOrientation.customName
        ? { [item.beforeOrientation.customName]: {} } : {};
    }
    engine.execute(item.operator, item.params);
    if (item.afterOrientation) {
      assert.equal(engine.state.transformOrientation, item.afterOrientation.type, 'active transform orientation');
      assert.deepEqual(Object.keys(engine.state.transformOrientations ?? {}).sort(),
        item.afterOrientation.customName ? [item.afterOrientation.customName] : [], 'custom transform orientations');
    }
    if (!objects.length) {
      assert.equal(engine.state.objects.length, item.after ? 1 : 0);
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
    if (item.after.uv) {
      assert.equal(result.uv.length, item.after.uv.length, 'UV face count');
      result.uv.forEach((face, faceIndex) => {
        assert.equal(face.length, item.after.uv[faceIndex].length, `UV corner count for face ${faceIndex}`);
        face.forEach((uv, corner) => points(uv, item.after.uv[faceIndex][corner], 1));
      });
    }
    for (const field of ['uvSelection', 'uvEdgeSelection']) {
      if (item.after[field]) assert.deepEqual(result[field], item.after[field], field);
    }
    if (item.after.uvFaceSelection) assert.deepEqual(result.uvFaceSelection, item.after.uvFaceSelection, 'uvFaceSelection');
    if (item.after.uvHidden) assert.deepEqual(result.uvHidden ?? item.after.uvHidden.map(flags => flags.map(() => false)), item.after.uvHidden, 'uvHidden');
    if (item.after.customNormalData) assert.deepEqual(result.customNormalData, item.after.customNormalData, 'custom normal data');
    if (item.after.uvSelectMode && item.operator === 'uv.select_mode') {
      assert.equal(engine.state.uvSelectMode, item.after.uvSelectMode, 'UV selection mode');
    }
    if (Object.keys(item.after.attributes ?? {}).length) {
      assert.deepEqual(result.attributes, item.after.attributes, 'mesh attributes');
    }
    for (const field of ['edgeCreases', 'edgeBevelWeights', 'vertexCreases']) {
      if (item.after[field]) {
        assert.equal(result[field].length, item.after[field].length, field);
        result[field].forEach((value, index) => points([value], [item.after[field][index]], 1));
      }
    }
    if (item.after.sharpEdges) {
      assert.deepEqual(result.sharpEdges?.map(edge => [...edge].sort((a, b) => a - b)),
        item.after.sharpEdges.map(edge => [...edge].sort((a, b) => a - b)), 'sharp edges');
    }
    if (item.after.skinVertices) {
      assert.equal(result.skinVertices.length, item.after.skinVertices.length, 'skin vertex count');
      result.skinVertices.forEach((vertex, index) => {
        assert.deepEqual({ root: vertex.root, loose: vertex.loose },
          { root: item.after.skinVertices[index].root, loose: item.after.skinVertices[index].loose }, 'skin flags');
        points(vertex.radius, item.after.skinVertices[index].radius, 1);
      });
    }
    for (const [name, expected] of Object.entries(item.after.colorAttributes ?? {})) {
      const actual = result.colorAttributes?.[name];
      assert.ok(actual, `Forma keeps color attribute ${name}`);
      assert.equal(actual.domain, expected.domain);
      assert.equal(actual.dataType, expected.dataType);
      assert.equal(actual.values.length, expected.values.length);
      actual.values.forEach((face, faceIndex) => {
        assert.equal(face.length, expected.values[faceIndex].length);
        face.forEach((color, corner) => points(color, expected.values[faceIndex][corner], 1));
      });
    }
    const object = engine.state.objects.find(value => value.name === 'Model');
    for (const field of ['location', 'rotation', 'scale']) points(object[field], item.after[field],
      Math.max(1, ...item.after[field].map(Math.abs)));
  };
  if (item.todo_stage) test.todo(`${label} / TODO: ${item.todo_stage}`);
  else test(label, run);
}
