import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { loadProject, saveProject } from '../learn/src/io/project.js';
import { exportGLB } from '../learn/src/io/gltf.js';
import { importGLB } from '../learn/src/io/gltf-import.js';
import { objectOperator } from '../learn/src/scene-ops.js';
import { blendFromShape, editActiveShape, evaluateShapeKeys, shapeKeyAdd,
  shapeKeyClear, shapeKeyMirror, shapeKeyMove, shapeKeyRemove, shapeKeyRetime,
  shapePropagateToAll } from '../learn/src/shape-keys.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/shape-keys-blender.json', import.meta.url), 'utf8'));
const basisVerts = fixture.base.verts;
const close = (actual, expected, label, tolerance = 1e-6) => {
  assert.equal(actual.length, expected.length, label + ' length');
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance,
    `${label}[${index}] ${value} != ${expected[index]}`));
};
const closePoints = (actual, expected, label, tolerance = 1e-6) => {
  assert.equal(actual.length, expected.length, label + ' vertex count');
  actual.forEach((point, index) => close(point, expected[index], `${label}[${index}]`, tolerance));
};
const sortPoints = points => points.map(point => Array.from(point))
  .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

function meshFrom({ verts = basisVerts, blocks = [], vertex_groups = [], vertex_group_weights = {},
  active_index = 0, use_relative = true, eval_time = 0, selection = [] } = {}) {
  return fromEdit({ verts, edges: [], faces: [], shapeKeys: blocks, vertexGroups: vertex_groups,
    vertexGroupWeights: vertex_group_weights, active_shape_key_index: active_index,
    use_relative, eval_time, selection: { verts: selection, edges: [], faces: [] } });
}

function keyCoordinates(mesh, index) {
  return [...mesh.shapeKeys[index].coordinates.values()].map(point => Array.from(point));
}

function compareBlocks(actual, expected, label) {
  assert.deepEqual(actual.map(key => key.name), expected.map(key => key.name), label + ' names');
  actual.forEach((key, index) => {
    const ref = expected[index];
    assert.equal(key.relative_key, ref.relative_key, `${label} ${key.name} relative_key`);
    assert.equal(key.vertex_group, ref.vertex_group, `${label} ${key.name} vertex_group`);
    assert.equal(key.mute, ref.mute, `${label} ${key.name} mute`);
    assert.equal(key.interpolation, ref.interpolation, `${label} ${key.name} interpolation`);
    close([key.value, key.slider_min, key.slider_max, key.frame],
      [ref.value, ref.slider_min, ref.slider_max, ref.frame], `${label} ${key.name} metadata`);
    closePoints(key.coordinates, ref.coordinates, `${label} ${key.name} coordinates`);
  });
}

function addPair({ active = 'A', second = 'B' } = {}) {
  let mesh = fromEdit({ verts: basisVerts, edges: [], faces: [] });
  mesh = shapeKeyAdd(mesh);
  mesh = shapeKeyAdd(mesh);
  mesh = shapeKeyAdd(mesh);
  mesh.shapeKeys[1].name = active;
  mesh.shapeKeys[2].name = second;
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[0])[2] = 1;
  mesh.shapeKeys[2].coordinates.get(mesh.indexMap.verts[0])[2] = 2;
  mesh.activeShapeKeyIndex = 1;
  return mesh;
}

function geometry(mesh, evalTime) {
  return [...evaluateShapeKeys(mesh, evalTime === undefined ? {} : { eval_time: evalTime }).verts.values()]
    .map(point => Array.from(point));
}

test('shape_key_add creates Basis and captures from_mix according to Blender 5.3', () => {
  let mesh = fromEdit({ verts: basisVerts, edges: [], faces: [] });
  mesh = shapeKeyAdd(mesh);
  assert.equal(mesh.shapeKeys.length, 1);
  assert.equal(mesh.shapeKeys[0].name, 'Basis');
  mesh = shapeKeyAdd(mesh);
  mesh.shapeKeys[1].name = 'A';
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[0])[2] = 2;
  mesh.shapeKeys[1].value = 0.25;

  const plain = shapeKeyAdd(mesh, { from_mix: false });
  const mixed = shapeKeyAdd(mesh, { from_mix: true });
  compareBlocks(toEdit(plain).shapeKeys, fixture.operators.add_from_mix_false.blocks, 'from_mix=false');
  compareBlocks(toEdit(mixed).shapeKeys, fixture.operators.add_from_mix_true.blocks, 'from_mix=true');
  closePoints(geometry(plain), fixture.operators.add_from_mix_false.evaluated, 'plain add evaluated');
  closePoints(geometry(mixed), fixture.operators.add_from_mix_true.evaluated, 'mixed add evaluated');
  assert.notDeepEqual(keyCoordinates(plain, 2), keyCoordinates(mixed, 2));
});

