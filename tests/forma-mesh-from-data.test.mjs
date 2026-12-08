import assert from 'node:assert/strict';
import test from 'node:test';
import { FormaCommandError, FormaEngine, FormaParameterError } from '../learn/src/forma/index.js';
import { diagnose, formatDiagnosis } from '../learn/src/forma-agent/diagnose.js';
import { cube } from '../learn/src/primitives.js';

const command = 'forma.mesh_from_data';
const triangle = { vertices: [[0, 0, 0], [0.025, 0, 0], [0, 0, 0.025]], faces: [[0, 1, 2]] };

test('mesh_from_data describes its inputs and creates an editable XZ triangle', () => {
  const engine = new FormaEngine();
  const descriptor = engine.describeCommand(command);
  assert.equal(descriptor.mode, 'OBJECT');
  const params = Object.fromEntries(descriptor.params.map(param => [param.id, param]));
  assert.equal(params.vertices.unit, 'LENGTH');
  assert.equal(params.location.unit, 'LENGTH');
  assert.equal(params.rotation.unit, 'ROTATION');

  engine.execute(command, { ...triangle, name: 'Profile', edges: [[1, 0]] });
  assert.deepEqual(engine.snapshot().selected, ['Profile']);
  const profile = engine.evaluatedMesh('Profile');
  assert.deepEqual([...profile.positions], triangle.vertices.flat());
  assert.deepEqual([...profile.faceOffsets], [0, 3]);
  assert.deepEqual([...profile.faceIndices], triangle.faces[0]);
  assert.equal(profile.edgePairs.length / 2, 3);

  engine.execute('object.mode_set', { mode: 'EDIT' });
  assert.deepEqual(engine.editOverlay().faces, [0]);
  assert.throws(() => engine.execute(command, triangle), FormaCommandError);
  engine.execute('mesh.extrude_region_move', { 'TRANSFORM_OT_translate.value': [0, -0.004, 0] });
  assert.equal(engine.snapshot().edit.verts, 6);
  assert.equal(engine.snapshot().edit.faces, 5);
});

test('region move and shrink/fatten extrude a plane into a closed prism with its original face reversed', () => {
  for (const [id, params] of [
    ['mesh.extrude_region_move', { 'TRANSFORM_OT_translate.value': [0, 0, 1] }],
    ['mesh.extrude_region_shrink_fatten', { 'TRANSFORM_OT_shrink_fatten.value': 1 }],
  ]) {
    const engine = new FormaEngine();
    engine.execute('mesh.primitive_plane_add', { size: 2 });
    engine.execute('object.mode_set', { mode: 'EDIT' });
    const [baseFace] = engine.state.objects[0].mesh.faces;
    engine.execute(id, params);
    const { faces, selection } = engine.state.objects[0].mesh;
    assert.deepEqual(faces[0], [baseFace[0], ...baseFace.slice(1).reverse()], id);
    assert.deepEqual(selection.faces, [1], id);
    const report = diagnose(engine.evaluatedMesh('Plane'));
    assert.deepEqual([report.verts, report.edges, report.faces], [8, 12, 6], id);
    assert.equal(report.solid, true, id);
    assert.equal(report.volume, 4, id);
  }
});

test('extruding adjacent cube faces replaces the selected region without an internal base', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add');
  engine.execute('object.mode_set', { mode: 'EDIT' });
  engine.execute('mesh.select_mode', { type: 'FACE' });
  engine.execute('forma.select', { domain: 'FACE', ids: [1, 5], operation: 'SET' });
  engine.execute('mesh.extrude_region_move', { 'TRANSFORM_OT_translate.value': [0, 1, 1] });
  const report = diagnose(engine.evaluatedMesh('Cube'));
  assert.deepEqual([report.verts, report.edges, report.faces], [14, 24, 12]);
  assert.equal(report.watertight, true);
});

test('mesh_from_data creates a watertight genus-zero cube from flat coordinates', () => {
  const engine = new FormaEngine();
  const { verts, faces } = cube({ size: 2 });
  engine.execute(command, { vertices: verts.flat(), faces });
  const diagnosis = diagnose(engine.evaluatedMesh('Mesh'));
  assert.deepEqual([diagnosis.verts, diagnosis.edges, diagnosis.faces], [8, 12, 6]);
  assert.equal(diagnosis.watertight, true);
  assert.equal(diagnosis.genus, 0);
  assert.match(formatDiagnosis('Mesh', diagnosis), /WT=ok .* g=0/);
});

test('mesh_from_data preserves a transformed loose-edge profile through history and persistence', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add');
  const before = engine.saveDesign();
  engine.execute(command, {
    vertices: [[0, 0, 0], [1, 0, 0], [1, 0, 1]], faces: [], edges: [[0, 1], [1, 2]],
    name: 'Cube', location: [2, 3, 4], rotation: [0, 0, Math.PI / 2],
  });
  const name = 'Cube.001';
  const mesh = engine.evaluatedMesh(name);
  assert.deepEqual([...mesh.edgePairs], [0, 1, 1, 2]);
  assert.deepEqual([...mesh.faceOffsets], [0]);
  assert.deepEqual(Array.from(mesh.positions, Math.round), [2, 3, 4, 2, 4, 4, 2, 4, 5]);
  assert.equal(engine.snapshot().active, name);
  assert.deepEqual(engine.snapshot().selected, [name]);
  assert.equal(engine.snapshot().history.lastCommand.id, command);
  const saved = engine.saveDesign();
  assert.ok(engine.undo());
  assert.equal(engine.saveDesign(), before);
  assert.ok(engine.redo());
  assert.equal(engine.saveDesign(), saved);

  const loaded = new FormaEngine();
  loaded.loadDesign(saved);
  assert.deepEqual(loaded.evaluatedMesh(name), mesh);
  assert.equal(loaded.snapshot().active, name);
  assert.deepEqual(loaded.snapshot().selected, [name]);
  assert.equal(loaded.saveDesign(), saved);
});

