import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { bindLaplacianDeform } from '../learn/src/modifiers/laplacian-deform.js';
import { bindSurfaceDeform } from '../learn/src/modifiers/surface-deform.js';

const fixturePath = new URL('./fixtures/modifiers-bind-deform-blender.json', import.meta.url);
const fixtureBytes = readFileSync(fixturePath);
const { cases } = JSON.parse(fixtureBytes);
const blenderDefault = '/Applications/Blender.app/Contents/MacOS/Blender';
const blender = process.env.BLENDER_BIN ?? (existsSync(blenderDefault) ? blenderDefault : 'blender');
const blenderAvailable = Boolean(spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout);

function build(edit, blenderEdgeOrder = false) {
  const mesh = new Mesh();
  const ids = edit.verts.map(point => mesh.addVert(point));
  if (blenderEdgeOrder) {
    // The Blender fixture sorts its edge list for stable JSON output. Rebuild
    // from_pydata's original order: each polygon contributes its closing edge
    // first, followed by its remaining edges.
    const seen = new Set();
    const addOnce = (a, b) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (seen.has(key)) return;
      seen.add(key);
      mesh.addEdge(ids[a], ids[b]);
    };
    for (const face of edit.faces) {
      for (let corner = 0; corner < face.length; corner++) {
        addOnce(face[(corner + face.length - 1) % face.length], face[corner]);
      }
    }
    for (const [a, b] of edit.edges) addOnce(a, b);
  } else {
    for (const [a, b] of edit.edges) mesh.addEdge(ids[a], ids[b]);
  }
  for (const face of edit.faces) mesh.addFace(face.map(index => ids[index]));
  mesh.loopTriangles = edit.triangles;
  mesh.vertexGroups = [...(edit.vertex_groups ?? [])];
  for (const [index, weight] of (edit.vertex_group_weights ?? []).entries()) {
    if (weight !== null && weight !== undefined) mesh.setVertexGroupWeight(ids[index], edit.vertex_groups[0], weight);
  }
  if (edit.transform) mesh.transform = structuredClone(edit.transform);
  return mesh;
}

function evaluate(entry, settings = entry.settings, bindDataOverride = null) {
  const mesh = build(entry.base, entry.modifier === 'LAPLACIANDEFORM');
  let bindData;
  if (entry.modifier === 'LAPLACIANDEFORM') {
    bindData = bindDataOverride ?? bindLaplacianDeform(mesh, settings);
    entry.changed_positions.forEach((point, i) => mesh.verts.set(i, new Float64Array(point)));
  } else {
    const targetBind = build(entry.target_bind);
    bindData = bindSurfaceDeform(mesh, targetBind, settings);
  }
  const target = entry.modifier === 'SURFACE_DEFORM' ? build(entry.target_deformed) : null;
  const stack = new ModifierStack(mesh);
  stack.add(entry.modifier, {
    ...settings,
    bind_data: bindData,
    targets: target ? [{ name: settings.target, mesh: target }] : [],
  });
  return [...stack.evaluate().verts.values()].map(point => Array.from(point));
}

function assertPositions(actual, expected, tolerance = 1e-5) {
  assert.equal(actual.length, expected.length, 'vertex count');
  for (let index = 0; index < expected.length; index++) {
    const error = Math.hypot(...expected[index].map((value, axis) => value - actual[index][axis]));
    assert.ok(error <= tolerance, `vertex ${index} error ${error}: got ${actual[index]}, expected ${expected[index]}`);
  }
}

function maximumError(entries) {
  let worst = { error: 0, name: '' };
  for (const entry of entries) {
    const actual = evaluate(entry);
    for (let index = 0; index < entry.evaluated.positions.length; index++) {
      const error = Math.hypot(...entry.evaluated.positions[index].map((value, axis) => value - actual[index][axis]));
      if (error > worst.error) worst = { error, name: entry.name };
    }
  }
  return worst;
}

function maximumPositionError(actual, expected) {
  let error = 0;
  for (let index = 0; index < expected.length; index++) {
    error = Math.max(error, Math.hypot(...expected[index].map((value, axis) => value - actual[index][axis])));
  }
  return error;
}