test('shape_key_remove supports active removal, remove all, and apply_mix', () => {
  let mesh = fromEdit({ verts: basisVerts, edges: [], faces: [] });
  mesh = shapeKeyAdd(mesh);
  mesh = shapeKeyAdd(mesh);
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[0])[0] = -3;
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[1])[0] = 3;
  mesh.shapeKeys[1].value = 0.5;
  mesh.activeShapeKeyIndex = 1;

  for (const [settings, name] of [[{}, 'remove_active'], [{ apply_mix: true }, 'remove_active_apply_mix']]) {
    const result = shapeKeyRemove(mesh, settings);
    const expected = fixture.operators[name];
    assert.equal(result.shapeKeys.length, expected.blocks.length, name + ' key count');
    compareBlocks(toEdit(result).shapeKeys, expected.blocks, name);
    closePoints([...result.verts.values()].map(point => Array.from(point)), expected.mesh, name + ' mesh');
  }
  for (const [settings, name] of [[{ all: true }, 'remove_all'], [{ all: true, apply_mix: true }, 'remove_all_apply_mix']]) {
    const result = shapeKeyRemove(mesh, settings);
    assert.equal(result.shapeKeys.length, 0, name + ' clears all blocks');
    closePoints([...result.verts.values()].map(point => Array.from(point)), fixture.operators[name].mesh, name + ' mesh');
  }
  closePoints([...mesh.verts.values()].map(point => Array.from(point)), basisVerts, 'input remains unchanged');
});

test('shape_key_move, shape_key_clear, and shape_key_retime match the Blender fixture', () => {
  const move = addPair();
  move.activeShapeKeyIndex = 2;
  const moved = shapeKeyMove(move, { type: 'UP' });
  assert.deepEqual(moved.shapeKeys.map(key => key.name), fixture.operators.move_up.names);
  assert.equal(moved.activeShapeKeyIndex, fixture.operators.move_up.active_index);
  assert.deepEqual(move.shapeKeys.map(key => key.name), ['Basis', 'A', 'B']);
  move.activeShapeKeyIndex = 1;
  const movedDown = shapeKeyMove(move, { type: 'DOWN' });
  assert.deepEqual(movedDown.shapeKeys.map(key => key.name), fixture.operators.move_down.names);
  assert.equal(movedDown.activeShapeKeyIndex, fixture.operators.move_down.active_index);

  let clearInput = fromEdit({ verts: basisVerts, edges: [], faces: [] });
  clearInput = shapeKeyAdd(clearInput);
  clearInput = shapeKeyAdd(clearInput);
  for (const key of clearInput.shapeKeys) key.value = 0.3;
  const cleared = shapeKeyClear(clearInput);
  assert.deepEqual(cleared.shapeKeys.map(key => key.value), fixture.operators.clear.values);
  assert.deepEqual(clearInput.shapeKeys.map(key => key.value), [0.3, 0.3]);

  const absolute = meshFrom({ use_relative: false, blocks: fixture.operators.retime.frames.map((frame, i) => ({
    name: ['Basis', 'Key 1', 'Key 2'][i], coordinates: basisVerts, frame, relative_key: 'Basis',
    value: 1, slider_min: 0, slider_max: 1, vertex_group: '', mute: false, interpolation: 'KEY_LINEAR',
  })) });
  const retimed = shapeKeyRetime(absolute);
  assert.deepEqual(retimed.shapeKeys.map(key => key.frame), fixture.operators.retime.frames);
  assert.equal(retimed.shapeKeys.length, absolute.shapeKeys.length);
});

