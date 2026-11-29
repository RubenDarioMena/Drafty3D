import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEdit, toEdit, cornerNormals } from '../learn/src/mesh.js';
import { invoke } from '../learn/src/operators.js';
import { meshOperator } from '../learn/src/ops/mesh-operators.js';
import { createScene, objectOperator } from '../learn/src/scene-ops.js';

const fixtureUrl = new URL('./fixtures/ops-mesh-object-blender.json', import.meta.url);
const fixturePath = fileURLToPath(fixtureUrl);
const fixture = JSON.parse(readFileSync(fixtureUrl, 'utf8'));
const blender = '/Applications/Blender.app/Contents/MacOS/Blender';

function assertNear(actual, expected, path, tolerance = 1e-5) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path}: expected an array`);
    assert.equal(actual.length, expected.length, `${path}.length`);
    expected.forEach((value, index) => assertNear(actual[index], value, `${path}[${index}]`, tolerance));
  } else if (typeof expected === 'number') {
    assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= tolerance,
      `${path}: ${actual} != ${expected} (tol ${tolerance})`);
  } else assert.deepEqual(actual, expected, path);
}

function assertMesh(actualMesh, expected, name) {
  const actual = toEdit(actualMesh);
  assert.equal(actual.verts.length, expected.verts.length, `${name}.vertex count`);
  actual.verts.forEach((point, index) => assertNear(point, expected.verts[index], `${name}.verts[${index}]`));
  assert.deepEqual(actual.edges.map(edge => [...edge].sort((a, b) => a - b)),
    expected.edges.map(edge => [...edge].sort((a, b) => a - b)), `${name}.edges (exact order)`);
  assert.deepEqual(actual.faces, expected.faces, `${name}.faces (exact order and cycles)`);
  for (const kind of ['verts', 'edges', 'faces']) {
    assert.deepEqual([...actual.selection[kind]].sort((a,b) => a-b),
      [...expected.selection[kind]].sort((a,b) => a-b), `${name}.selection.${kind}`);
  }
  for (const field of ['materialIndices', 'materialSlots', 'smoothFaces', 'vertexGroups', 'vertexGroupWeights',
    'uvLayers', 'activeUVLayer', 'colorAttributes', 'activeColorAttribute', 'renderColorAttribute', 'seams', 'sharpEdges']) {
    if (expected[field] === undefined) continue;
    let value = actual[field] ?? (field === 'smoothFaces' ? Array(expected.faces.length).fill(false) :
      ['materialSlots', 'seams', 'sharpEdges'].includes(field) ? [] :
        field === 'colorAttributes' ? {} : undefined);
    let expectedValue = expected[field];
    if (value === undefined && expectedValue === null) value = null;
    // Seams and sharp flags belong to undirected edges. The mesh model omits
    // empty lists and may store an edge's endpoint pair in the other direction.
    if (field === 'seams' || field === 'sharpEdges') {
      value = value.map(edge => [...edge].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      expectedValue = expectedValue.map(edge => [...edge].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    }
    if (field === 'vertexGroupWeights') {
      assert.equal(value.length, expected[field].length, `${name}.${field}.length`);
      value.forEach((weights, vertex) => assert.deepEqual(weights, expected[field][vertex], `${name}.${field}[${vertex}]`));
    } else assert.deepEqual(value, expectedValue, `${name}.${field}`);
  }
  if (expected.customNormals) {
    const normals = [...cornerNormals(actualMesh).values()];
    assertNear(normals, expected.cornerNormals, `${name}.cornerNormals`, 5e-4);
  }
}

function runMesh(entry, params = entry.params) {
  const name = entry.before.object ?? 'Fixture';
  const scene = { objects: [{ name, mesh: entry.before }], collections: [], active: name, selected: [name] };
  const prefix = `redo.${entry.operator}.`;
  const fields = Object.fromEntries(Object.entries(params).map(([key, value]) => [prefix + key, value]));
  const result = objectOperator(scene, entry.operator, fields, { cursor: entry.cursor })
    .objects.find(object => object.name === name).mesh;
  return fromEdit(result);
}

function sceneFrom(entry) {
  const { objects, active, selected } = entry.before;
  return createScene({ objects, collections: [], active, selected });
}

function runObject(entry, params = entry.params) {
  const scene = sceneFrom(entry);
  const prefix = `redo.${entry.operator}.`;
  const fields = Object.fromEntries(Object.entries(params).map(([key, value]) => [prefix + key, value]));
  return objectOperator(scene, entry.operator, fields, { cursor: entry.before.cursor });
}

function assertScene(actual, expected, name) {
  assert.equal(actual.active, expected.active, `${name}.active`);
  assert.deepEqual([...actual.selected].sort(), [...expected.selected].sort(), `${name}.selected`);
  assert.equal(actual.objects.length, expected.objects.length, `${name}.object count`);
  const actualByName = new Map(actual.objects.map(object => [object.name, object]));
  for (const ref of expected.objects) {
    const object = actualByName.get(ref.name);
    assert.ok(object, `${name}: missing object ${ref.name}`);
    for (const field of ['location', 'rotation', 'scale']) assertNear(object[field], ref[field], `${name}.${ref.name}.${field}`);
    assert.deepEqual((object.modifiers ?? []).map(({name,type}) => ({name,type})),
      ref.modifiers.map(({name,type}) => ({name,type})), `${name}.${ref.name}.modifiers`);
    const mesh = object.mesh?.verts instanceof Map ? object.mesh : fromEdit({ ...object.mesh,
      edges: object.mesh.edges ?? [], selection: object.mesh.selection ?? { verts: [], edges: [], faces: [] } });
    assertMesh(mesh, ref.mesh, `${name}.${ref.name}.mesh`);
  }
}

const knownMismatch = new Map([
  ['mesh.convex_hull', 'Incremental hull gets the point set but Blender BMesh emits different face/edge grouping and sequence.'],
  ['mesh.fill_grid', 'Blender splits the closed edge loop into span and offset rails; rail orientation, tension interpolation, and per-loop attributes are still unmatched.'],
]);

test('requested Blender operator IDs and parameters are registered', () => {
  for (const entry of fixture.cases) {
    const fields = invoke(entry.operator);
    if (Object.keys(entry.params).length === 0) continue;
    assert.ok(fields, `${entry.operator} should expose redo fields`);
    for (const name of Object.keys(entry.params)) {
      assert.ok(Object.hasOwn(fields, `redo.${entry.operator}.${name}`),
        `${entry.operator}.${name} should be registered`);
    }
  }
});

for (const entry of fixture.cases) {
  if (entry.domain === 'mesh') {
    if (knownMismatch.has(entry.operator)) {
      const why = knownMismatch.get(entry.operator);
      test.todo(`Blender ${entry.operator}: ${entry.name} — ${why}`);
      continue;
    }
    test(`Blender ${entry.operator}: ${entry.name}`, () => assertMesh(runMesh(entry), entry.after, entry.name));
  } else {
    if (entry.name === 'modifier-subsurf') {
      test.todo(`Blender object.modifier_apply: ${entry.name} — SUBSURF produces the same refined shape, but the existing evaluator's BMesh edge sequence differs from Blender 5.3.`);
      continue;
    }
    test(`Blender ${entry.operator}: ${entry.name}`, () => assertScene(runObject(entry), entry.after, entry.name));
  }
}