function assertSurfaceBindMatchesBlender(entry, tolerance = 1e-6) {
  const bindData = bindSurfaceDeform(build(entry.base), build(entry.target_bind), entry.settings);
  const blenderMode = { LOOPTRI: 0, NGON: 1, CENTROID: 2 };
  for (let vertex = 0; vertex < entry.blender_bind.length; vertex++) {
    const expected = entry.blender_bind[vertex].binds;
    const actual = bindData.records[vertex].binds;
    assert.equal(actual.length, expected.length, `${entry.name}, vertex ${vertex}: candidate bind count`);
    for (const bind of expected) {
      const match = actual.find(candidate => candidate.face === bind.face && blenderMode[candidate.mode] === bind.mode);
      assert.ok(match, `${entry.name}, vertex ${vertex}: missing face ${bind.face} mode ${bind.mode}`);
      const targetFace = entry.target_bind.faces[bind.face];
      assert.deepEqual(match.corners.map(corner => targetFace[corner]), bind.indices,
        `${entry.name}, vertex ${vertex}, face ${bind.face}: bind neighborhood`);
      assert.equal(match.weights.length, bind.weights.length,
        `${entry.name}, vertex ${vertex}, face ${bind.face}: bind weight count`);
      for (let index = 0; index < bind.weights.length; index++) {
        assert.ok(Math.abs(match.weights[index] - bind.weights[index]) <= tolerance,
          `${entry.name}, vertex ${vertex}, face ${bind.face}: bind weight ${index} differs`);
      }
      assert.ok(Math.abs(match.normal_dist - bind.normal_dist) <= tolerance,
        `${entry.name}, vertex ${vertex}, face ${bind.face}: normal distance differs`);
      assert.ok(Math.abs(match.polygonWeight - bind.influence) <= tolerance,
        `${entry.name}, vertex ${vertex}, face ${bind.face}: normalized influence differs`);
    }
  }
}

function uniformWeightBindData(bindData) {
  const f32 = Math.fround;
  const add = (a, b) => [f32(a[0] + b[0]), f32(a[1] + b[1]), f32(a[2] + b[2])];
  const scale = (a, amount) => a.map(value => f32(value * amount));
  const dot = (a, b) => f32(f32(f32(a[0] * b[0]) + f32(a[1] * b[1])) + f32(a[2] * b[2]));
  const sub = (a, b) => a.map((value, axis) => f32(value - b[axis]));
  const normalize = value => {
    const length = f32(Math.sqrt(dot(value, value)));
    return length > 0 ? value.map(component => f32(component / length)) : [0, 0, 0];
  };
  const rows = bindData.rest.map(() => new Map());
  const differentials = bindData.rest.map(() => [0, 0, 0]);
  const addCoefficient = (row, column, value) => row.set(column, f32((row.get(column) ?? 0) + value));
  for (const triangle of bindData.triangles) {
    for (let corner = 0; corner < 3; corner++) {
      const center = triangle[corner], second = triangle[(corner + 1) % 3], third = triangle[(corner + 2) % 3];
      const diagonal = 2;
      addCoefficient(rows[center], center, diagonal);
      addCoefficient(rows[center], second, -1);
      addCoefficient(rows[center], third, -1);
      differentials[center] = add(differentials[center], scale(bindData.rest[center], diagonal));
      differentials[center] = add(differentials[center], scale(bindData.rest[second], -1));
      differentials[center] = add(differentials[center], scale(bindData.rest[third], -1));
    }
  }
  const frames = bindData.rest.map((point, i) => {
    const normal = bindData.normals[i];
    const neighbor = bindData.unitVerts[i];
    const direction = neighbor < 0 ? [0, 0, 0] : sub(bindData.rest[neighbor], point);
    const tangent = normalize(sub(direction, scale(normal, dot(direction, normal))));
    const bitangent = [
      f32(normal[1] * tangent[2] - normal[2] * tangent[1]),
      f32(normal[2] * tangent[0] - normal[0] * tangent[2]),
      f32(normal[0] * tangent[1] - normal[1] * tangent[0]),
    ];
    return {
      alpha: dot(normal, differentials[i]),
      beta: dot(tangent, differentials[i]),
      gamma: dot(bitangent, differentials[i]),
    };
  });
  return { ...bindData, laplacianRows: rows, differentials, frames };
}

test('Laplacian Deform matches Blender 5.3 within 1e-5 for every fixture case', () => {
  for (const entry of cases.filter(item => item.modifier === 'LAPLACIANDEFORM')) {
    const actual = evaluate(entry);
    const error = maximumPositionError(actual, entry.evaluated.positions);
    assert.ok(error <= 1e-5, `${entry.name}: maximum position error ${error}`);
  }
});

