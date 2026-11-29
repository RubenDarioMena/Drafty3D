import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Euler, Quaternion } from 'three';
import { FormaEngine } from '../learn/src/forma/engine.js';
import { formaCommands } from '../learn/src/forma/commands.js';
import { Mesh, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { cube } from '../learn/src/primitives.js';
import { maxUVError } from './helpers/mesh-match.mjs';

const readFixture = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const edgeFixture = readFixture('ops-mesh-object-blender.json');
const objectFixture = readFixture('object-ops-blender.json');
const modifierFixture = readFixture('modifiers-more-blender.json');
const uvFixture = readFixture('uv-ops-blender.json');

function engineForFixtureMesh(edit, { mode = 'EDIT', name = 'Fixture' } = {}) {
  return new FormaEngine({ objects: [{ name, mesh: edit }], collections: [], active: name,
    selected: [name], mode, cursor: [0, 0, 0] });
}

const rotation = values => new Quaternion().setFromEuler(new Euler(...values.map(value => value * Math.PI / 180), 'ZYX'));
const edgesFor = mesh => {
  const edges = (mesh.edges ?? []).map(edge => edge.slice());
  const seen = new Set(edges.map(([a, b]) => a < b ? `${a},${b}` : `${b},${a}`));
  for (const face of mesh.faces) face.forEach((a, index) => {
    const b = face[(index + 1) % face.length], key = a < b ? `${a},${b}` : `${b},${a}`;
    if (!seen.has(key)) { seen.add(key); edges.push([a, b]); }
  });
  return edges;
};
const edit = mesh => ({ verts: mesh.verts, edges: edgesFor(mesh), faces: mesh.faces });

function compareObjectScene(actual, expected, name) {
  assert.equal(actual.active, expected.active, `${name}: active object`);
  assert.deepEqual([...actual.selected].sort(), [...expected.selected].sort(), `${name}: selected objects`);
  assert.equal(actual.objects.length, expected.objects.length, `${name}: object count`);
  const byName = new Map(actual.objects.map(object => [object.name, object]));
  for (const reference of expected.objects) {
    const object = byName.get(reference.name);
    assert.ok(object, `${name}: missing ${reference.name}`);
    for (const field of ['location', 'scale']) {
      assert.equal(object[field].length, reference[field].length);
      object[field].forEach((value, index) => assert.ok(Math.abs(value - reference[field][index]) <= 1e-4,
        `${name}: ${reference.name}.${field}[${index}]`));
    };
    assert.ok(rotation(object.rotation).angleTo(rotation(reference.rotation)) <= 1e-4,
      `${name}: ${reference.name}.rotation`);
    const comparison = compareEdit(edit(object.mesh), edit(reference.mesh), { tol: 1e-4 });
    assert.ok(comparison.ok, `${name}: ${reference.name}.mesh: ${comparison.reason}`);
  }
}

function commandEngine(command) {
  const base = cube();
  base.selection = { verts: base.verts.map((_, i) => i),
    edges: base.edges.map((_, i) => i), faces: base.faces.map((_, i) => i) };
  base.uvSelection = base.faces.map(face => face.map(() => true));
  base.uvEdgeSelection = base.faces.map(face => face.map(() => true));
  const primitive = command.id.startsWith('mesh.primitive_');
  const mode = !primitive && (command.id.startsWith('mesh.') || command.id.startsWith('uv.') ||
    command.mode === 'EDIT' || command.id.startsWith('transform.')) ? 'EDIT' : 'OBJECT';
  const engine = new FormaEngine({ objects: [{ name: 'Cube', collection: 'Collection', mesh: base,
    modifiers: [{ type: 'BEVEL', name: 'Bevel', amount: .1, segments: 1, angle: 30,
      clamp_overlap: true, show_viewport: true }] }], collections: [{ name: 'Collection' }],
    active: 'Cube', selected: ['Cube'], mode, cursor: [0, 0, 0] });
  const params = Object.fromEntries(command.params.map(({ id, default: value }) => [id, value]));
  if (command.id === 'object.select_set') params.name = 'Cube';
  if (command.id === 'object.rename') params.object = 'Cube';
  if (command.id === 'object.hide_collection') params.name = 'Collection';
  if (command.id === 'object.modifier_set_property') Object.assign(params,
    { modifier: 'Bevel', property: 'amount', value: .2 });
  if (command.id.startsWith('object.modifier_')) params.modifier = 'Bevel';
  if (command.id === 'mesh.bridge_edge_loops') {
    base.selection.faces = [0, 2];
    engine.state.objects[0].mesh.selection.faces = [0, 2];
  }
  if (command.id === 'mesh.edge_rotate' || command.id === 'mesh.edge_split') {
    engine.state.objects[0].mesh.selection.edges = [];
    engine.state.objects[0].mesh.selection.verts = [];
  }
  if (command.id === 'mesh.select_similar') {
    engine.state.selectMode = String(params.type).startsWith('FACE_') ? 'FACE' : 'EDGE';
    engine.state.objects[0].mesh.selection.faces = engine.state.selectMode === 'FACE' ? [0] : [];
    engine.state.objects[0].mesh.selection.edges = engine.state.selectMode === 'EDGE' ? [0] : [];
  }
  if (command.id === 'uv.unwrap') {
    engine.state.objects[0].mesh.seams = engine.state.objects[0].mesh.edges.map(edge => edge.slice());
  }
  if (command.id === 'mesh.shortest_path_select' || command.id === 'mesh.shortest_path_pick') {
    Object.assign(params, { vert_start: 0, vert_end: 6, edge_start: 0, edge_end: 6, face_start: 0, face_end: 5 });
  }
  if (command.id.startsWith('object.material_slot_') || command.id === 'material.new') {
    const object = engine.state.objects[0];
    object.materialSlots = ['Material', 'Material.001'];
    object.mesh.materialSlots = [...object.materialSlots];
    object.activeMaterialIndex = 1;
  }
  return { engine, params };
}

test('Forma exposes a stable, documented command catalog', () => {
  const first = new FormaEngine().listCommands();
  const second = new FormaEngine().listCommands();
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.length, formaCommands.length);
  assert.deepEqual(new FormaEngine().describeCommand('object.modifier_add'),
    first.find(command => command.id === 'object.modifier_add'));
  for (const command of first) {
    assert.ok(command.id && command.label && command.mode);
    for (const parameter of command.params) {
      assert.ok(parameter.id && parameter.type);
      assert.ok(Object.hasOwn(parameter, 'default'));
      assert.ok(Object.hasOwn(parameter, 'range'));
      assert.ok(Array.isArray(parameter.enumItems));
    }
  }
});

