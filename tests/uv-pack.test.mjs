import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { uvIslands } from '../learn/src/uv/islands.js';
import { packIslands } from '../learn/src/uv/pack.js';
import { maxUVError, uvMatches } from './helpers/mesh-match.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/uv-pack-blender.json', import.meta.url), 'utf8'));
const exactCases = new Set(['single-island-exact', 'equal-squares-aabb-no-rotate', 'already-fits']);
const summary = [];
const close = (a, b, tolerance = 1e-4) => Math.abs(a - b) <= tolerance;

function makeMesh(snapshot) { return fromEdit({ ...snapshot, edges: [] }); }

function area(edit) {
  let sum = 0;
  for (const faceUV of edit.uv ?? []) {
    if (!faceUV) continue;
    let signed = 0;
    for (let i = 0; i < faceUV.length; i++) {
      const a = faceUV[i], b = faceUV[(i + 1) % faceUV.length];
      signed += a[0] * b[1] - b[0] * a[1];
    }
    sum += Math.abs(signed) / 2;
  }
  return sum;
}

function facePoints(edit, faceIndex) { return edit.uv[faceIndex]; }

function islandTransforms(before, after, mesh) {
  const sourceMesh = makeMesh(before);
  const sourceLayer = sourceMesh.uvLayers.get(sourceMesh.activeUVLayer);
  const targetLayer = mesh.uvLayers.get(mesh.activeUVLayer);
  const transforms = [];
  for (const island of uvIslands(sourceMesh)) {
    const points = [...island].flatMap(faceId => sourceLayer.get(faceId) ?? []);
    const result = [...island].flatMap(faceId => targetLayer.get(faceId) ?? []);
    let pair = null;
    for (let i = 0; i < points.length && !pair; i++) for (let j = i + 1; j < points.length; j++) {
      const length = Math.hypot(points[j][0] - points[i][0], points[j][1] - points[i][1]);
      if (length > 1e-8) { pair = [i, j]; break; }
    }
    assert.ok(pair, 'fixture island must have nonzero UV extent');
    const [i, j] = pair;
    const [px, py] = [points[j][0] - points[i][0], points[j][1] - points[i][1]];
    const [qx, qy] = [result[j][0] - result[i][0], result[j][1] - result[i][1]];
    const scale = Math.hypot(qx, qy) / Math.hypot(px, py);
    const cosine = (px * qx + py * qy) / (Math.hypot(px, py) * Math.hypot(qx, qy));
    const sine = (px * qy - py * qx) / (Math.hypot(px, py) * Math.hypot(qx, qy));
    const tx = result[i][0] - scale * (cosine * points[i][0] - sine * points[i][1]);
    const ty = result[i][1] - scale * (sine * points[i][0] + cosine * points[i][1]);
    for (let k = 0; k < points.length; k++) {
      const expected = [scale * (cosine * points[k][0] - sine * points[k][1]) + tx,
        scale * (sine * points[k][0] + cosine * points[k][1]) + ty];
      assert.ok(Math.hypot(expected[0] - result[k][0], expected[1] - result[k][1]) <= 1e-4,
        `island ${[...island][0]} is not a rigid UV transform`);
    }
    transforms.push({ faces: island, scale });
  }
  return transforms;
}

function trianglesFor(island, mesh) {
  const layer = mesh.uvLayers.get(mesh.activeUVLayer);
  const triangles = [];
  for (const faceId of island) {
    const points = layer.get(faceId);
    for (let i = 1; i + 1 < points.length; i++) triangles.push([points[0], points[i], points[i + 1]]);
  }
  return triangles;
}

function positiveTriangleOverlap(a, b) {
  for (const triangle of [a, b]) for (let i = 0; i < 3; i++) {
    const p = triangle[i], q = triangle[(i + 1) % 3];
    const axis = [-(q[1] - p[1]), q[0] - p[0]];
    const ap = a.map(point => point[0] * axis[0] + point[1] * axis[1]);
    const bp = b.map(point => point[0] * axis[0] + point[1] * axis[1]);
    if (Math.min(Math.max(...ap), Math.max(...bp)) - Math.max(Math.min(...ap), Math.min(...bp)) <= 1e-9) return false;
  }
  return true;
}

function sameStack(a, b, mesh) {
  const left = trianglesFor(a, mesh).flat(), right = trianglesFor(b, mesh).flat();
  if (left.length !== right.length) return false;
  const l = left.map(p => p.map(v => Math.round(v * 1e8))).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const r = right.map(p => p.map(v => Math.round(v * 1e8))).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return l.every((p, i) => p[0] === r[i][0] && p[1] === r[i][1]);
}

function islandBounds(island, mesh) {
  const points = [...island].flatMap(face => mesh.uvLayers.get(mesh.activeUVLayer).get(face));
  return [0, 1].map(axis => [Math.min(...points.map(p => p[axis])), Math.max(...points.map(p => p[axis]))]);
}

function boundarySegments(island, mesh) {
  const layer = mesh.uvLayers.get(mesh.activeUVLayer), edges = new Map();
  const keyPoint = p => `${p[0].toPrecision(12)},${p[1].toPrecision(12)}`;
  for (const faceId of island) {
    const points = layer.get(faceId);
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const ka = keyPoint(a), kb = keyPoint(b), key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const edge = edges.get(key);
      if (edge) edge.count++;
      else edges.set(key, { a, b, count: 1 });
    }
  }
  return [...edges.values()].filter(edge => edge.count % 2).map(({ a, b }) => [a, b]);
}

