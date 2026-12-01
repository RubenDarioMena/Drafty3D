import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Euler, Quaternion } from 'three';
import { FormaEngine } from '../learn/src/forma/engine.js';
import { formaCommands } from '../learn/src/forma/commands.js';
import { Mesh, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { ModifierStack, modifierTypes } from '../learn/src/modifiers/stack.js';
import { cube } from '../learn/src/primitives.js';
import * as shapeKeyApi from '../learn/src/shape-keys.js';
import { uvOperators } from '../learn/src/uv/operators.js';
import { maxUVError } from './helpers/mesh-match.mjs';

const readFixture = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const edgeFixture = readFixture('ops-mesh-object-blender.json');
const objectFixture = readFixture('object-ops-blender.json');
const modifierFixture = readFixture('modifiers-more-blender.json');
const uvFixture = readFixture('uv-ops-blender.json');
const shapeKeyFixture = readFixture('shape-keys-blender.json');
const uvSelectLoopFixture = readFixture('uv-select-loop-blender.json');

function engineForFixtureMesh(edit, { mode = 'EDIT', name = 'Fixture' } = {}) {
  return new FormaEngine({ objects: [{ name, mesh: edit }], collections: [], active: name,
    selected: [name], mode, cursor: [0, 0, 0] });
}

function engineForShapeKeys({ blocks = [], active = 0, selection = [], verts = shapeKeyFixture.base.verts,
  mode = 'OBJECT' } = {}) {
  return new FormaEngine({ objects: [{ name: 'Shape', mesh: { verts, edges: [], faces: [], shapeKeys: blocks,
    active_shape_key_index: active, selection: { verts: selection, edges: [], faces: [] } } }],
    collections: [], active: 'Shape', selected: ['Shape'], mode });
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
  const params = structuredClone(command.defaults);
  if (command.id.startsWith('object.shape_key_') || command.id.startsWith('mesh.shape_') ||
      command.id === 'mesh.blend_from_shape' || command.id === 'object.shape_key_set_property') {
    let mesh = fromEdit(engine.state.objects[0].mesh);
    mesh = shapeKeyApi.shapeKeyAdd(mesh);
    mesh = shapeKeyApi.shapeKeyAdd(mesh);
    mesh.activeShapeKeyIndex = 1;
    engine.state.objects[0].mesh = toEdit(mesh);
    if (command.id === 'mesh.blend_from_shape') params.shape = 'Key 1';
  }
  if (command.id === 'object.modifier_apply_as_shapekey') {
    engine.state.objects[0].modifiers = [{ type: 'SIMPLE_DEFORM', name: 'TwistKey', mode: 'TWIST',
      angle: 45, axis: 'X', show_viewport: true }];
    params.modifier = 'TwistKey';
  }
  if (command.id === 'object.select_set') params.name = 'Cube';
  if (command.id === 'object.rename') params.object = 'Cube';
  if (command.id === 'object.hide_collection') params.name = 'Collection';
  if (command.id === 'object.modifier_set_property') Object.assign(params,
    { modifier: 'Bevel', property: 'amount', value: .2 });
  if (command.params.some(parameter => parameter.id === 'modifier') &&
      command.id.startsWith('object.modifier_') && command.id !== 'object.modifier_apply_as_shapekey') params.modifier = 'Bevel';
  if (command.id === 'object.meshdeform_bind' || command.id === 'object.meshdeform_unbind') {
    const object = engine.state.objects[0];
    object.modifiers = [{ type: 'MESH_DEFORM', name: 'Deform', object: 'Cage', precision: 3,
      use_dynamic_bind: false, vertex_group: '', invert_vertex_group: false,
      is_bound: false, bind_data: null }];
    engine.state.objects.push({ name: 'Cage', mesh: structuredClone(object.mesh),
      location: [0, 0, 0], rotation: [0, 0, 0], scale: [1.5, 1.5, 1.5] });
    params.modifier = 'Deform';
  }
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
      assert.ok(Object.hasOwn(parameter, 'hardMin'));
      assert.ok(Array.isArray(parameter.enumItems));
    }
  }
});