test('blend_from_shape interpolates or adds only selected vertex deltas', () => {
  for (const [blend, add, caseName] of [[0.25, false, 'interpolate_0_25'], [0.25, true, 'add_0_25'],
    [0.5, false, 'interpolate_0_5'], [0.5, true, 'add_0_5']]) {
    const mesh = addPair();
    mesh.selection.verts.add(mesh.indexMap.verts[0]);
    const result = blendFromShape(mesh, { shape: 'B', blend, add });
    compareBlocks(toEdit(result).shapeKeys, fixture.operators.blend[caseName].blocks, caseName);
    assert.deepEqual(keyCoordinates(result, 1).slice(1), keyCoordinates(mesh, 1).slice(1), 'unselected vertices stay put');
  }
});

test('shape_propagate_to_all copies the active edit shape to selected vertices in every block', () => {
  const mesh = addPair();
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[0])[2] = 1;
  mesh.shapeKeys[2].coordinates.get(mesh.indexMap.verts[0])[2] = 2;
  mesh.selection.verts.add(mesh.indexMap.verts[0]);
  mesh.selection.verts.add(mesh.indexMap.verts[2]);
  const result = shapePropagateToAll(mesh);
  compareBlocks(toEdit(result).shapeKeys, fixture.operators.propagate.blocks, 'propagate');
  assert.deepEqual(keyCoordinates(mesh, 2)[0], [-1, 0, 2], 'source is not mutated');
});

test('editing in edit mode writes the active key and leaves Basis intact', () => {
  let mesh = fromEdit({ verts: basisVerts, edges: [], faces: [] });
  mesh = shapeKeyAdd(mesh);
  mesh = shapeKeyAdd(mesh);
  mesh.shapeKeys[1].name = 'Active';
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[0])[2] = 1;
  mesh.activeShapeKeyIndex = 1;
  mesh.selection.verts.add(mesh.indexMap.verts[0]);
  mesh.selection.verts.add(mesh.indexMap.verts[2]);
  const edited = editActiveShape(mesh, current => {
    for (const id of current.selection.verts) current.verts.get(id)[2] += 0.5;
    return current;
  });
  compareBlocks(toEdit(edited).shapeKeys, fixture.operators.edit_active_key.blocks, 'edit active');
  closePoints([...edited.verts.values()].map(point => Array.from(point)), fixture.operators.edit_active_key.mesh, 'basis geometry');
  assert.throws(() => editActiveShape(mesh, current => { current.addVert([3, 3, 3]); return current; }), /topology/i);
});

test('shape_key_mirror reflects the active block across X without topology lookup', () => {
  let mesh = fromEdit({ verts: basisVerts, edges: [], faces: [] });
  mesh = shapeKeyAdd(mesh);
  mesh = shapeKeyAdd(mesh);
  mesh.shapeKeys[1].name = 'Left';
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[0])[2] = 1;
  mesh.activeShapeKeyIndex = 1;
  const result = shapeKeyMirror(mesh, { use_topology: false });
  compareBlocks(toEdit(result).shapeKeys, fixture.operators.mirror.blocks, 'mirror');
  assert.throws(() => shapeKeyMirror(mesh, { use_topology: true }), /not implemented/);
});

test('object and mesh operator dispatch carries shape key settings through scene objects', () => {
  const scene = { objects: [{ name: 'Plane', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
    mesh: toEdit(fromEdit({ verts: basisVerts, edges: [], faces: [] })) }],
  collections: [], active: 'Plane', selected: ['Plane'] };
  const first = objectOperator(scene, 'object.shape_key_add', { 'redo.object.shape_key_add.from_mix': false });
  const second = objectOperator(first, 'object.shape_key_add', { 'redo.object.shape_key_add.from_mix': false });
  const third = objectOperator(second, 'object.shape_key_add', { 'redo.object.shape_key_add.from_mix': false });
  const current = third.objects[0].mesh;
  current.shapeKeys[1].coordinates[0][2] = 1;
  current.shapeKeys[2].coordinates[0][2] = 2;
  current.shapeKeys[1].value = 0.25;
  current.active_shape_key_index = 1;
  current.selection.verts = [0];
  const blended = objectOperator(third, 'mesh.blend_from_shape', {
    'redo.mesh.blend_from_shape.shape': 'Key 2',
    'redo.mesh.blend_from_shape.blend': 0.5,
    'redo.mesh.blend_from_shape.add': true,
  });
  assert.equal(blended.objects[0].mesh.shapeKeys.length, 3);
  close([blended.objects[0].mesh.shapeKeys[1].coordinates[0][2]], [2]);
});