test('mesh_from_data validates topology and coordinates atomically in execute and redoLast', () => {
  const engine = new FormaEngine();
  engine.execute(command, triangle);
  const before = engine.saveDesign();
  const snapshot = engine.snapshot();
  const expectError = (run, paramId, reason) => {
    assert.throws(run, { name: FormaParameterError.name, commandId: command, paramId, reason });
    assert.equal(engine.saveDesign(), before);
    assert.deepEqual(engine.snapshot(), snapshot);
  };
  for (const [paramId, value, reason] of [
    ['vertices', [0, 0], 'wrong-type'],
    ['vertices', [0, Infinity, 0], 'wrong-type'],
    ['vertices', [[0, NaN, 0]], 'wrong-type'],
    ['vertices', [[0, 0]], 'wrong-type'],
    ['vertices', [[0, 0, 0], 1, 2], 'wrong-type'],
    ['faces', [[0, 1]], 'too-few-vertices'],
    ['faces', [[0, 1, 2, 1]], 'repeated-vertex'],
    ['faces', [[0, 1, 3]], 'index-out-of-range'],
    ['faces', [[-1, 1, 2]], 'index-out-of-range'],
    ['faces', [[0, 1, 1.5]], 'wrong-type'],
    ['edges', [[0]], 'wrong-type'],
    ['edges', [[1, 1]], 'repeated-vertex'],
    ['edges', [[0, 3]], 'index-out-of-range'],
    ['location', [0, Infinity, 0], 'wrong-type'],
    ['rotation', [0, 0, NaN], 'wrong-type'],
  ]) {
    const params = { [paramId]: value };
    expectError(() => engine.execute(command, { ...triangle, ...params }), paramId, reason);
    expectError(() => engine.redoLast(params), paramId, reason);
  }
  expectError(() => engine.execute(command, { faces: [] }), 'vertices', 'required');
  expectError(() => engine.execute(command, { vertices: [] }), 'faces', 'required');
  engine.redoLast({ name: 'Adjusted' });
  assert.deepEqual(engine.snapshot().objects.map(object => object.name), ['Adjusted']);
});

function cubeWithArray() {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add', { size: 2 });
  engine.execute('object.modifier_add', { type: 'ARRAY', settings: { count: 3 } });
  return engine;
}

function xBounds(engine) {
  const { min, max } = diagnose(engine.evaluatedMesh('Cube')).bbox;
  return [min[0], max[0]];
}

test('ARRAY supports a constant step and adds it to the relative step when both are enabled', () => {
  const engine = cubeWithArray();
  const set = (property, value) =>
    engine.execute('object.modifier_set_property', { modifier: 'Array', property, value });
  set('use_relative_offset', false);
  set('use_constant_offset', true);
  // Blender's default constant step is (1, 0, 0) m.
  assert.deepEqual(xBounds(engine), [-1, 3]);
  set('constant_offset_displace', [3, 0, 0]);
  assert.deepEqual(xBounds(engine), [-1, 7]);
  assert.ok(engine.undo());
  assert.deepEqual(xBounds(engine), [-1, 3]);
  assert.ok(engine.redo());
  assert.deepEqual(xBounds(engine), [-1, 7]);
  set('use_relative_offset', true);
  assert.deepEqual(xBounds(engine), [-1, 11]);
  set('relative_offset_displace', [0.5, 0, 0]);
  assert.deepEqual(xBounds(engine), [-1, 9]);
  const loaded = new FormaEngine();
  loaded.loadDesign(engine.saveDesign());
  assert.deepEqual(xBounds(loaded), [-1, 9]);
});

test('ARRAY describes its offsets and preserves relative-only geometry from old projects', () => {
  const engine = cubeWithArray();
  const descriptors = new Map(engine.describeModifier('ARRAY').map(param => [param.id, param]));
  for (const [id, type, unit, value] of [
    ['use_relative_offset', 'boolean', 'NONE', true],
    ['relative_offset_displace', 'vector', 'NONE', [1, 0, 0]],
    ['use_constant_offset', 'boolean', 'NONE', false],
    ['constant_offset_displace', 'vector', 'LENGTH', [1, 0, 0]],
  ]) {
    const param = descriptors.get(id);
    assert.ok(param && !param.hidden, id);
    assert.deepEqual([param.type, param.unit, param.default], [type, unit, value]);
    if (type === 'vector') assert.equal(param.size, 3);
  }

  engine.execute('object.modifier_set_property', {
    modifier: 'Array', property: 'relative_offset_displace', value: [1.5, -0.5, 0.25],
  });
  const project = JSON.parse(engine.saveDesign());
  const [modifier] = project.scene.objects[0].modifiers;
  delete modifier.use_relative_offset;
  delete modifier.use_constant_offset;
  delete modifier.constant_offset_displace;
  const legacy = new FormaEngine();
  legacy.loadDesign(JSON.stringify(project));
  assert.deepEqual(legacy.evaluatedMesh('Cube'), engine.evaluatedMesh('Cube'));
  assert.deepEqual(xBounds(legacy), [-1, 7]);
});