function pointSegmentDistance(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 1e-20 ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq)) : 0;
  return Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
}

function segmentDistance(a, b) {
  return Math.min(pointSegmentDistance(a[0], b[0], b[1]), pointSegmentDistance(a[1], b[0], b[1]),
    pointSegmentDistance(b[0], a[0], a[1]), pointSegmentDistance(b[1], a[0], a[1]));
}

function assertNoOverlap(mesh, options, label, before) {
  const islands = uvIslands(mesh);
  const triangleSets = islands.map(island => trianglesFor(island, mesh));
  const source = makeMesh(before), sourceIslands = uvIslands(source);
  const parents = sourceIslands.map((_, index) => index);
  const root = index => parents[index] === index ? index : (parents[index] = root(parents[index]));
  if (options.merge_overlap) for (let i = 0; i < sourceIslands.length; i++) for (let j = i + 1; j < sourceIslands.length; j++) {
    const left = trianglesFor(sourceIslands[i], source), right = trianglesFor(sourceIslands[j], source);
    if (left.some(a => right.some(b => positiveTriangleOverlap(a, b)))) parents[root(i)] = root(j);
  }
  for (let i = 0; i < islands.length; i++) for (let j = i + 1; j < islands.length; j++) {
    if (options.merge_overlap && root(i) === root(j)) continue;
    assert.ok(!triangleSets[i].some(a => triangleSets[j].some(b => positiveTriangleOverlap(a, b))),
      `${label}: islands ${i} and ${j} overlap`);
  }
}

function assertMargins(mesh, transforms, options, label, before) {
  const islands = uvIslands(mesh);
  const boxes = islands.map(island => islandBounds(island, mesh));
  const edges = islands.map(island => boundarySegments(island, mesh));
  const source = makeMesh(before), sourceLayer = source.uvLayers.get(source.activeUVLayer);
  const pads = transforms.map(transform => {
    if (options.margin_method !== 'SCALED') return options.margin;
    let uvArea = 0;
    for (const faceId of transform.faces) uvArea += area({ uv: [sourceLayer.get(faceId)] });
    return options.margin * Math.sqrt(uvArea);
  });
  for (let i = 0; i < boxes.length; i++) {
    const pad = Math.max(0, pads[i] - 1e-4);
    const [[minX, maxX], [minY, maxY]] = boxes[i];
    assert.ok(minX >= pad - 1e-4 && minY >= pad - 1e-4 && maxX <= 1 - pad + 1e-4 && maxY <= 1 - pad + 1e-4,
      `${label}: tile border margin is smaller than ${pad}`);
    for (let j = i + 1; j < boxes.length; j++) {
      if (options.merge_overlap && sameStack(islands[i], islands[j], mesh)) continue;
      let distance = Infinity;
      for (const a of edges[i]) for (const b of edges[j]) distance = Math.min(distance, segmentDistance(a, b));
      assert.ok(distance >= pads[i] + pads[j] - 1e-4,
        `${label}: edge margin between islands ${i} and ${j} is too small (${distance})`);
    }
  }
}

function packed(entry) {
  const mesh = makeMesh(entry.before);
  packIslands(mesh, entry.params);
  return { mesh, edit: toEdit(mesh) };
}

for (const entry of fixture.cases) {
  test(`Blender UV Pack Islands properties: ${entry.name}`, () => {
    const { mesh, edit } = packed(entry);
    const topology = compareEdit(edit, toEdit(makeMesh(entry.after)), { tol: 1e-4 });
    assert.ok(topology.ok, `${entry.name}: ${topology.reason}`);
    const transforms = islandTransforms(entry.before, edit, mesh);
    if (!entry.params.scale) for (const transform of transforms) {
      assert.ok(close(transform.scale, 1), `${entry.name}: scale=false changed island scale to ${transform.scale}`);
    }
    for (const face of edit.uv) for (const [u, v] of face ?? []) {
      assert.ok(u >= -1e-4 && u <= 1 + 1e-4 && v >= -1e-4 && v <= 1 + 1e-4,
        `${entry.name}: packed UV ${u}, ${v} is outside the 0-UDIM tile`);
    }
    assertNoOverlap(mesh, entry.params, entry.name, entry.before);
    assertMargins(mesh, transforms, entry.params, entry.name, entry.before);
    const blenderArea = area(entry.after), ourArea = area(edit);
    if (entry.params.scale) assert.ok(ourArea + 1e-4 >= blenderArea * 0.9,
      `${entry.name}: area use ${ourArea.toFixed(6)} is below 90% of Blender ${blenderArea.toFixed(6)}`);
    summary.push({ name: entry.name, blenderArea, ourArea });
  });
}

for (const entry of fixture.cases.filter(value => exactCases.has(value.name))) {
  test(`Blender UV Pack Islands exact: ${entry.name}`, () => {
    const { edit } = packed(entry);
    const error = maxUVError(edit, entry.after);
    assert.ok(error <= 1e-4, `${entry.name}: max corner UV error ${error}`);
  });
}

test('UV Pack Islands negative control leaves untouched UVs unmatched', () => {
  const entry = fixture.cases.find(value => value.name === 'single-island-exact');
  assert.equal(uvMatches(toEdit(makeMesh(entry.before)), entry.after), false,
    'negative control (no pack operation) unexpectedly matched Blender output');
});

test('Blender UV Pack Islands area-use summary', () => {
  console.log('UV pack area use (Blender / FlashCraft): ' + summary.map(item =>
    `${item.name} ${item.blenderArea.toFixed(4)} / ${item.ourArea.toFixed(4)}`).join('; '));
});
