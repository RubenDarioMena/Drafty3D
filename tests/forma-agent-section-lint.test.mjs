import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { FormaEngine } from '../learn/src/forma/index.js';
import { cube, plane, torus, uvSphere } from '../learn/src/primitives.js';
import { formatLint, formatSection, lint, section } from '../learn/src/forma-agent/index.js';

const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

function signedArea(loop, axis = 2) {
  const u = (axis + 1) % 3, v = (axis + 2) % 3;
  return loop.reduce((sum, point, i) => {
    const next = loop[(i + 1) % loop.length];
    return sum + (point[u] * next[v] - next[u] * point[v]) / 2;
  }, 0);
}

test('a two-meter cube has a square section and positive winding on every axis', () => {
  const mesh = cube();
  for (const [i, axis] of ['x', 'y', 'z'].entries()) {
    const result = section(mesh, { axis, value: 0 });
    assert.equal(result.loops.length, 1);
    assert.equal(result.closed, true);
    assert.equal(result.area, 4);
    assert.equal(result.perimeter, 8);
    assert.equal(signedArea(result.loops[0], i), 4);
    assert.ok(result.loops[0].every(point => point[i] === 0));
    assert.equal(formatSection('base', axis, 0, result), `section base ${axis}=0: loops=1 area=4 perimeter=8`);
  }
});

test('the exact Boolean cut uses a clockwise hole with the area of a 32-gon', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add', { size: 2 });
  engine.execute('mesh.primitive_cylinder_add', { radius: 0.5, depth: 3, vertices: 32 });
  engine.execute('object.select_set', { name: 'Cube' });
  engine.execute('object.modifier_add', { type: 'BOOLEAN' });
  engine.execute('object.modifier_set_property', { modifier: 'Boolean', property: 'object', value: 'Cylinder' });
  const result = section(engine.evaluatedMesh('Cube'), { value: 0 });
  const holeArea = 16 * 0.5 ** 2 * Math.sin(2 * Math.PI / 32);
  assert.equal(result.loops.length, 2);
  assert.equal(result.closed, true);
  const [hole, outer] = result.loops.map(loop => signedArea(loop)).sort((a, b) => a - b);
  close(outer, 4);
  close(hole, -holeArea, 1e-7);
  close(result.area, 4 - holeArea, 1e-7);
  close(result.perimeter, 8 + 32 * Math.sin(Math.PI / 32), 1e-7);
});

test('the torus midplane welds shared edges into two contours and a missed plane is empty', () => {
  const mesh = torus();
  const result = section(mesh, { value: 0 });
  assert.equal(result.closed, true);
  assert.equal(result.loops.length, 2);
  const [hole, outer] = result.loops.map(loop => signedArea(loop)).sort((a, b) => a - b);
  const polygonFactor = 24 * Math.sin(2 * Math.PI / 48);
  close(hole, -polygonFactor * 0.75 ** 2);
  close(outer, polygonFactor * 1.25 ** 2);
  close(result.area, outer + hole);
  assert.deepEqual(section(mesh, { value: 2 }), { loops: [], area: 0, perimeter: 0, closed: true });
});

test('coplanar sections discard triangulation diagonals and open cuts contribute perimeter', () => {
  const cap = section(cube(), { value: 1 });
  assert.deepEqual([cap.loops.length, cap.area, cap.perimeter, cap.closed], [1, 4, 8, true]);
  const strip = section(plane(), { axis: 'x', value: 0 });
  assert.deepEqual([strip.loops.length, strip.area, strip.perimeter, strip.closed], [1, 0, 2, false]);
});

test('a cut welds near-coincident endpoints across disconnected face buffers', () => {
  const mesh = cube();
  const verts = [], faces = [];
  for (const [i, face] of mesh.faces.entries()) {
    faces.push(face.map(vertex => verts.push(mesh.verts[vertex].map(x => x + i * 1e-10)) - 1));
  }
  const result = section({ verts, faces }, { value: 0 });
  assert.deepEqual([result.loops.length, result.closed], [1, true]);
  close(result.area, 4, 1e-8);
  close(result.perimeter, 8, 1e-8);
});