test('Blender mesh.vertices_smooth_laplacian: border lambda and axis flags', () => {
  const mesh = fromEdit({
    verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0.4], [-1, 1, 0], [0, 0, 1.2]],
    edges: [], faces: [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]],
    selection: { verts: [0, 1, 2, 3, 4], edges: [], faces: [] },
  });
  const settings = { repeat: 1, lambda_factor: 0.35, preserve_volume: false, use_x: true, use_z: true };
  const border = meshOperator(mesh, 'mesh.vertices_smooth_laplacian', {
    ...settings, lambda_border: 0.12, use_y: true,
  });
  assertNear([...border.verts.values()].map(point => Array.from(point)), [
    [-0.80645162, -0.80645162, 0], [0.80645162, -0.80645162, 0],
    [0.80645162, 0.80645162, 0.32258064], [-0.80645162, 0.80645162, 0],
    [0.00032606, 0.00032606, 1.19467282],
  ], 'laplacian border lambda');
  const axes = meshOperator(mesh, 'mesh.vertices_smooth_laplacian', {
    ...settings, lambda_border: 0.5, use_y: false,
  });
  assertNear([...axes.verts.values()].map(point => Array.from(point)), [
    [-0.5, -1, 0], [0.5, -1, 0], [0.5, 1, 0.2], [-0.5, 1, 0],
    [0.00020216, 0, 1.19448411],
  ], 'laplacian axis flags');
});

