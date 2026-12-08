import test from 'node:test';
import assert from 'node:assert/strict';
import { FormaEngine, FormaParameterError } from '../learn/src/forma/index.js';
import { cube } from '../learn/src/primitives.js';

test('edit cage uses object coordinates, dense face corners and stable geometry buffers', () => {
  const mesh = cube();
  mesh.hidden = { verts: [0], edges: [1], faces: [2] };
  mesh.activeElement = { domain: 'faces', index: 3 };
  const engine = new FormaEngine({ mode: 'EDIT', active: 'Box', selected: ['Box'],
    objects: [{ name: 'Box', location: [4, 5, 6], mesh }] });
  const cage = engine.editOverlay();
  assert.deepEqual(cage.positions, Float32Array.from(mesh.verts.flat()));
  assert.deepEqual(cage.edgePairs, Uint32Array.from(mesh.edges.flat()));
  assert.ok(cage.faceOffsets instanceof Uint32Array && cage.faceIndices instanceof Uint32Array);
  assert.equal(cage.faceOffsets.length, mesh.faces.length + 1);
  assert.equal(cage.faceOffsets.at(-1), cage.faceIndices.length);
  mesh.faces.forEach((face, i) => {
    const corners = cage.faceIndices.subarray(cage.faceOffsets[i], cage.faceOffsets[i + 1]);
    assert.deepEqual([...corners], face);
  });
  assert.deepEqual(cage.hidden, mesh.hidden);
  assert.deepEqual(cage.activeElement, mesh.activeElement);
  engine.execute('forma.select', { domain: 'VERT', ids: [3], active: 3 });
  const selected = engine.editOverlay();
  assert.deepEqual(selected.vertices, [3]);
  assert.deepEqual(selected.activeElement, { domain: 'verts', index: 3 });
  for (const key of ['positions', 'edgePairs', 'faceIndices', 'faceOffsets']) assert.equal(selected[key], cage[key]);
  engine.execute('transform.translate', { value: [2, 0, 0] });
  const moved = engine.editOverlay();
  assert.notEqual(moved.positions, selected.positions);
  assert.equal(moved.positions[9], cage.positions[9] + 2);
  assert.equal(moved.faceIndices, cage.faceIndices);
  engine.undo();
  assert.deepEqual(engine.editOverlay().positions, cage.positions);
  engine.execute('object.mode_set', { mode: 'OBJECT' });
  assert.equal(engine.editOverlay(), null);
});

test('RNA modifier descriptors drive scalar and vector writes, clamping and atomic validation', () => {
  const engine = new FormaEngine({ active: 'Box', selected: ['Box'], objects: [{ name: 'Box', mesh: cube() }] });
  const id = 'object.modifier_set_property';
  const set = (modifier, property, value) => engine.execute(id, { modifier, property, value });
  const stored = name => JSON.parse(engine.saveDesign()).scene.objects[0].modifiers.find(mod => mod.name === name);
  for (const type of ['MIRROR', 'UV_WARP', 'BEVEL', 'TRIANGULATE']) engine.execute('object.modifier_add', { type, name: type });
  assert.equal(engine.describeModifier('UNKNOWN'), null);
  const property = (type, id) => engine.describeModifier(type).find(param => param.id === id);
  const quad = property('TRIANGULATE', 'quad_method');
  assert.ok(quad.enumItems.some(item => item.id === 'SHORTEST_DIAGONAL'));
  set('TRIANGULATE', 'quad_method', 'SHORTEST_DIAGONAL');
  assert.equal(stored('TRIANGULATE').quad_method, 'SHORTEST_DIAGONAL');
  const segments = property('BEVEL', 'segments');
  set('BEVEL', 'segments', segments.hardMax + 1);
  assert.equal(stored('BEVEL').segments, segments.hardMax);
  set('BEVEL', 'width', 0.125);
  assert.equal(stored('BEVEL').amount, 0.125);
  set('MIRROR', 'use_mirror_merge', false);
  assert.equal(stored('MIRROR').merge, false);
  set('MIRROR', 'use_axis', [false, true, true]);
  assert.deepEqual(['axis_x', 'axis_y', 'axis_z'].map(key => stored('MIRROR')[key]), [false, true, true]);
  set('UV_WARP', 'offset', [0.25, -0.75]);
  assert.deepEqual(stored('UV_WARP').offset, [0.25, -0.75]);
  const before = engine.saveDesign(), snapshot = engine.snapshot();
  for (const [modifier, prop, value, paramId, reason] of [
    ['MIRROR', 'use_axis', [0, 1, 1], 'value', 'wrong-type'],
    ['UV_WARP', 'offset', [0], 'value', 'wrong-type'],
    ['BEVEL', 'segments', 1.5, 'value', 'wrong-type'],
    ['TRIANGULATE', 'quad_method', 'INVALID', 'value', 'unknown-enum-value'],
    ['BEVEL', 'type', 'MIRROR', 'property', 'unknown-parameter'],
  ]) {
    assert.throws(() => set(modifier, prop, value), error => error instanceof FormaParameterError &&
      error.commandId === id && error.paramId === paramId && error.reason === reason);
    assert.equal(engine.snapshot(), snapshot);
    assert.equal(engine.saveDesign(), before);
  }
});
