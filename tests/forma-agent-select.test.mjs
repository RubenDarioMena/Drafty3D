import assert from 'node:assert/strict';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/index.js';
import { evaluateSelector, FormaSelectError, parseSelector, select } from '../learn/src/forma-agent/index.js';

function primitive(name, params) {
  const engine = new FormaEngine();
  engine.execute(`mesh.primitive_${name}_add`, params);
  return engine;
}

function edit(engine) {
  engine.execute('object.mode_set', { mode: 'EDIT' });
  return engine.editOverlay();
}

const ids = (cage, domain, text, options) => evaluateSelector(cage, domain, parseSelector(text), options);

test('face directions, precedence, centers and vertex projection on a cube', () => {
  const cage = edit(primitive('cube', { size: 2 }));
  const faces = text => ids(cage, 'faces', text);
  const verts = text => ids(cage, 'verts', text);
  const top = faces('top'), bottom = faces('bottom');
  assert.equal(top.length, 1);
  assert.equal(bottom.length, 1);
  assert.equal(faces('sides').length, 4);
  assert.deepEqual(faces('top or bottom'), [...top, ...bottom].sort((a, b) => a - b));
  assert.equal(faces('not top').length, 5);
  assert.deepEqual(faces('top or bottom and not bottom'), top);
  assert.deepEqual(faces('(top or bottom) and not top'), bottom);
  assert.deepEqual(faces('not not top'), top);
  assert.deepEqual(faces('top or (top and bottom)'), top);
  assert.deepEqual(faces('normal(0, 0, 10) tol=5 and area>3.9 and sides=4'), top);
  assert.deepEqual(faces('max z and z>=+1e0'), top);
  assert.deepEqual(faces('min x and x<-.5'), faces('left'));
  assert.deepEqual(faces('z>0'), top);
  assert.equal(verts('z>0').length, 4);
  assert.deepEqual(verts('top and not bottom'), verts('z>0'));
  assert.equal(verts('vertical').length, 8);
  assert.equal(verts('top_rim').length, 4);
  assert.equal(verts('near (0, 0, 1) r=1.5').length, 4);
  assert.deepEqual(verts('near (1, 1, 1)'), verts('x>0 and y>0 and z>0'));
});

test('cylinder caps, side walls, dihedrals and nearest center', () => {
  const cage = edit(primitive('cylinder', { vertices: 32, radius: 1, depth: 2 }));
  const edges = text => ids(cage, 'edges', text);
  const faces = text => ids(cage, 'faces', text);
  const top = edges('top_rim'), bottom = edges('bottom_rim');
  assert.equal(top.length, 32);
  assert.equal(bottom.length, 32);
  assert.equal(edges('vertical').length, 32);
  assert.equal(edges('horizontal').length, 64);
  assert.equal(faces('sides').length, 32);
  assert.deepEqual(edges('between(top, sides)'), top);
  assert.deepEqual(edges('between((top or bottom) and not bottom, sides)'), top);
  assert.deepEqual(edges('sharp(30)'), [...top, ...bottom].sort((a, b) => a - b));
  assert.deepEqual(faces('near (0, 0, 1.1)'), faces('top'));
});

test('selectors use the object transform and script units', () => {
  const engine = primitive('cube', { size: 2, rotation: [Math.PI / 2, 0, 0] });
  const cage = edit(engine);
  const originalTop = ids(cage, 'faces', 'top');
  const worldTop = ids(cage, 'faces', 'back');
  assert.notDeepEqual(originalTop, worldTop);
  assert.deepEqual(select(engine, 'Cube', 'faces', 'top'), worldTop);
  assert.deepEqual(ids(cage, 'faces', 'top', { transform: { rotation: [Math.PI / 2, 0, 0] } }), worldTop);

  const metric = primitive('cube', { size: 2 });
  metric.execute('forma.set_units', { units: 'mm' });
  assert.deepEqual(select(metric, 'Cube', 'faces', 'z>500 and area>3900000', { unitScale: 1000 }), originalTop);
  assert.deepEqual(ids(cage, 'faces', 'z>500 and area>7900000',
    { transform: { location: [0, 0, 0.25], scale: [2, 1, 0.5] }, unitScale: 1000 }), originalTop);
});

