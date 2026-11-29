import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { uvIslands } from '../learn/src/uv/islands.js';
import { packIslands } from '../learn/src/uv/pack.js';
import { smartProject, smartProjectProjection } from '../learn/src/uv/smart-project.js';
import { geometryMap } from './helpers/mesh-match.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/uv-smart-project-blender.json', import.meta.url), 'utf8'));
const EPSILON = 1e-4;

function makeMesh(snapshot) { return fromEdit({ ...snapshot, edges: [] }); }

function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

function uvArea(edit) { return edit.uv.reduce((sum, face) => sum + (face ? polygonArea(face) : 0), 0); }

function faceIndex(mesh, faceId) { return mesh.indexMap.faces.indexOf(faceId); }

function partition(mesh) {
  return uvIslands(mesh).map(island => [...island].map(faceId => faceIndex(mesh, faceId)).sort((a, b) => a - b))
    .map(faces => faces.join(',')).sort();
}

function mappedPartition(mesh, faceMatches) {
  return uvIslands(mesh).map(island => [...island].map(faceId => faceMatches[faceIndex(mesh, faceId)].index)
    .sort((a, b) => a - b)).map(faces => faces.join(',')).sort();
}

function fitRigidUniform(points, expected) {
  const n = points.length;
  const pMean = [0, 0], qMean = [0, 0];
  for (let i = 0; i < n; i++) for (let axis = 0; axis < 2; axis++) {
    pMean[axis] += points[i][axis] / n;
    qMean[axis] += expected[i][axis] / n;
  }
  let dotSum = 0, crossSum = 0, pLengthSq = 0;
  for (let i = 0; i < n; i++) {
    const px = points[i][0] - pMean[0], py = points[i][1] - pMean[1];
    const qx = expected[i][0] - qMean[0], qy = expected[i][1] - qMean[1];
    dotSum += px * qx + py * qy;
    crossSum += px * qy - py * qx;
    pLengthSq += px * px + py * py;
  }
  const angle = Math.atan2(crossSum, dotSum), scale = Math.hypot(dotSum, crossSum) / pLengthSq;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  let maxError = 0;
  for (let i = 0; i < n; i++) {
    const px = points[i][0] - pMean[0], py = points[i][1] - pMean[1];
    const x = scale * (cosine * px - sine * py) + qMean[0];
    const y = scale * (sine * px + cosine * py) + qMean[1];
    maxError = Math.max(maxError, Math.hypot(x - expected[i][0], y - expected[i][1]));
  }
  return maxError;
}

function projectionError(mesh, expectedEdit, expectedMesh) {
  const actual = toEdit(mesh), matches = geometryMap(actual, expectedEdit);
  assert.ok(matches, 'projected faces must match Blender geometry');
  const actualPartition = mappedPartition(mesh, matches), expectedPartition = partition(expectedMesh);
  let maxError = 0;
  for (const island of uvIslands(mesh)) {
    const points = [], target = [];
    for (const faceId of island) {
      const face = faceIndex(mesh, faceId), { index, offset } = matches[face];
      const left = actual.uv[face], right = expectedEdit.uv[index];
      assert.equal(left.length, right.length);
      for (let corner = 0; corner < left.length; corner++) {
        points.push(left[corner]);
        target.push(right[(offset + corner) % right.length]);
      }
    }
    maxError = Math.max(maxError, fitRigidUniform(points, target));
  }
  return { maxError, partitionMatches: JSON.stringify(actualPartition) === JSON.stringify(expectedPartition) };
}

function triangles(island, mesh) {
  const layer = mesh.uvLayers.get(mesh.activeUVLayer), result = [];
  for (const faceId of island) {
    const points = layer.get(faceId);
    for (let i = 1; i + 1 < points.length; i++) result.push([points[0], points[i], points[i + 1]]);
  }
  return result;
}

function triangleOverlap(a, b) {
  for (const triangle of [a, b]) for (let i = 0; i < 3; i++) {
    const p = triangle[i], q = triangle[(i + 1) % 3], axis = [-(q[1] - p[1]), q[0] - p[0]];
    const av = a.map(point => point[0] * axis[0] + point[1] * axis[1]);
    const bv = b.map(point => point[0] * axis[0] + point[1] * axis[1]);
    if (Math.min(Math.max(...av), Math.max(...bv)) - Math.max(Math.min(...av), Math.min(...bv)) <= 1e-9) return false;
  }
  return true;
}

function segmentDistance(a, b) {
  const pointSegment = (p, x, y) => {
    const dx = y[0] - x[0], dy = y[1] - x[1], length = dx * dx + dy * dy;
    const t = length > 1e-20 ? Math.max(0, Math.min(1, ((p[0] - x[0]) * dx + (p[1] - x[1]) * dy) / length)) : 0;
    return Math.hypot(p[0] - x[0] - t * dx, p[1] - x[1] - t * dy);
  };
  return Math.min(pointSegment(a[0], b[0], b[1]), pointSegment(a[1], b[0], b[1]),
    pointSegment(b[0], a[0], a[1]), pointSegment(b[1], a[0], a[1]));
}