test('Laplacian Deform matches Blender loop triangles for a concave 8-gon', () => {
  const mesh = new Mesh();
  for (const point of [[-2, -2, 0], [2, -2, 0], [2, -1, 0], [0, -1, 0], [0, 1, 0], [2, 1, 0], [2, 2, 0], [-2, 2, 0]]) {
    mesh.addVert(point);
  }
  mesh.addFace([0, 1, 2, 3, 4, 5, 6, 7]);
  const actual = bindLaplacianDeform(mesh).triangles;
  const blender = [[0, 1, 2], [0, 2, 3], [5, 6, 7], [0, 3, 4], [4, 5, 7], [0, 4, 7]];
  assert.deepEqual(actual, blender, `Blender loop_triangles differ; local triangles: ${JSON.stringify(actual)}`);
});

test('Surface Deform 5.3 matches one-poly quad, triangle, and outside binds within 1e-5', () => {
  for (const entry of cases.filter(item => /^surface-probe-(quad-inside|triangle-inside|quad-outside)$/.test(item.name))) {
    assertPositions(evaluate(entry), entry.evaluated.positions);
  }
});

test('Surface Deform 2x2 grid matches multi-poly score normalization and final influences', () => {
  const entry = cases.find(item => item.name === 'surface-probe-grid-2x2');
  assertSurfaceBindMatchesBlender(entry);
  const actual = evaluate(entry);
  const error = maximumPositionError(actual, entry.evaluated.positions);
  assert.ok(error <= 1e-5, `${entry.name}: max position error ${error}; final poly weights disagree`);
});

test('Surface Deform curved grid matches bind-neighborhood edge selection and poly scores', () => {
  const entries = cases.filter(item => item.modifier === 'SURFACE_DEFORM' && item.name.startsWith('surface-grid-'));
  for (const entry of entries) assertSurfaceBindMatchesBlender(entry);
  const worst = maximumError(entries);
  assert.ok(worst.error <= 1e-5, `${worst.name}: max position error ${worst.error}; candidate edge or poly score differs`);
});

test('Surface Deform curved cube matches candidate polygon pruning and poly scores', () => {
  const entries = cases.filter(item => item.modifier === 'SURFACE_DEFORM' && item.name.startsWith('surface-sphere-'));
  for (const entry of entries) assertSurfaceBindMatchesBlender(entry);
  const worst = maximumError(entries);
  assert.ok(worst.error <= 1e-5, `${worst.name}: max position error ${worst.error}; candidate polygons or scores differ`);
});

test('every neighboring Blender fixture case has different evaluated positions', () => {
  for (let i = 0; i + 1 < cases.length; i++) {
    assert.notDeepEqual(cases[i].evaluated.positions, cases[i + 1].evaluated.positions,
      `${cases[i].name} and ${cases[i + 1].name}`);
  }
});

test('Laplacian Deform is inert before bind and a 1-iteration negative control differs from Blender 5 iterations', () => {
  const bound = cases.find(entry => entry.name === 'laplacian-grid-5');
  const unbound = evaluate(bound, { ...bound.settings, is_bind: false });
  assert.deepEqual(unbound, bound.changed_positions);
  const wrongIterations = evaluate(bound, { ...bound.settings, iterations: 1 });
  assert.ok(maximumPositionError(wrongIterations, bound.evaluated.positions) > 1e-5,
    'one iteration must not match Blender’s five-iteration output');
});

test('uniform triangle weights are a negative control against the cotangent Blender match', () => {
  const entry = cases.find(item => item.name === 'laplacian-grid-5');
  const source = build(entry.base, true);
  const bindData = bindLaplacianDeform(source, entry.settings);
  const uniformBindData = uniformWeightBindData(bindData);
  const actual = evaluate(entry, entry.settings, uniformBindData);
  assert.ok(maximumPositionError(actual, entry.evaluated.positions) > 1e-5,
    'uniform triangle weights must differ from Blender’s cotangent output');
});

test('Surface Deform falloff 2 is a negative control for the Blender falloff 8 case', () => {
  const entry = cases.find(item => item.name === 'surface-grid-f8-s1-sparse0-invert0');
  const wrongFalloff = evaluate(entry, { ...entry.settings, falloff: 2 });
  assert.notDeepEqual(wrongFalloff, entry.evaluated.positions);
});

test('Blender fixture generation is byte-for-byte deterministic', { skip: !blenderAvailable }, () => {
  const script = new URL('./fixtures/modifiers-bind-deform-blender.py', import.meta.url);
  const result = spawnSync(blender, ['--background', '--factory-startup', '--python', script.pathname], {
    stdio: 'ignore', timeout: 120000,
  });
  assert.equal(result.status, 0, result.error?.message);
  assert.deepEqual(readFileSync(fixturePath), fixtureBytes);
});