test('a healthy evaluated cube produces no diagnostics or text', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add');
  const warnings = lint({ base: engine.evaluatedMesh('Cube') });
  assert.deepEqual(warnings, []);
  assert.equal(formatLint(warnings), '');
});

test('joining separated cubes reports the smaller floating shell unless expected', () => {
  const engine = new FormaEngine({ objects: [
    { name: 'base', mesh: cube() },
    { name: 'small', mesh: cube({ size: 1 }), location: [4, 0, 0] },
  ], active: 'base', selected: ['base', 'small'] });
  engine.execute('object.join');
  const meshes = { base: engine.evaluatedMesh('base') };
  const warnings = lint(meshes);
  assert.equal(warnings.length, 1);
  const [warning] = warnings;
  assert.deepEqual([warning.object, warning.code, warning.message], ['base', 'FLOATING', 'shells=2']);
  assert.ok(warning.at[0] >= 3.5);
  assert.deepEqual(lint(meshes, { expectShells: { base: 2 } }), []);
});

test('lint reports one intersection per object and ignores hidden, touching and distant parts', () => {
  const engine = new FormaEngine({ objects: [
    { name: 'base', mesh: cube() },
    { name: 'deep', mesh: cube(), location: [0.5, 0, 0] },
    { name: 'shallow', mesh: cube(), location: [-1.5, 0, 0] },
    { name: 'touch', mesh: cube(), location: [2.5, 0, 0] },
    { name: 'far', mesh: cube(), location: [0, 9, 0] },
    { name: 'hidden', mesh: cube(), hidden: true },
  ] });
  const names = ['base', 'deep', 'shallow', 'touch', 'far', 'hidden'];
  const meshes = new Map(names.map(name => [name, engine.evaluatedMesh(name)]));
  meshes.get('hidden').hidden = true;
  const warnings = lint(meshes);
  assert.deepEqual(warnings.map(w => w.object).sort(), ['base', 'deep', 'shallow']);
  assert.ok(warnings.every(w => w.code === 'INTERPENETRATING' && w.at.every(Number.isFinite)));
  assert.equal(warnings.find(w => w.object === 'base').message, 'with deep');
});

test('lint distinguishes solid containment from a part sitting inside a torus hole', () => {
  const center = cube({ size: 0.2 });
  const contained = lint({ base: cube(), center });
  assert.deepEqual(contained.map(w => [w.object, w.code]), [
    ['base', 'INTERPENETRATING'], ['center', 'INTERPENETRATING'],
  ]);
  assert.deepEqual(lint({ ring: torus(), center }), []);
});

test('inward rays measure a 0.5 mm Solidify wall in document units', () => {
  const engine = new FormaEngine();
  engine.execute('forma.set_units', { units: 'mm' });
  engine.execute('mesh.primitive_cube_add', { size: 0.1 });
  // Rounded corners keep the Simple Solidify offset close to the intended
  // thickness, including where vertex normals differ from face normals.
  engine.execute('object.modifier_add', { type: 'BEVEL' });
  engine.execute('object.modifier_set_property', { modifier: 'Bevel', property: 'width', value: 0.01 });
  engine.execute('object.modifier_set_property', { modifier: 'Bevel', property: 'segments', value: 16 });
  engine.execute('object.modifier_add', { type: 'SOLIDIFY' });
  engine.execute('object.modifier_set_property', { modifier: 'Solidify', property: 'thickness', value: 0.0005 });
  const meshes = { box: engine.evaluatedMesh('Cube') };
  const options = { units: 'mm', expectShells: { box: 2 } };
  const warnings = lint(meshes, options);
  assert.equal(warnings.length, 1);
  const [warning] = warnings;
  assert.equal(warning.code, 'THIN_WALL');
  const [, min, p1] = /^min=([\d.]+) p1=([\d.]+)$/.exec(warning.message);
  close(Number(min), 0.5, 0.01);
  close(Number(p1), 0.5, 0.01);
  assert.ok(Number(p1) >= Number(min));
  assert.ok(warning.at.some(value => Math.abs(value) > 1));
  assert.match(formatLint(warnings), /^lint box THIN_WALL: min=[\d.]+ p1=[\d.]+ near \([^\n]+\)$/);
  assert.deepEqual(lint(meshes, { ...options, thinWallThreshold: 0.45 }), []);
  const [centimeters] = lint(meshes, { ...options, units: 'cm' });
  assert.match(centimeters.message, /^min=0\.049\d+ p1=/);
});