for (const command of formaCommands) {
  test(`Forma command ${command.id} executes`, () => {
    const { engine, params } = commandEngine(command);
    assert.doesNotThrow(() => engine.execute(command.id, params,
      command.id === 'uv.project_from_view' ? { editor: 'UV' } : {}));
  });
}

test('execute replays a Blender object operation fixture', () => {
  const entry = objectFixture.cases.find(value => value.operator === 'object.join');
  const engine = new FormaEngine({ ...entry.before, mode: 'OBJECT' });
  engine.execute(entry.operator, entry.params);
  compareObjectScene(engine.state, entry.after, entry.name);
});

for (const name of ['normals-outside', 'flip-face']) {
  test(`execute replays Blender mesh operation ${name}`, () => {
    const entry = edgeFixture.cases.find(value => value.name === name);
    const engine = engineForFixtureMesh(entry.before);
    engine.execute(entry.operator, entry.params);
    const actual = toEdit(fromEdit(engine.state.objects[0].mesh));
    const comparison = compareEdit(actual, entry.after, { tol: 1e-4 });
    assert.ok(comparison.ok, `${name}: ${comparison.reason}`);
  });
}

test('execute replays a Blender modifier fixture through the evaluated stack', () => {
  const entry = modifierFixture.cases.find(value => value.name === 'wireframe-quad-even-relative');
  const engine = engineForFixtureMesh(entry.base, { mode: 'OBJECT' });
  engine.execute('object.modifier_add', { type: entry.modifier, settings: entry.settings });
  const object = engine.state.objects[0];
  const stack = new ModifierStack(fromEdit(object.mesh));
  for (const modifier of object.modifiers) stack.add(modifier.type, modifier);
  const comparison = compareEdit(toEdit(stack.evaluate()), entry.evaluated, { tol: 1e-4 });
  assert.ok(comparison.ok, comparison.reason);
});