test('face extrema include centers within one ten-thousandth of the cage diagonal', () => {
  const engine = new FormaEngine();
  engine.execute('forma.mesh_from_data', {
    vertices: [[0, 0, 1], [1, 0, 1], [0, 1, 1],
      [0, 0, 0.9999], [1, 0, 0.9999], [0, 1, 0.9999],
      [0, 0, 0.999], [1, 0, 0.999], [0, 1, 0.999]],
    faces: [[0, 1, 2], [3, 4, 5], [6, 7, 8]],
  });
  assert.deepEqual(ids(edit(engine), 'faces', 'max z'), [0, 1]);
});

test('loops and rings from the nearest edge agree with the Forma operators', () => {
  const engine = primitive('uv_sphere', { radius: 1, segments: 12, ring_count: 8 });
  const cage = edit(engine);
  engine.execute('mesh.select_mode', { type: 'EDGE' });
  const seed = 40;
  const [a, b] = cage.edgePairs.subarray(2 * seed, 2 * seed + 2);
  // A point off-center on the segment still chooses this edge.
  const point = [0, 1, 2].map(i => 0.75 * cage.positions[3 * a + i] + 0.25 * cage.positions[3 * b + i]);
  for (const kind of ['loop', 'ring']) {
    engine.execute('forma.select', { domain: 'EDGE', ids: [seed], operation: 'SET' });
    engine.execute(`mesh.select_edge_${kind}_multi`);
    const expected = engine.editOverlay().edges;
    assert.ok(expected.length > 1);
    assert.deepEqual(ids(cage, 'edges', `${kind} near (${point.join(',')})`), expected);
  }
});

test('boundaries and empty selections report what exists in the requested domain', () => {
  const cage = edit(primitive('plane', { size: 2 }));
  assert.equal(ids(cage, 'edges', 'boundary').length, 4);
  assert.equal(ids(cage, 'verts', 'boundary').length, 4);
  for (const [domain, text, message] of [
    ['faces', 'bottom', 'select faces bottom: 0 faces; normals: +Z(1) -Z(0) sides(0)'],
    ['edges', 'vertical', 'select edges vertical: 0 edges; vertical(0) horizontal(4) boundary(4)'],
    ['verts', 'z>0', 'select verts z>0: 0 verts; bbox: [-1,-1,0]..[1,1,0]'],
  ]) {
    assert.throws(() => ids(cage, domain, text), { name: 'FormaSelectError', message });
  }
});

test('the parser reports the offending column and recognizes tag names', () => {
  assert.throws(() => parseSelector('(top  '), { name: 'FormaSelectError', message: "selector col 7: expected ')'" });
  assert.throws(() => parseSelector('near (1, @, 3)'), { name: 'FormaSelectError', message: 'selector col 10: expected number' });
  assert.throws(() => parseSelector('top bottom'), { name: 'FormaSelectError', message: 'selector col 5: expected end of selector' });
  assert.equal(parseSelector('tag:upper.cap_1').name, 'upper.cap_1');
  assert.throws(() => ids(edit(primitive('cube')), 'faces', 'tag:upper.cap_1'),
    { name: 'FormaSelectError', message: 'tag:upper.cap_1: not implemented yet' });
});

test('select changes the active edit object and supports SET, EXTEND, SUBTRACT and normal history', () => {
  const engine = primitive('cube', { size: 2 });
  engine.execute('mesh.primitive_cylinder_add', { vertices: 32 });
  edit(engine);

  const top = select(engine, 'Cube', 'faces', 'top');
  assert.equal(engine.editOverlay().object, 'Cube');
  assert.equal(engine.snapshot().selectMode, 'FACE');
  assert.deepEqual(engine.editOverlay().faces, top);
  const bottom = select(engine, 'Cube', 'faces', 'bottom', { operation: 'EXTEND' });
  const both = [...top, ...bottom].sort((a, b) => a - b);
  assert.deepEqual(engine.editOverlay().faces, both);
  assert.deepEqual(select(engine, 'Cube', 'faces', 'top', { operation: 'SUBTRACT' }), top);
  assert.deepEqual(engine.editOverlay().faces, bottom);
  assert.equal(engine.snapshot().history.lastCommand.id, 'forma.select');
  assert.equal(engine.snapshot().history.lastCommand.params.operation, 'SUBTRACT');
  assert.ok(engine.undo());
  assert.deepEqual(engine.editOverlay().faces, both);
  assert.ok(engine.redo());
  assert.deepEqual(engine.editOverlay().faces, bottom);
  assert.throws(() => select(engine, 'Cube', 'faces', 'top and bottom'), FormaSelectError);
  assert.deepEqual(engine.editOverlay().faces, bottom);
});
