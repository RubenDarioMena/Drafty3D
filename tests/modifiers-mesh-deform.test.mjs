import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { bindMeshDeform, evaluateMeshDeform } from '../learn/src/modifiers/mesh-deform.js';

const fixturePath = new URL('./fixtures/modifiers-mesh-deform-blender.json', import.meta.url);
const fixtureScript = new URL('./fixtures/modifiers-mesh-deform-blender.py', import.meta.url);
const fixtureBytes = readFileSync(fixturePath);
const { cases } = JSON.parse(fixtureBytes);
const blenderDefault = '/Applications/Blender.app/Contents/MacOS/Blender';
const blender = process.env.BLENDER_BIN ?? (existsSync(blenderDefault) ? blenderDefault : 'blender');
const blenderAvailable = Boolean(spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout);
const FLOAT32_RELATIVE_EPSILON = 2 ** -23;

function build(data) {
  const mesh = new Mesh();
  const ids = data.verts.map(point => mesh.addVert(point));
  for (const face of data.faces) mesh.addFace(face.map(index => ids[index]));
  mesh.vertexGroups = [...(data.vertex_groups ?? [])];
  for (const [index, weight] of (data.vertex_group_weights ?? []).entries()) {
    if (weight !== null && weight !== undefined) mesh.setVertexGroupWeight(ids[index], mesh.vertexGroups[0], weight);
  }
  if (data.transform) mesh.transform = structuredClone(data.transform);
  return mesh;
}

function evaluate(entry, settings = entry.settings) {
  const source = build(entry.base);
  const cageBind = build(entry.cage_bind);
  const bindData = bindMeshDeform(source, cageBind, settings);
  return evaluateWithBind(entry, settings, bindData);
}

function evaluateWithBind(entry, settings, bindData) {
  const source = build(entry.base);
  const cage = build(entry.cage_deformed);
  const stack = new ModifierStack(source);
  stack.add('MESH_DEFORM', {
    ...settings,
    is_bound: true,
    bind_data: bindData,
    targets: [{ name: settings.object, mesh: cage, transform: cage.transform }],
  });
  return [...stack.evaluate().verts.values()].map(point => Array.from(point));
}

function maxComponentError(actual, expected) {
  assert.equal(actual.length, expected.length, 'vertex count');
  let error = 0;
  for (let index = 0; index < expected.length; index++) {
    for (let axis = 0; axis < 3; axis++) {
      error = Math.max(error, Math.abs(expected[index][axis] - actual[index][axis]));
    }
  }
  return error;
}

function maxError(actual, expected) {
  assert.equal(actual.length, expected.length, 'vertex count');
  let error = 0;
  for (let index = 0; index < expected.length; index++) {
    error = Math.max(error, Math.hypot(...expected[index].map((value, axis) => value - actual[index][axis])));
  }
  return error;
}

function float32StorageTolerance(...positionSets) {
  let magnitude = 1;
  for (const positions of positionSets) {
    for (const point of positions) for (const value of point) magnitude = Math.max(magnitude, Math.abs(value));
  }
  return magnitude * FLOAT32_RELATIVE_EPSILON;
}

function float32WeightTolerance(rows) {
  let magnitude = 1;
  for (const row of rows) for (const value of row) magnitude = Math.max(magnitude, Math.abs(value));
  // Covers the float reciprocals, row normalization, Float32 phi storage, and final weight normalization.
  return 4 * magnitude * FLOAT32_RELATIVE_EPSILON;
}

function bindInterpolationTolerance(rows, cageVertexCount) {
  let magnitude = 1;
  for (const row of rows) for (const value of row) magnitude = Math.max(magnitude, Math.abs(value));
  // Each of eight trilinear corners rounds its product and accumulation; the cage-row normalization then sums each influence.
  return (2 * 8 + cageVertexCount + 1) * magnitude * FLOAT32_RELATIVE_EPSILON;
}