test('inverting an evaluated cube with mesh.flip_normals reports FLIPPED', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add');
  engine.execute('object.mode_set', { mode: 'EDIT' });
  engine.execute('mesh.select_all', { action: 'SELECT' });
  engine.execute('mesh.flip_normals');
  const warnings = lint({ base: engine.evaluatedMesh('Cube') });
  assert.equal(warnings.length, 1);
  assert.deepEqual(warnings[0], { code: 'FLIPPED', object: 'base', message: 'signedVolume=-8', at: [-1, -1, -1] });
});

test('closed volume keeps its sign far from the world origin', () => {
  const mesh = cube();
  mesh.verts = mesh.verts.map(([x, y, z]) => [x + 1e10, y + 3e10, z - 2e10]);
  assert.deepEqual(lint({ base: mesh }), []);
  mesh.faces = mesh.faces.map(face => face.toReversed());
  assert.equal(lint({ base: mesh })[0]?.message, 'signedVolume=-8');
});

test('only the shortest tiny edge is reported, with its midpoint', () => {
  const mesh = {
    verts: [[0, 0, 0], [1e-7, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1e-6], [0, 1, 0]],
    faces: [[0, 1, 2], [0, 2, 3, 5]],
    edges: [[3, 4]],
  };
  assert.deepEqual(lint({ base: mesh }), [{ code: 'TINY_EDGE', object: 'base', message: 'length=1e-7', at: [5e-8, 0, 0] }]);
});

test('a warped n-gon is reported, while a planar n-gon and warped quad pass', () => {
  const verts = [[-1, 0, 0], [-0.5, -1, 0], [0.5, -1, 0], [1, 0, 0], [0, 1, 0.2]];
  const warped = { verts, faces: [[0, 1, 2, 3, 4]] };
  const planar = { ...warped, verts: verts.map(([x, y]) => [x, y, 0]) };
  const quad = { verts, faces: [[0, 2, 3, 4]] };
  const warnings = lint({ warped, planar, quad });
  assert.equal(warnings.length, 1);
  const [warning] = warnings;
  assert.deepEqual([warning.object, warning.code, warning.at], ['warped', 'NONPLANAR_NGON', verts[4]]);
  assert.match(warning.message, /^deviation=/);
});

test('lint on a healthy 19,968-triangle sphere stays under 50 ms after warmup', t => {
  const sphere = uvSphere({ segments: 104, ring_count: 97 });
  assert.equal(sphere.faces.reduce((sum, face) => sum + face.length - 2, 0), 19_968);
  const engine = new FormaEngine({ objects: [{ name: 'sphere', mesh: sphere }] });
  const meshes = { sphere: engine.evaluatedMesh('sphere') };
  for (let i = 0; i < 5; i++) lint(meshes);
  const times = Array.from({ length: 9 }, () => {
    const start = performance.now();
    const warnings = lint(meshes);
    const elapsed = performance.now() - start;
    assert.deepEqual(warnings, []);
    return elapsed;
  });
  const median = times.slice().sort((a, b) => a - b)[4];
  t.diagnostic(`Warm runs: ${times.map(time => time.toFixed(2)).join(', ')} ms. Median ${median.toFixed(2)} ms.`);
  // The median leaves room for pauses while the rest of the suite is running.
  if (!process.env.CI) assert.ok(median < 50, `lint median ${median.toFixed(2)} ms exceeded 50 ms`);
});