test('relative evaluation honors relative_key, vertex groups, mute, slider limits, and neighboring values', () => {
  const ref = fixture.evaluation.relative;
  const input = ref.main;
  const mesh = meshFrom({ blocks: input.blocks, vertex_groups: input.vertex_groups,
    vertex_group_weights: input.vertex_group_weights });
  closePoints(geometry(mesh), input.evaluated, 'relative main');
  for (const [caseName, keyChanges] of [
    ['a_value_0_24', { aValue: 0.24 }], ['a_value_0_26', { aValue: 0.26 }],
    ['wrong_relative_basis', { relativeKey: 'Basis' }], ['no_vertex_group', { vertexGroup: '' }],
    ['muted_a', { muteA: true }],
  ]) {
    const testBlocks = structuredClone(input.blocks);
    if (keyChanges.aValue !== undefined) testBlocks[1].value = keyChanges.aValue;
    if (keyChanges.relativeKey) testBlocks[2].relative_key = keyChanges.relativeKey;
    if (keyChanges.vertexGroup !== undefined) testBlocks[2].vertex_group = keyChanges.vertexGroup;
    if (keyChanges.muteA) testBlocks[1].mute = true;
    const actual = geometry(meshFrom({ blocks: testBlocks, vertex_groups: input.vertex_groups,
      vertex_group_weights: input.vertex_group_weights }));
    closePoints(actual, ref[caseName].evaluated, caseName);
    if (caseName.startsWith('a_value')) assert.notDeepEqual(actual, input.evaluated, caseName + ' changes the mix');
  }
  const slider = meshFrom({ blocks: ref.slider_max_0_2.blocks, vertex_groups: input.vertex_groups,
    vertex_group_weights: input.vertex_group_weights });
  closePoints(geometry(slider), ref.slider_max_0_2.evaluated, 'slider max');
  assert.notDeepEqual(ref.wrong_relative_basis.evaluated, input.evaluated);
  assert.notDeepEqual(ref.no_vertex_group.evaluated, input.evaluated);
});

test('absolute keys evaluate Blender linear, cardinal, and B-spline curves over adjacent times', () => {
  const expectedValues = [0, 2, 10];
  const expectedSecond = [1, -1, 4];
  for (const [mode, reference] of Object.entries(fixture.evaluation.absolute)) {
    const blocks = reference.frames.map((frame, index) => ({
      name: ['Basis', 'Key 1', 'Key 2'][index],
      coordinates: basisVerts.map((point, vertex) => [point[0], point[1],
        vertex === 0 ? expectedValues[index] : vertex === 1 ? expectedSecond[index] : point[2]]),
      frame, relative_key: 'Basis', value: 1, slider_min: 0, slider_max: 1,
      vertex_group: '', mute: false, interpolation: mode,
    }));
    const mesh = meshFrom({ blocks, use_relative: false });
    for (const sample of reference.samples) {
      closePoints(geometry(mesh, sample.time), sample.vertices, `${mode} at ${sample.time}`);
    }
    assert.notDeepEqual(reference.samples[1].vertices, reference.samples[2].vertices, mode + ' neighboring times differ');
  }
});

test('modifier evaluation follows shape keys, then Apply as Shape Key and Save as Shape Key preserve the result', () => {
  const ref = fixture.evaluation.modifier_stack;
  const base = meshFrom({ verts: ref.base, blocks: ref.blocks });
  const stack = new ModifierStack(base);
  stack.add(ref.modifier.type, { mode: ref.modifier.mode, axis: ref.modifier.axis, angle: ref.modifier.angle });
  closePoints([...stack.evaluate().verts.values()].map(point => Array.from(point)), ref.evaluated, 'modifier after shape keys');

  const modifierRef = fixture.operators.modifier_apply_as_shape_key;
  const saveRef = fixture.operators.modifier_save_as_shape_key;
  for (const [expected, keep, context] of [[modifierRef, false, { apply_as_shape_key: true }],
    [saveRef, true, { save_as_shape_key: true }]]) {
    const mesh = meshFrom({ verts: expected.blocks[0].coordinates });
    const modifierStack = new ModifierStack(mesh);
    const modifier = modifierStack.add('SIMPLE_DEFORM', { mode: 'TWIST', axis: 'X', angle: 45 });
    modifier.name = 'TwistKey';
    modifierStack.apply(modifier, { ...context, keep_modifier: keep });
    compareBlocks(toEdit(modifierStack.base).shapeKeys, expected.blocks, keep ? 'save key' : 'apply key');
    assert.equal(modifierStack.modifiers.length, keep ? 1 : 0, 'modifier retention matches the selected operation');
  }
});