function compareRows(actual, expected, tolerance, message) {
  assert.equal(actual.length, expected.length, `${message}: row count`);
  let error = 0;
  for (let row = 0; row < expected.length; row++) {
    assert.equal(actual[row].length, expected[row].length, `${message}: row ${row} width`);
    for (let column = 0; column < expected[row].length; column++) {
      error = Math.max(error, Math.abs(actual[row][column] - expected[row][column]));
    }
  }
  assert.ok(error <= tolerance, `${message}: max value error ${error} exceeds Float32 storage tolerance ${tolerance}`);
}

function assertNativeBindStages(entry, bindData) {
  const native = entry.bind_data;
  if (native.offsets.length) {
    const rows = Array.from({ length: native.total_vertices }, () => Array(native.total_cage_vertices).fill(0));
    for (let row = 0; row < native.total_vertices; row++) {
      for (let index = native.offsets[row]; index < native.offsets[row + 1]; index++) {
        const [cageIndex, weight] = native.influences[index];
        rows[row][cageIndex] = weight;
      }
    }
    compareRows(bindData.weights, rows, bindInterpolationTolerance(rows, native.total_cage_vertices),
      `${entry.name}: bindinfluences/bindoffsets`);
  }

  if (entry.settings.use_dynamic_bind) {
    const expected = native.dynamic;
    const actual = bindData.dynamic_data;
    assert.ok(actual, `${entry.name}: dynamic grid exists`);
    assert.deepEqual(actual.verts, expected.verts, `${entry.name}: dynverts`);
    assert.equal(actual.cells.length, expected.occupied_cell_count, `${entry.name}: dyngrid occupied cells`);
    assert.equal(actual.influences.length, expected.influence_count, `${entry.name}: dyninfluences count`);
    assert.ok(maxComponentError([actual.grid.gridMin], [expected.cell_min]) <= float32WeightTolerance([expected.cell_min]),
      `${entry.name}: dyngrid cell minimum`);
    assert.ok(Math.abs(actual.grid.step[0] - expected.cell_width) <= float32WeightTolerance([[expected.cell_width]]),
      `${entry.name}: dyngrid cell width`);
    if (expected.cells && expected.influences) {
      assert.deepEqual(actual.cells, expected.cells, `${entry.name}: dyngrid cell index/offset/count`);
      assert.deepEqual(actual.influences.map(([index]) => index), expected.influences.map(([index]) => index),
        `${entry.name}: dyninfluences cage indices`);
      compareRows(actual.influences.map(([, weight]) => [weight]), expected.influences.map(([, weight]) => [weight]),
        float32WeightTolerance(expected.influences.map(([, weight]) => [weight])), `${entry.name}: dyninfluences weights`);
    }
  }
}

function caseNamed(name) {
  const entry = cases.find(item => item.name === name);
  assert.ok(entry, `missing fixture case ${name}`);
  return entry;
}

test('Mesh Deform creates finite harmonic weights and honors an empty vertex-group mask', () => {
  const entry = caseNamed('sphere-p5-dynamic0');
  const mesh = build(entry.base), cage = build(entry.cage_bind);
  const bind = bindMeshDeform(mesh, cage, entry.settings);
  assert.equal(bind.weights.length, mesh.verts.size);
  for (const weights of bind.weights) {
    assert.equal(weights.length, cage.verts.size);
    assert.ok(weights.every(Number.isFinite));
    assert.ok(Math.abs(weights.reduce((sum, value) => sum + value, 0) - 1) <= 2e-6);
  }
  const evaluated = evaluate(entry);
  const unweighted = entry.base.vertex_group_weights.findIndex(weight => weight === null || weight === 0);
  assert.notEqual(unweighted, -1);
  assert.deepEqual(evaluated[unweighted], entry.base.verts[unweighted]);
});