test('Forma describes Grid Fill offset as an integer', () => {
  const offset = new FormaEngine().describeCommand('mesh.fill_grid').params.find(parameter => parameter.id === 'offset');
  assert.equal(offset.type, 'integer');
});

test('Forma commands cover the implemented modifier and operator entry points', () => {
  const commands = new Map(new FormaEngine().listCommands().map(command => [command.id, command]));
  const requireReachable = id => assert.ok(commands.has(id), `missing Forma command for ${id}`);
  requireReachable('mesh.select_random');
  requireReachable('transform.vertex_random');
  requireReachable('object.meshdeform_bind');
  requireReachable('object.meshdeform_unbind');

  const modifierCommand = commands.get('object.modifier_add');
  assert.ok(modifierCommand, 'modifier creation command is registered');
  const modifierType = modifierCommand.params.find(parameter => parameter.id === 'type');
  for (const type of modifierTypes) assert.ok(modifierType.enumItems.some(item => item.id === type),
    `object.modifier_add cannot create modifier type ${type}`);

  const meshSource = readFileSync(new URL('../learn/src/ops/mesh-operators.js', import.meta.url), 'utf8');
  for (const [, id] of meshSource.matchAll(/case ['"](mesh\.[^'"]+)['"]:/g)) requireReachable(id);

  const sceneSource = readFileSync(new URL('../learn/src/scene-ops.js', import.meta.url), 'utf8');
  const objectStart = sceneSource.indexOf('export function objectOperator');
  const objectEnd = sceneSource.indexOf('export function beginOperator', objectStart);
  assert.ok(objectStart >= 0 && objectEnd > objectStart, 'objectOperator source is bounded');
  const objectDispatch = sceneSource.slice(objectStart, objectEnd);
  for (const [, id] of objectDispatch.matchAll(/case ['"]((?:object|transform)\.[^'"]+)['"]:/g)) {
    requireReachable(id);
  }
  const primitiveSource = sceneSource.match(/const primitives = \{([\s\S]*?)\};/);
  assert.ok(primitiveSource, 'objectOperator primitive dispatch is discoverable');
  for (const [, kind] of primitiveSource[1].matchAll(/\b([a-z_]+): \['[^']+'/g)) {
    requireReachable(`mesh.primitive_${kind}_add`);
  }

  for (const id of Object.keys(uvOperators)) requireReachable(id);

  // These exports are evaluators or internal edit adapters, not user operators.
  const internalShapeKeyHelpers = new Set([
    'absoluteShapeWeights', 'editActiveShape', 'evaluateShapeKeys', 'shapeKeyFromCoordinates',
  ]);
  const snake = name => name.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
  for (const name of Object.keys(shapeKeyApi).filter(name => !internalShapeKeyHelpers.has(name))) {
    const id = name.startsWith('shapeKey') ? `object.shape_key_${snake(name.slice('shapeKey'.length)).replace(/^_/, '')}`
      : `mesh.${snake(name)}`;
    requireReachable(id);
  }
});

test('Forma Mesh Deform bind and unbind commands store and clear bind data', () => {
  const mesh = edit(cube());
  const engine = new FormaEngine({
    objects: [
      { name: 'Source', mesh, modifiers: [{ type: 'MESH_DEFORM', name: 'Deform', object: 'Cage',
        precision: 3, use_dynamic_bind: false, vertex_group: '', invert_vertex_group: false,
        is_bound: false, bind_data: null }] },
      { name: 'Cage', mesh, scale: [1.5, 1.5, 1.5] },
    ],
    collections: [], active: 'Source', selected: ['Source'], mode: 'OBJECT',
  });

  engine.execute('object.meshdeform_bind', { modifier: 'Deform' });
  const modifier = engine.state.objects[0].modifiers[0];
  assert.equal(modifier.is_bound, true);
  assert.equal(modifier.bind_data.weights.length, mesh.verts.length);
  assert.equal(modifier.bind_data.weights[0].length, mesh.verts.length);

  engine.execute('object.meshdeform_unbind', { modifier: 'Deform' });
  const unbound = engine.state.objects[0].modifiers[0];
  assert.equal(unbound.is_bound, false);
  assert.equal(unbound.bind_data, null);
});

test('Forma evaluates a bound Mesh Deform modifier with its cage object', () => {
  const mesh = edit(cube());
  const engine = new FormaEngine({ objects: [
    { name: 'Source', mesh, modifiers: [{ type: 'MESH_DEFORM', name: 'Deform', object: 'Cage',
      precision: 3, use_dynamic_bind: false, is_bound: false, bind_data: null }] },
    { name: 'Cage', mesh, scale: [1.5, 1.5, 1.5] },
  ], active: 'Source', selected: ['Source'] });

  engine.execute('object.meshdeform_bind', { modifier: 'Deform' });
  assert.doesNotThrow(() => engine.meshes());
});

for (const command of formaCommands) {
  test(`Forma command ${command.id} executes`, () => {
    const { engine, params } = commandEngine(command);
    assert.doesNotThrow(() => engine.execute(command.id, params,
      command.id === 'uv.project_from_view' ? { editor: 'UV' } : {}));
  });
}

test('execute replays Blender shape-key add and clear fixtures', () => {
  for (const from_mix of [false, true]) {
    const expected = shapeKeyFixture.operators[`add_from_mix_${from_mix}`];
    const engine = engineForShapeKeys({ blocks: expected.blocks.slice(0, 2), active: 1 });
    engine.execute('object.shape_key_add', { from_mix });
    const mesh = fromEdit(engine.state.objects[0].mesh);
    assert.deepEqual(toEdit(mesh).shapeKeys, expected.blocks, `from_mix=${from_mix}`);
    assert.equal(mesh.activeShapeKeyIndex, expected.active_index);
  }

  const clearExpected = shapeKeyFixture.operators.clear;
  const blocks = structuredClone(shapeKeyFixture.operators.add_from_mix_false.blocks.slice(0, 2));
  for (const block of blocks) block.value = .3;
  const clearEngine = engineForShapeKeys({ blocks, active: 1 });
  clearEngine.execute('object.shape_key_clear');
  assert.deepEqual(clearEngine.state.objects[0].mesh.shapeKeys.map(key => key.value), clearExpected.values);
});

test('execute replays Blender shape-key blend, propagate, mirror, and removal fixtures', () => {
  let source = fromEdit({ verts: shapeKeyFixture.base.verts, edges: [], faces: [] });
  source = shapeKeyApi.shapeKeyAdd(source);
  source = shapeKeyApi.shapeKeyAdd(source);
  source = shapeKeyApi.shapeKeyAdd(source);
  source.shapeKeys[1].name = 'A';
  source.shapeKeys[2].name = 'B';
  source.shapeKeys[1].coordinates.get(source.indexMap.verts[0])[2] = 1;
  source.shapeKeys[2].coordinates.get(source.indexMap.verts[0])[2] = 2;
  source.selection.verts.add(source.indexMap.verts[0]);
  source.activeShapeKeyIndex = 1;
  const blendEngine = engineForShapeKeys({ blocks: toEdit(source).shapeKeys,
    active: 1, selection: [0], mode: 'EDIT' });
  blendEngine.execute('mesh.blend_from_shape', { shape: 'B', blend: .5, add: true });
  assert.deepEqual(toEdit(fromEdit(blendEngine.state.objects[0].mesh)).shapeKeys,
    shapeKeyFixture.operators.blend.add_0_5.blocks);

  source.selection.verts.add(source.indexMap.verts[2]);
  const propagateEngine = engineForShapeKeys({ blocks: toEdit(source).shapeKeys,
    active: 1, selection: [0, 2], mode: 'EDIT' });
  propagateEngine.execute('mesh.shape_propagate_to_all');
  assert.deepEqual(toEdit(fromEdit(propagateEngine.state.objects[0].mesh)).shapeKeys,
    shapeKeyFixture.operators.propagate.blocks);

  let mirrorSource = fromEdit({ verts: shapeKeyFixture.base.verts, edges: [], faces: [] });
  mirrorSource = shapeKeyApi.shapeKeyAdd(mirrorSource);
  mirrorSource = shapeKeyApi.shapeKeyAdd(mirrorSource);
  mirrorSource.shapeKeys[1].name = 'Left';
  mirrorSource.shapeKeys[1].coordinates.get(mirrorSource.indexMap.verts[0])[2] = 1;
  mirrorSource.activeShapeKeyIndex = 1;
  const mirrorEngine = engineForShapeKeys({ blocks: toEdit(mirrorSource).shapeKeys, active: 1 });
  mirrorEngine.execute('object.shape_key_mirror');
  assert.deepEqual(toEdit(fromEdit(mirrorEngine.state.objects[0].mesh)).shapeKeys,
    shapeKeyFixture.operators.mirror.blocks);

  const removeBlocks = structuredClone(shapeKeyFixture.operators.add_from_mix_false.blocks.slice(0, 2));
  const removeEngine = engineForShapeKeys({ blocks: removeBlocks, active: 1 });
  removeEngine.execute('object.shape_key_remove', { all: true });
  assert.deepEqual(removeEngine.state.objects[0].mesh.shapeKeys ?? [], []);
  assert.deepEqual(removeEngine.state.objects[0].mesh.verts, shapeKeyFixture.operators.remove_all.mesh);
});

test('execute sets Blender shape-key block properties and preserves them through undo and save/load', () => {
  let mesh = fromEdit({ verts: shapeKeyFixture.base.verts, edges: [], faces: [] });
  mesh = shapeKeyApi.shapeKeyAdd(mesh);
  mesh = shapeKeyApi.shapeKeyAdd(mesh);
  mesh.shapeKeys[1].name = 'Smile';
  mesh.activeShapeKeyIndex = 1;
  const engine = engineForShapeKeys({ blocks: toEdit(mesh).shapeKeys, active: 1 });
  const properties = [
    ['value', .4], ['slider_min', -.5], ['slider_max', 2], ['relative_key', 'Basis'],
    ['vertex_group', 'Mask'], ['mute', true], ['interpolation', 'KEY_CARDINAL'],
  ];
  for (const [property, value] of properties) {
    engine.execute('object.shape_key_set_property', { key: 'Smile', property, value });
    assert.equal(engine.state.objects[0].mesh.shapeKeys[1][property], value, property);
  }
  const saved = engine.saveDesign();
  assert.equal(engine.undo(), true);
  assert.equal(engine.state.objects[0].mesh.shapeKeys[1].interpolation, 'KEY_LINEAR');
  const restored = new FormaEngine();
  restored.loadDesign(saved);
  assert.equal(restored.state.objects[0].mesh.shapeKeys[1].slider_max, 2);
  assert.equal(restored.state.objects[0].mesh.shapeKeys[1].vertex_group, 'Mask');
  assert.equal(restored.state.objects[0].mesh.shapeKeys[1].mute, true);
});

test('execute applies and saves modifiers as shape keys from the Blender fixture', () => {
  const source = shapeKeyFixture.evaluation.modifier_stack;
  const topology = cube();
  const mesh = { ...topology, verts: source.base, selection: { verts: [], edges: [], faces: [] } };
  for (const [name, save] of [['modifier_apply_as_shape_key', false], ['modifier_save_as_shape_key', true]]) {
    const expected = shapeKeyFixture.operators[name];
    const engine = new FormaEngine({ objects: [{ name: 'Cube', mesh, modifiers: [
      { type: 'SIMPLE_DEFORM', name: 'TwistKey', mode: 'TWIST', axis: 'X', angle: 45 },
    ] }], collections: [], active: 'Cube', selected: ['Cube'], mode: 'OBJECT' });
    engine.execute(save ? 'object.modifier_apply' : 'object.modifier_apply_as_shapekey', save
      ? { modifier: 'TwistKey', save_as_shape_key: true }
      : { modifier: 'TwistKey', keep_modifier: false });
    const object = engine.state.objects[0];
    const actual = toEdit(fromEdit(object.mesh)).shapeKeys;
    assert.deepEqual(actual.map(({ coordinates, ...block }) => block),
      expected.blocks.map(({ coordinates, ...block }) => block), name);
    actual.forEach((block, index) => block.coordinates.forEach((point, vertex) =>
      point.forEach((value, axis) => assert.ok(Math.abs(value - expected.blocks[index].coordinates[vertex][axis]) <= 1e-6,
        `${name}: ${block.name} vertex ${vertex} axis ${axis}`))));
    assert.equal(object.modifiers.length, save ? 1 : 0, `${name}: modifier retention`);
  }
});

for (const [operator, mode] of [['uv.select_edge_ring', 'EDGE'], ['uv.select_loop', 'EDGE'],
  ['uv.select_loop', 'VERTEX']]) {
  const entry = uvSelectLoopFixture.cases.find(value => value.operator === operator &&
    value.params.uv_select_mode === mode);
  test(`execute replays Blender ${entry.name}`, () => {
    const geometry = uvSelectLoopFixture.meshes[entry.mesh];
    const mesh = fromEdit({ ...geometry, edges: geometry.edges,
      uvSelection: entry.before.uvSelection, uvEdgeSelection: entry.before.uvEdgeSelection });
    const engine = engineForFixtureMesh(mesh, { mode: 'EDIT', name: 'UVFixture' });
    engine.execute(entry.operator, entry.params);
    assert.deepEqual(engine.state.objects[0].mesh.uvSelection, entry.after.uvSelection, 'UV corner selection');
    assert.deepEqual(engine.state.objects[0].mesh.uvEdgeSelection, entry.after.uvEdgeSelection, 'UV edge selection');
  });
}

test('meshes evaluates shape keys even when the object has no modifiers', () => {
  let mesh = fromEdit(cube());
  mesh = shapeKeyApi.shapeKeyAdd(mesh);
  mesh = shapeKeyApi.shapeKeyAdd(mesh);
  const moved = mesh.indexMap.verts[0];
  mesh.shapeKeys[1].coordinates.set(moved, new Float64Array([0, 0, 1]));
  mesh.shapeKeys[1].value = .5;
  const baseline = toEdit(mesh);
  baseline.shapeKeys[1].value = 0;
  const engine = engineForFixtureMesh(toEdit(mesh), { mode: 'OBJECT', name: 'Morph' });
  const unweighted = engineForFixtureMesh(baseline, { mode: 'OBJECT', name: 'Morph' });
  assert.notDeepEqual(engine.meshes()[0].positions, unweighted.meshes()[0].positions);

  const object = engine.state.objects[0];
  object.modifiers = [{ type: 'SIMPLE_DEFORM', name: 'Twist', mode: 'TWIST', axis: 'X', angle: 45 }];
  const expectedStack = new ModifierStack(fromEdit(object.mesh));
  expectedStack.add('SIMPLE_DEFORM', object.modifiers[0]);
  const expectedVertices = [...expectedStack.evaluate().verts.values()];
  const displayed = engine.meshes()[0].positions;
  for (const point of expectedVertices) {
    assert.ok(Array.from({ length: displayed.length / 3 }, (_, index) => index).some(index =>
      point.every((value, axis) => Math.abs(displayed[index * 3 + axis] - value) <= 1e-5)),
    `evaluated shape-key vertex ${Array.from(point)} appears after the modifier stack`);
  }
});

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

test('evaluated display cache invalidates on mesh edits and modifier changes, and survives undo/redo', () => {
  const engine = new FormaEngine({ objects: [{ name: 'Cube', mesh: cube() }], active: 'Cube', selected: ['Cube'] });
  engine.execute('object.mode_set', { mode: 'EDIT' });
  engine.meshes();
  const beforeEdit = engine._displayCache.get('Cube').display;
  const beforeEditDesign = engine.saveDesign();
  engine.execute('transform.translate', { value: [0.5, 0, 0] });
  const afterEditDesign = engine.saveDesign();
  engine.meshes();
  const afterEdit = engine._displayCache.get('Cube').display;
  assert.notEqual(afterEdit, beforeEdit, 'mesh edits invalidate the evaluated display');
  assert.equal(engine.undo(), true);
  assert.equal(engine.saveDesign(), beforeEditDesign);
  engine.meshes();
  assert.equal(engine.redo(), true);
  assert.equal(engine.saveDesign(), afterEditDesign);

  engine.execute('object.mode_set', { mode: 'OBJECT' });
  const beforeModifierDesign = engine.saveDesign();
  engine.meshes();
  const beforeModifier = engine._displayCache.get('Cube').display;
  engine.execute('object.modifier_add', { type: 'SMOOTH', settings: { factor: 0.25, iterations: 1 } });
  const afterModifierDesign = engine.saveDesign();
  engine.meshes();
  const afterModifier = engine._displayCache.get('Cube').display;
  assert.notEqual(afterModifier, beforeModifier, 'modifier edits invalidate the evaluated display');

  assert.equal(engine.undo(), true);
  assert.equal(engine.saveDesign(), beforeModifierDesign);
  engine.meshes();
  assert.deepEqual([...engine.meshes()[0].positions], [...beforeModifier.positions]);
  assert.equal(engine.redo(), true);
  assert.equal(engine.saveDesign(), afterModifierDesign);
  engine.meshes();
  assert.deepEqual([...engine.meshes()[0].positions], [...afterModifier.positions]);
});

test('evaluated display cache tracks modifier target object transforms', () => {
  const engine = new FormaEngine({ objects: [
    { name: 'Source', mesh: cube(), modifiers: [{ type: 'SMOOTH', name: 'Target-aware smooth',
      factor: 0.2, iterations: 1, object: 'Target', show_viewport: true }] },
    { name: 'Target', mesh: cube(), location: [2, 0, 0] },
  ], active: 'Target', selected: ['Target'] });
  engine.meshes();
  const sourceBefore = engine._displayCache.get('Source').display;
  engine.execute('transform.translate', { value: [1, 0, 0] });
  engine.meshes();
  const sourceAfter = engine._displayCache.get('Source').display;
  assert.notEqual(sourceAfter, sourceBefore, 'moving a referenced target invalidates dependent display data');
});

test('object modal transforms reuse cached geometry and refresh only the returned transform', () => {
  const engine = new FormaEngine({ objects: [{ name: 'Cube', mesh: cube(), modifiers: [{ type: 'SMOOTH',
    name: 'Smooth', factor: 0.2, iterations: 1, show_viewport: true }] }], active: 'Cube', selected: ['Cube'] });
  engine.createView({ width: 800, height: 600 });
  const initial = engine.meshes()[0];
  const display = engine._displayCache.get('Cube').display;
  const session = engine.beginTransform('G', [400, 300], { pivot_point: 'CURSOR' });
  session.update([430, 300]);
  const transformed = engine.meshes()[0];
  assert.equal(engine._displayCache.get('Cube').display, display);
  assert.equal(transformed.positions, initial.positions);
  assert.equal(transformed.normals, initial.normals);
  assert.equal(transformed.indices, initial.indices);
  assert.deepEqual(transformed.location, engine.state.objects[0].location);
  assert.notDeepEqual(transformed.location, initial.location);
  session.cancel();
});

test('undo history obeys its byte budget while moving between undo and redo', () => {
  const budget = 512;
  const engine = new FormaEngine({ objects: [{ name: 'Cube', mesh: cube() }], active: 'Cube',
    selected: ['Cube'], historyLimit: 20, historyBudgetBytes: budget });
  for (let index = 0; index < 8; index++) {
    engine.execute('transform.translate', { value: [0.1, 0, 0] });
    assert.ok(engine.historyMemoryBytes <= budget);
  }
  while (engine.undo()) assert.ok(engine.historyMemoryBytes <= budget);
  while (engine.redo()) assert.ok(engine.historyMemoryBytes <= budget);
  assert.ok(engine.undoStack.length < 8, 'the byte budget drops older snapshots before the step limit');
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