test('Mesh shape keys survive toEdit/fromEdit, project save/load, and glTF morph round trips', () => {
  const vertices = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  let mesh = fromEdit({ verts: vertices, edges: [], faces: [[0, 1, 2]] });
  mesh = shapeKeyAdd(mesh);
  mesh = shapeKeyAdd(mesh);
  mesh = shapeKeyAdd(mesh);
  mesh.shapeKeys[1].name = 'Smile';
  mesh.shapeKeys[2].name = 'Blink';
  mesh.shapeKeys[1].coordinates.get(mesh.indexMap.verts[0])[2] = 1;
  mesh.shapeKeys[2].coordinates.get(mesh.indexMap.verts[0])[2] = 3;
  mesh.shapeKeys[2].relative_key = 'Smile';
  mesh.shapeKeys[1].value = 0.25;
  mesh.shapeKeys[2].value = 0.5;
  mesh.activeShapeKeyIndex = 2;

  const edit = toEdit(mesh);
  const recreated = fromEdit(edit);
  assert.deepEqual(toEdit(recreated), edit, 'edit conversion keeps every key field and coordinate');
  const restored = loadProject(saveProject({ objects: [{ name: 'Mesh', mesh }], collections: [], active: 'Mesh', selected: ['Mesh'] }));
  assert.deepEqual(toEdit(restored.objects[0].mesh), edit, 'project codec keeps Map-backed key coordinates');

  const bytes = exportGLB({ objects: [{ name: 'Mesh', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], mesh }], materials: [] });
  const imported = importGLB(bytes).objects[0].mesh;
  assert.deepEqual(imported.shapeKeys.map(key => key.name), ['Basis', 'Smile', 'Blink']);
  close([imported.shapeKeys[1].value], [0.25], 'glTF default Smile weight');
  close([imported.shapeKeys[2].value], [0.5], 'glTF default Blink weight');
  assert.equal(imported.shapeKeys[2].relative_key, 'Basis', 'glTF morph targets use the exported mesh basis');
  const gltfEdit = toEdit(imported);
  closePoints(gltfEdit.shapeKeys[1].coordinates, edit.shapeKeys[1].coordinates, 'glTF Smile target');
  closePoints(gltfEdit.shapeKeys[2].coordinates, [[0, 0, 2], [1, 0, 0], [0, 1, 0]], 'glTF Blink target');
  closePoints(geometry(imported), [[0, 0, 1.25], [1, 0, 0], [0, 1, 0]], 'imported morph default mix');

  const absoluteReference = fixture.evaluation.absolute.KEY_LINEAR;
  const absoluteBlocks = absoluteReference.frames.map((frame, index) => ({
    name: ['Basis', 'Middle', 'End'][index],
    coordinates: absoluteReference.samples.find(sample => sample.time === frame).vertices,
    frame, value: 0, slider_min: 0, slider_max: 1,
    relative_key: 'Basis', vertex_group: '', mute: false, interpolation: 'KEY_LINEAR',
  }));
  const absolute = fromEdit({ verts: basisVerts, edges: [], faces: [[0, 1, 3], [0, 3, 2]],
    shapeKeys: absoluteBlocks, use_relative: false, eval_time: 5 });
  const absoluteImported = importGLB(exportGLB({ objects: [{ name: 'Absolute', mesh: absolute }], materials: [] })).objects[0].mesh;
  close(absoluteImported.shapeKeys.slice(1).map(key => key.value), [0.5, 0], 'absolute glTF default weights');
  closePoints(sortPoints(geometry(absoluteImported)), sortPoints(geometry(absolute, 5)),
    'absolute glTF default evaluation');
});