test('Mesh Deform vertex-group inversion complements the deformation mask', () => {
  const entry = caseNamed('sphere-p5-dynamic0');
  const unweighted = entry.base.vertex_group_weights.findIndex(weight => weight === null || weight === 0);
  const fullyWeighted = entry.base.vertex_group_weights.findIndex(weight => weight === 1);
  const normal = evaluate(entry, { ...entry.settings, invert_vertex_group: false });
  const inverted = evaluate(entry, { ...entry.settings, invert_vertex_group: true });
  assert.deepEqual(normal[unweighted], entry.base.verts[unweighted]);
  assert.notDeepEqual(inverted[unweighted], entry.base.verts[unweighted]);
  assert.notDeepEqual(normal[fullyWeighted], entry.base.verts[fullyWeighted]);
  assert.deepEqual(inverted[fullyWeighted], entry.base.verts[fullyWeighted]);
});

test('Dynamic Mesh Deform re-samples harmonic coordinates after an upstream displacement', () => {
  const entry = caseNamed('sphere-p5-dynamic0');
  const source = build(entry.base), cageBind = build(entry.cage_bind);
  const staticSettings = { ...entry.settings, use_dynamic_bind: false };
  const dynamicSettings = { ...entry.settings, use_dynamic_bind: true };
  const staticBind = bindMeshDeform(source, cageBind, staticSettings);
  const dynamicBind = bindMeshDeform(source, cageBind, dynamicSettings);
  assert.equal(staticBind.dynamic_data, null);
  assert.ok(dynamicBind.dynamic_data?.grid);

  staticSettings.vertex_group = '';
  dynamicSettings.vertex_group = '';
  const displaced = build(entry.base);
  for (const [id, point] of displaced.verts) point[0] += 0.12;
  const addedId = displaced.addVert([0.42, 0.18, -0.08]);
  const cage = build(entry.cage_deformed);
  const targets = [{ name: entry.settings.object, mesh: cage, transform: cage.transform }];
  const staticResult = evaluateMeshDeform(displaced, {
    ...staticSettings, is_bound: true, bind_data: staticBind, targets,
  });
  const dynamicResult = evaluateMeshDeform(displaced, {
    ...dynamicSettings, is_bound: true, bind_data: dynamicBind, targets,
  });
  const staticPositions = [...staticResult.verts.values()].map(point => Array.from(point));
  const dynamicPositions = [...dynamicResult.verts.values()].map(point => Array.from(point));
  assert.ok(maxError(staticPositions, dynamicPositions) > float32StorageTolerance(staticPositions, dynamicPositions),
    'dynamic bind should use the displaced input coordinates');
  assert.deepEqual(Array.from(staticResult.verts.get(addedId)), [0.42, 0.18, -0.08]);
  assert.notDeepEqual(Array.from(dynamicResult.verts.get(addedId)), [0.42, 0.18, -0.08],
    'dynamic bind should calculate influences for vertices added by an upstream deformer');
});

test('Blender 5.3 Mesh Deform precision and dynamic-bind fixture controls differ', () => {
  for (const kind of ['sphere', 'cylinder']) {
    const p4 = caseNamed(`${kind}-p4-dynamic0`);
    const p5 = caseNamed(`${kind}-p5-dynamic0`);
    const tolerance = float32StorageTolerance(p4.evaluated.positions, p5.evaluated.positions);
    assert.ok(maxError(p4.evaluated.positions, p5.evaluated.positions) > tolerance,
      `${kind}: precision 4 must differ from precision 5`);
  }
  const dynamicOff = caseNamed('cylinder-p3-dynamic0');
  const dynamicOn = caseNamed('cylinder-p3-dynamic1');
  const tolerance = float32StorageTolerance(dynamicOff.evaluated.positions, dynamicOn.evaluated.positions);
  assert.ok(maxError(dynamicOff.evaluated.positions, dynamicOn.evaluated.positions) > tolerance,
    'the cylinder precision 3 dynamic-bind control must differ');
});

test('Every neighboring Blender fixture case has different evaluated positions', () => {
  for (let index = 0; index + 1 < cases.length; index++) {
    assert.notDeepEqual(cases[index].evaluated.positions, cases[index + 1].evaluated.positions,
      `${cases[index].name} and ${cases[index + 1].name}`);
  }
});