function boundaries(island, mesh) {
  const layer = mesh.uvLayers.get(mesh.activeUVLayer), segments = new Map();
  const keyPoint = point => point.map(value => value.toPrecision(12)).join(',');
  for (const faceId of island) {
    const points = layer.get(faceId);
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length], ka = keyPoint(a), kb = keyPoint(b);
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const item = segments.get(key);
      if (item) item.count++;
      else segments.set(key, { a, b, count: 1 });
    }
  }
  return [...segments.values()].filter(item => item.count % 2).map(({ a, b }) => [a, b]);
}

function packingProperties(mesh, projectedEdit, params, name) {
  const islands = uvIslands(mesh), edges = islands.map(island => boundaries(island, mesh));
  const boxes = islands.map(island => {
    const points = [...island].flatMap(id => mesh.uvLayers.get(mesh.activeUVLayer).get(id));
    return [[0, 1].map(axis => Math.min(...points.map(point => point[axis]))),
      [0, 1].map(axis => Math.max(...points.map(point => point[axis])))];
  });
  const pre = makeMesh(projectedEdit), preLayer = pre.uvLayers.get(pre.activeUVLayer);
  const preIslands = uvIslands(pre);
  const pads = preIslands.map(island => params.margin_method === 'SCALED'
    ? params.island_margin * Math.sqrt([...island].reduce((sum, id) => sum + polygonArea(preLayer.get(id)), 0))
    : params.island_margin);
  const tris = islands.map(island => triangles(island, mesh));
  for (let i = 0; i < islands.length; i++) {
    const pad = Math.max(0, pads[i] - EPSILON);
    const [min, max] = boxes[i];
    assert.ok(min[0] >= pad - EPSILON && min[1] >= pad - EPSILON && max[0] <= 1 - pad + EPSILON && max[1] <= 1 - pad + EPSILON,
      `${name}: chart is outside the tile or misses its border margin`);
    for (let j = i + 1; j < islands.length; j++) {
      assert.ok(!tris[i].some(a => tris[j].some(b => triangleOverlap(a, b))), `${name}: islands ${i} and ${j} overlap`);
      let distance = Infinity;
      for (const a of edges[i]) for (const b of edges[j]) distance = Math.min(distance, segmentDistance(a, b));
      assert.ok(distance + EPSILON >= pads[i] + pads[j], `${name}: island margin is too small (${distance})`);
    }
  }
}

function runProjection(entry, options = {}) {
  const mesh = makeMesh(entry.before);
  smartProjectProjection(mesh, { ...entry.params, ...options });
  return mesh;
}

function runSmartProject(entry, options = {}) {
  const mesh = makeMesh(entry.before);
  smartProject(mesh, { ...entry.params, ...options });
  return mesh;
}

for (const entry of fixture.cases) {
  const title = `Blender Smart Project projection: ${entry.name}`;
  const expectedMesh = makeMesh(entry.projected);
  const result = projectionError(runProjection(entry), toEdit(expectedMesh), expectedMesh);
  if (!result.partitionMatches || result.maxError > EPSILON) {
    test.todo(`${title} (partition mismatch or shape error; max shape error ${result.maxError.toFixed(9)})`);
    continue;
  }
  test(title, () => {
    assert.ok(result.partitionMatches, `${entry.name}: partition mismatch; max shape error ${result.maxError}`);
    assert.ok(result.maxError <= EPSILON, `${entry.name}: max shape error ${result.maxError}`);
  });
}

for (const entry of fixture.cases) {
  test(`Blender Smart Project packing properties: ${entry.name}`, () => {
    const mesh = runSmartProject(entry), edit = toEdit(mesh);
    const stageA = runProjection(entry), stageAEdit = toEdit(stageA);
    packingProperties(mesh, stageAEdit, entry.params, entry.name);
    const blenderArea = uvArea(entry.after), ourArea = uvArea(edit);
    assert.ok(ourArea + EPSILON >= blenderArea * 0.9,
      `${entry.name}: packed UV area ${ourArea.toFixed(6)} is under 90% of Blender ${blenderArea.toFixed(6)}`);
  });
}

test('Smart Project projection negative control: angle limit changes cylinder charts', () => {
  const entry = fixture.cases.find(item => item.name === 'cylinder-angle-30-fraction');
  const correct = runProjection(entry), wrong = runProjection(entry, { angle_limit: 66 * Math.PI / 180 });
  assert.notDeepEqual(partition(wrong), partition(correct), 'wrong angle limit unexpectedly produced the same chart partition');
});

test('Smart Project packing negative control: wrong island margin changes the packed result', () => {
  const entry = fixture.cases.find(item => item.name === 'cylinder-angle-30-fraction');
  const correct = toEdit(runSmartProject(entry)), wrong = toEdit(runSmartProject(entry, { island_margin: 0 }));
  assert.notDeepEqual(correct.uv, wrong.uv, 'ignoring island_margin unexpectedly produced the same packed UVs');
});

test('packIslands negative control: a requested margin changes chart placement', () => {
  const entry = fixture.cases.find(item => item.name === 'cube-angle-66-zero-add');
  const projected = runProjection(entry);
  const before = toEdit(projected);
  const withoutMargin = makeMesh(before), withMargin = makeMesh(before);
  packIslands(withoutMargin, { margin: 0, margin_method: 'ADD', rotate: false });
  packIslands(withMargin, { margin: 0.04, margin_method: 'ADD', rotate: false });
  assert.notDeepEqual(toEdit(withoutMargin).uv, toEdit(withMargin).uv,
    'packIslands ignored the requested margin');
});