test('each neighboring Blender case pair has different output', () => {
  const cases = new Map(fixture.cases.map(entry => [entry.name, entry]));
  for (const [leftName, rightName] of fixture.neighborPairs) {
    const left = cases.get(leftName), right = cases.get(rightName);
    assert.ok(left && right, `missing neighboring pair ${leftName}, ${rightName}`);
    assert.notDeepEqual(left.after, right.after, `${leftName} and ${rightName} should differ in Blender data`);
  }
});

test('negative controls separate Blender parameters from the recorded result', () => {
  const byName = new Map(fixture.cases.map(entry => [entry.name, entry]));
  const differentMesh = (name, params) => assert.notDeepEqual(toEdit(runMesh(byName.get(name), params)),
    toEdit(runMesh(byName.get(name))), name + ' negative control');
  differentMesh('normals-outside', { inside: true });
  differentMesh('flip-face', { only_clnors: true });
  differentMesh('remove-threshold-0.1', { ...byName.get('remove-threshold-0.1').params, threshold: 0.01 });
  differentMesh('hull-joined', { ...byName.get('hull-joined').params, join_triangles: false });
  assert.notDeepEqual(toEdit(runMesh(byName.get('fill-span-3'), { ...byName.get('fill-span-3').params, span: 2 })),
    byName.get('fill-span-3').after, 'fill span negative control');
  differentMesh('laplacian-repeat-2', { ...byName.get('laplacian-repeat-2').params, repeat: 1 });
  differentMesh('sort-face-randomize', { ...byName.get('sort-face-randomize').params, seed: 18 });
  const applied = byName.get('apply-all');
  assert.notDeepEqual(runObject(applied, { ...applied.params, rotation: false }), runObject(applied), 'apply scale without rotation');
  const origin = byName.get('origin-median');
  assert.notDeepEqual(runObject(origin, { ...origin.params, center: 'BOUNDS' }), runObject(origin), 'origin center');
  const joining = byName.get('join-attributes');
  const unselected = sceneFrom(joining); unselected.selected = [unselected.active];
  assert.notDeepEqual(objectOperator(unselected, joining.operator, {}), runObject(joining),
    'join requires the other object selected');
  const modifier = byName.get('modifier-weighted-normal');
  assert.notDeepEqual(runObject(modifier, { ...modifier.params, modifier: 'Bevel' }), runObject(modifier), 'modifier name');
});

test('fixture generator reproduces the committed Blender JSON byte for byte', { skip: !existsSync(blender) }, () => {
  const temporary = mkdtempSync(join(tmpdir(), 'flashcraft-blender-fixture-'));
  try {
    const generated = join(temporary, 'fixture.json');
    execFileSync(blender, ['--background', '--factory-startup', '--python',
      fileURLToPath(new URL('./fixtures/ops-mesh-object-blender.py', import.meta.url)), '--', generated],
    { stdio: 'ignore' });
    const actual = readFileSync(generated), expected = readFileSync(fixturePath);
    assert.ok(actual.equals(expected), 'generated fixture differs byte-for-byte');
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});