test('Blender fixture records native Mesh Deform influence rows and dynamic grid metadata', () => {
  for (const entry of cases) {
    const data = entry.bind_data;
    assert.equal(data.total_vertices, entry.base.verts.length, `${entry.name}: source vertex count`);
    assert.equal(data.total_cage_vertices, entry.cage_bind.verts.length, `${entry.name}: cage vertex count`);
    assert.equal(data.cage_coordinates.length, data.total_cage_vertices, `${entry.name}: bind cage coordinates`);
    assert.equal(data.grid_size, entry.settings.precision, `${entry.name}: modifier precision`);
    assert.equal(entry.bind_weights.length, data.total_vertices, `${entry.name}: effective bind rows`);
    for (let row = 0; row < data.total_vertices; row++) {
      assert.equal(entry.bind_weights[row].length, data.total_cage_vertices,
        `${entry.name}: effective source row ${row}`);
      assert.ok(Math.abs(entry.bind_weights[row].reduce((sum, value) => sum + value, 0) - 1) <= 2e-6,
        `${entry.name}: effective source row ${row} is normalized`);
    }
    if (data.offsets.length) {
      assert.equal(data.offsets.length, data.total_vertices + 1, `${entry.name}: static bind offsets`);
      assert.equal(data.influences.length, data.total_vertices * data.total_cage_vertices,
        `${entry.name}: no fixture influence is pruned`);
      for (let row = 0; row < data.total_vertices; row++) {
        assert.equal(data.offsets[row + 1] - data.offsets[row], data.total_cage_vertices,
          `${entry.name}: source row ${row} retains every cage influence`);
      }
    }
    if (entry.settings.use_dynamic_bind) {
      const dynamic = data.dynamic;
      assert.ok(dynamic, `${entry.name}: native dynamic grid is present`);
      assert.equal(dynamic.grid_size, 2 ** entry.settings.precision + 2,
        `${entry.name}: dynamic grid includes its two boundary layers`);
      assert.equal(dynamic.verts.length, data.total_vertices, `${entry.name}: dynamic vertex flags`);
      assert.ok(dynamic.occupied_cell_count > 0 && dynamic.influence_count > 0,
        `${entry.name}: dynamic grid contains bound cells`);
      if (dynamic.cells) {
        assert.equal(dynamic.cells.length, dynamic.occupied_cell_count);
        assert.equal(dynamic.influences.length, dynamic.influence_count);
        assert.equal(dynamic.cells.reduce((sum, cell) => sum + cell[2], 0), dynamic.influence_count,
          `${entry.name}: dynamic cell influence ranges cover the native buffer`);
      } else {
        assert.match(dynamic.cells_sha256, /^[0-9a-f]{64}$/);
        assert.match(dynamic.influences_sha256, /^[0-9a-f]{64}$/);
      }
    }
  }
});

for (const entry of cases) {
  const run = () => {
    const bindData = bindMeshDeform(build(entry.base), build(entry.cage_bind), entry.settings);
    assertNativeBindStages(entry, bindData);
    const error = maxComponentError(evaluateWithBind(entry, entry.settings, bindData), entry.evaluated.positions);
    // Every cage influence rounds its delta subtraction, product, and accumulated sum before the final transformed write.
    const tolerance = (3 * entry.bind_data.total_cage_vertices + 4) * float32StorageTolerance(entry.evaluated.positions);
    assert.ok(error <= tolerance, `${entry.name}: max component error ${error} exceeds Float32 evaluation tolerance ${tolerance}`);
  };
  test(`Blender 5.3 Mesh Deform ${entry.name} matches native bind buffers and evaluation`, run);
}

test('Blender Mesh Deform fixture generation is byte-for-byte deterministic', { skip: !blenderAvailable }, () => {
  const result = spawnSync(blender, ['--background', '--factory-startup', '--python', fixtureScript.pathname], {
    stdio: 'ignore', timeout: 120000,
  });
  assert.equal(result.status, 0, result.error?.message);
  assert.deepEqual(readFileSync(fixturePath), fixtureBytes);
});