test('execute replays Blender Follow Active Quads UV fixture', () => {
  const entry = uvFixture.cases.find(value => value.operator === 'uv.follow_active_quads');
  const engine = engineForFixtureMesh({ ...entry.before, edges: [] });
  engine.execute(entry.operator, { ...entry.params, active_face: entry.activeFace });
  const actual = toEdit(fromEdit(engine.state.objects[0].mesh));
  const error = maxUVError(actual, entry.after);
  assert.ok(error <= 1e-5, `max loop UV error: ${error}`);
});

test('undo and redo preserve byte-identical project designs', () => {
  const engine = new FormaEngine({ historyLimit: 4 });
  const initial = engine.saveDesign();
  engine.execute('mesh.primitive_cube_add');
  const after = engine.saveDesign();
  assert.equal(engine.undo(), true);
  assert.equal(engine.saveDesign(), initial);
  assert.equal(engine.redo(), true);
  assert.equal(engine.saveDesign(), after);
});

test('Adjust Last Operation equals undo followed by execute with new parameters', () => {
  const scene = { objects: [{ name: 'Cube', mesh: cube(), location: [0, 0, 0],
    rotation: [0, 0, 0], scale: [1, 1, 1] }], active: 'Cube', selected: ['Cube'] };
  const adjusted = new FormaEngine(scene), manual = new FormaEngine(scene);
  adjusted.execute('transform.translate', { value: [1, 0, 0] });
  adjusted.redoLast({ value: [2, 0, 0] });
  manual.execute('transform.translate', { value: [1, 0, 0] });
  manual.undo();
  manual.execute('transform.translate', { value: [2, 0, 0] });
  assert.equal(adjusted.saveDesign(), manual.saveDesign());
});

test('saveDesign/loadDesign round trip and evaluated data stay headless', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add');
  const baseDisplay = engine.meshes()[0];
  assert.ok(baseDisplay.uv instanceof Float32Array);
  engine.execute('object.modifier_add', { type: 'BEVEL', settings: { amount: .15, segments: 2 } });
  const saved = engine.saveDesign();
  const restored = new FormaEngine();
  restored.loadDesign(saved);
  assert.equal(restored.saveDesign(), saved);
  const display = restored.meshes()[0];
  assert.ok(display.positions instanceof Float32Array);
  assert.ok(display.normals instanceof Float32Array);
  assert.ok(display.indices instanceof Uint32Array);
  assert.ok(display.uv === undefined || display.uv instanceof Float32Array);
  assert.equal(display.positions.length, display.normals.length);
  restored.execute('object.modifier_toggle', { modifier: 'BEVEL', show_viewport: false });
  assert.deepEqual(restored.meshes()[0].positions, baseDisplay.positions);
  restored.execute('object.mode_set', { mode: 'EDIT' });
  assert.deepEqual(restored.editOverlay().faces, [0, 1, 2, 3, 4, 5]);
});

test('bounded history retains only the configured number of steps', () => {
  const engine = new FormaEngine({ historyLimit: 2 });
  engine.execute('mesh.primitive_cube_add');
  engine.execute('transform.translate', { value: [1, 0, 0] });
  engine.execute('transform.translate', { value: [1, 0, 0] });
  assert.equal(engine.undo(), true);
  assert.equal(engine.undo(), true);
  assert.equal(engine.undo(), false);
});

test('OBJ and GLB byte import/export work without a renderer', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add');
  for (const format of ['obj', 'glb']) {
    const bytes = engine.exportBytes(format);
    assert.ok(bytes instanceof Uint8Array);
    const imported = new FormaEngine();
    imported.importBytes(format, bytes);
    assert.equal(imported.state.objects.length, 1);
    assert.ok(imported.state.objects[0].mesh.faces.length > 0);
  }
});
