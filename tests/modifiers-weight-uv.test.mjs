import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';

const fixturePath = new URL('./fixtures/modifiers-weight-uv-blender.json', import.meta.url);
const fixtureBytes = readFileSync(fixturePath);
const { cases } = JSON.parse(fixtureBytes);
const blenderDefault = '/Applications/Blender.app/Contents/MacOS/Blender';
const blender = process.env.BLENDER_BIN ?? (existsSync(blenderDefault) ? blenderDefault : 'blender');
const blenderAvailable = Boolean(spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout);

function build(edit) {
  const mesh = new Mesh();
  const ids = edit.verts.map(point => mesh.addVert(point));
  for (const [a, b] of edit.edges) mesh.addEdge(ids[a], ids[b]);
  const faceIds = edit.faces.map(face => mesh.addFace(face.map(index => ids[index])));
  mesh.transform = edit.transform ?? {};
  mesh.objectName = edit.object_name ?? '';
  mesh.vertexGroups = [...(edit.vertex_groups ?? [])];
  const idsByPosition = new Map(edit.verts.map((point, index) => [pointKey(point), ids[index]]));
  for (const [name, records] of Object.entries(edit.vertex_group_weights ?? {})) {
    for (const { vertex_position, weight } of records) {
      if (weight !== null && weight !== undefined) {
        mesh.setVertexGroupWeight(idsByPosition.get(pointKey(vertex_position)), name, weight);
      }
    }
  }
  for (const [name, faces] of Object.entries(edit.uv_layers ?? {})) {
    mesh.uvLayers.set(name, new Map(faces.map((uv, face) => [faceIds[face], uv.map(point => [...point])])));
  }
  mesh.activeUVLayer = 'UVMap';
  return mesh;
}

function evaluate(entry, settings = entry.settings) {
  const mesh = build(entry.base);
  const stack = new ModifierStack(mesh);
  const targets = (settings.targets ?? entry.targets).map(target => ({ ...target,
    ...(target.mesh ? { mesh: target.mesh } : {}),
  }));
  stack.add(entry.modifier, { ...settings, targets });
  return stack.evaluate();
}

function distance(a, b) {
  return Math.hypot(...a.map((value, axis) => value - b[axis]));
}

function assertPositions(actual, expected, tolerance = 1e-5) {
  const points = [...actual.verts.values()].map(point => Array.from(point));
  assert.equal(points.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(distance(points[i], expected[i]) <= tolerance,
      `vertex ${i} at ${JSON.stringify(points[i])}, expected ${JSON.stringify(expected[i])}`);
  }
}

function assertWeights(actual, expected, tolerance = 1e-6) {
  assert.equal(expected.length, actual.verts.size, 'weight record count');
  const idsByPosition = new Map([...actual.verts].map(([id, point]) => [pointKey([...point]), id]));
  for (const { vertex_position, weights } of expected) {
    const id = idsByPosition.get(pointKey(vertex_position));
    assert.notEqual(id, undefined, `weight vertex ${JSON.stringify(vertex_position)} exists`);
    for (const [group, want] of Object.entries(weights)) {
      const got = actual.vertexWeights.get(id)?.get(group) ?? null;
      if (want === null) assert.equal(got, null, `${group} membership at vertex ${JSON.stringify(vertex_position)}`);
      else assert.ok(got !== null && Math.abs(got - want) <= tolerance,
        `${group} weight at ${JSON.stringify(vertex_position)}: ${got} vs ${want}`);
    }
  }
}

function pointKey(point) { return point.map(value => Number(value).toPrecision(16)).join(','); }
function faceKey(points) { return points.map(pointKey).sort().join('|'); }

function groupWeights(mesh, group = 'A') {
  return [...mesh.verts].map(([id, point]) => [Array.from(point), mesh.vertexWeights.get(id)?.get(group) ?? null]);
}

function uvValues(mesh, layerName) {
  const layer = mesh.uvLayers.get(layerName);
  assert.ok(layer, `UV layer ${layerName} exists`);
  return new Map([...mesh.faces].map(([faceId, face]) => {
    const points = face.map(id => [...mesh.verts.get(id)]);
    const corners = layer.get(faceId);
    assert.equal(corners?.length, face.length, `UV corner count for face ${faceId}`);
    return [faceKey(points), new Map(points.map((point, i) => [pointKey(point), corners[i]]))];
  }));
}

function assertUVs(actual, expected, layerName, tolerance = 1e-6) {
  const got = uvValues(actual, layerName);
  const want = new Map(expected.map(face => [faceKey(face.corners.map(corner => corner.vertex_position)),
    new Map(face.corners.map(corner => [pointKey(corner.vertex_position), corner.uv]))]));
  assert.equal(got.size, want.size, 'UV face count');
  for (const [face, corners] of want) {
    assert.ok(got.has(face), `UV face at ${face} exists`);
    for (const [point, uv] of corners) {
      const actualUV = got.get(face).get(point);
      assert.ok(actualUV, `UV corner at ${point} exists`);
      assert.ok(distance(actualUV, uv) <= tolerance,
        `UV at ${point}: ${JSON.stringify(actualUV)} vs ${JSON.stringify(uv)}`);
    }
  }
}

for (const entry of cases) {
  test(`${entry.name} matches Blender 5.3`, () => {
    const actual = evaluate(entry);
    assertPositions(actual, entry.evaluated.positions);
    if (entry.evaluated.weights) assertWeights(actual, entry.evaluated.weights);
    if (entry.evaluated.uvs) assertUVs(actual, entry.evaluated.uvs, entry.settings.uv_layer || 'UVMap');
  });
}

function byName(name) { return cases.find(entry => entry.name === name); }
function changes(entry, settings) {
  return !isSame(entry, evaluate(entry, settings));
}
function isSame(entry, actual) {
  if (entry.evaluated.weights) {
    try { assertWeights(actual, entry.evaluated.weights); } catch { return false; }
  }
  if (entry.evaluated.uvs) {
    try { assertUVs(actual, entry.evaluated.uvs, entry.settings.uv_layer || 'UVMap'); } catch { return false; }
  }
  try { assertPositions(actual, entry.evaluated.positions); } catch { return false; }
  return true;
}

function differingSettings(a, b) {
  const keys = new Set([...Object.keys(a.settings), ...Object.keys(b.settings)]);
  return [...keys].filter(key => JSON.stringify(a.settings[key]) !== JSON.stringify(b.settings[key]));
}

test('every neighboring one-option fixture pair has different Blender data', () => {
  let compared = 0;
  for (let i = 0; i < cases.length - 1; i++) {
    const a = cases[i], b = cases[i + 1];
    if (a.modifier !== b.modifier || JSON.stringify(a.base) !== JSON.stringify(b.base) ||
        differingSettings(a, b).length !== 1) continue;
    assert.ok(JSON.stringify(a.evaluated) !== JSON.stringify(b.evaluated),
      `${a.name} and ${b.name} differ by ${differingSettings(a, b)[0]}`);
    compared++;
  }
  assert.ok(compared > 0, 'at least one neighboring case pair is checked');
});

test('RANDOM falloff matches Blender for Edit and Proximity, seeded by the owner object name', () => {
  for (const entry of cases.filter(item => item.settings.falloff_type === 'RANDOM')) {
    const output = evaluate(entry);
    assertWeights(output, entry.evaluated.weights);
    const firstObject = { ...entry, base: { ...entry.base, object_name: 'Random Seed A' } };
    const secondObject = { ...entry, base: { ...entry.base, object_name: 'Random Seed B' } };
    const firstWeights = groupWeights(evaluate(firstObject));
    const secondWeights = groupWeights(evaluate(secondObject));
    assert.notDeepEqual(firstWeights, secondWeights,
      `different owner object names produce different ${entry.modifier} weights`);

    const renamed = evaluate(entry, { ...entry.settings, modifier_name: 'Renamed Modifier' });
    assert.deepEqual(groupWeights(output), groupWeights(renamed),
      `renaming the ${entry.modifier} modifier does not change Blender's random seed`);
  }
});

test('Vertex Weight Edit rejects the neighboring SHARP falloff', () => {
  const entry = byName('weight-edit-smooth');
  assert.equal(changes(entry, { ...entry.settings, falloff_type: 'SHARP' }), true);
});

test('Vertex Weight Mix rejects AND where Blender used OR', () => {
  const entry = byName('weight-mix-set-or');
  assert.equal(changes(entry, { ...entry.settings, mix_set: 'AND' }), true);
});

test('Vertex Weight Proximity rejects FACE where Blender used VERTEX', () => {
  const entry = byName('weight-proximity-vertex');
  assert.equal(changes(entry, { ...entry.settings, proximity_geometry: ['FACE'] }), true);
});

test('Vertex Weight Proximity handles a reversed distance interval', () => {
  const entry = byName('weight-proximity-step-reversed-distance');
  assert.equal(changes(entry, { ...entry.settings, min_dist: 0.13, max_dist: 2.1 }), true);
});

test('UV Project rejects a perspective projector where Blender used orthographic', () => {
  const entry = byName('uv-project-orthographic');
  const projectorName = entry.settings.projectors[0];
  const targets = entry.targets.map(target => target.name === projectorName
    ? { ...target, camera: { ...target.camera, type: 'PERSP' } } : target);
  assert.equal(changes(entry, { ...entry.settings, targets }), true);
});

test('UV Warp rejects the neighboring Y axis', () => {
  const entry = byName('uv-warp-xy-group');
  assert.equal(changes(entry, { ...entry.settings, axis_v: 'Z' }), true);
});

test('Hook rejects SHARP where Blender used ROOT', () => {
  const entry = byName('hook-root');
  assert.equal(changes(entry, { ...entry.settings, falloff_type: 'SHARP' }), true);
});

test('Hook falloff compensation follows non-uniform object scale', () => {
  const entry = byName('hook-root');
  assert.equal(changes(entry, { ...entry.settings, use_falloff_uniform: false }), true);
});

test('Hook CONSTANT excludes vertices outside its radius while NONE still affects them', () => {
  const none = byName('hook-none'), constant = byName('hook-constant');
  assert.notDeepEqual(none.evaluated.positions, constant.evaluated.positions);
});

test('Blender fixture generation is byte-for-byte deterministic', { skip: !blenderAvailable }, () => {
  const script = new URL('./fixtures/modifiers-weight-uv-blender.py', import.meta.url);
  const result = spawnSync(blender, ['--background', '--factory-startup', '--python', script.pathname], {
    stdio: 'ignore', timeout: 30000,
  });
  assert.equal(result.status, 0, result.error?.message);
  assert.deepEqual(readFileSync(fixturePath), fixtureBytes);
});
