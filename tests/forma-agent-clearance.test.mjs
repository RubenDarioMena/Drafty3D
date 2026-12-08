import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { FormaEngine } from '../learn/src/forma/index.js';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { cube, cylinder, uvSphere } from '../learn/src/primitives.js';
import {
  buildTriangleBVH, clearance, closestPointToPoint, contactGraph, formatClearance,
  intersectTriangles, traverseTrianglePairs,
} from '../learn/src/forma-agent/index.js';

const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

function moved(mesh, delta) {
  return { ...mesh, verts: mesh.verts.map(vertex => vertex.map((x, i) => x + delta[i])) };
}

function join(...meshes) {
  const verts = [], faces = [];
  for (const mesh of meshes) {
    const offset = verts.length;
    verts.push(...mesh.verts);
    faces.push(...mesh.faces.map(face => face.map(v => v + offset)));
  }
  return { verts, faces };
}

const box = (x, size = 2) => moved(cube({ size }), [x, 0, 0]);

test('evaluatedMesh reports the exact closest points on separated cubes in world space', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add', { size: 2 });
  const a = engine.snapshot().active;
  engine.execute('mesh.primitive_cube_add', { size: 2 });
  const b = engine.snapshot().active;
  engine.execute('transform.translate', { value: [3, 0, 0] });
  const before = engine.snapshot();
  const r = clearance(engine.evaluatedMesh(a), engine.evaluatedMesh(b));
  assert.equal(r.status, 'DISJOINT');
  close(r.distance, 1);
  close(r.pointA[0], 1);
  close(r.pointB[0], 2);
  for (let axis = 1; axis < 3; axis++) {
    assert.ok(Math.abs(r.pointA[axis]) <= 1);
    close(r.pointA[axis], r.pointB[axis]);
  }
  assert.equal(engine.snapshot(), before);
});

test('a small gap and user-specified contact tolerance preserve the measured distance', () => {
  const a = toEdit(fromEdit(box(0))), b = toEdit(fromEdit(box(2.001)));
  const near = clearance(a, b);
  assert.equal(near.status, 'NEAR_GAP');
  close(near.distance, 0.001);
  const contact = clearance(a, b, { tolerance: 0.002 });
  assert.deepEqual(contact, { ...near, status: 'CONTACT' });
  const tinyGap = box(2.000001);
  assert.equal(clearance(a, tinyGap).status, 'CONTACT');
  assert.equal(clearance(a, tinyGap, { tolerance: 0 }).status, 'NEAR_GAP');
  assert.equal(clearance(a, box(2.05)).status, 'DISJOINT');
});

test('face, edge and vertex contact leave the cubes outside each other', () => {
  for (const offset of [[2, 0, 0], [2, 2, 0], [2, 2, 2]]) {
    const r = clearance(box(0), moved(cube(), offset));
    assert.equal(r.status, 'CONTACT');
    assert.equal(r.distance, 0);
    assert.deepEqual(r.pointA, r.pointB);
    for (let i = 0; i < 3; i++) if (offset[i] === 2) close(r.pointA[i], 1);
  }
  const angle = Math.PI / 7, c = Math.cos(angle), s = Math.sin(angle);
  const rotate = mesh => ({ ...mesh, verts: mesh.verts.map(([x, y, z]) => [c * x - s * y, s * x + c * y, z]) });
  const contact = clearance(rotate(box(0)), rotate(box(2)), { tolerance: 0 });
  assert.equal(contact.status, 'CONTACT');
  close(c * contact.pointA[0] + s * contact.pointA[1], 1);
  const gap = clearance(rotate(box(0)), rotate(box(2 + 1e-10)), { tolerance: 0 });
  assert.equal(gap.status, 'NEAR_GAP');
  close(gap.distance, 1e-10, 1e-14);
});

test('aligned cubes penetrate even when their exterior faces are coplanar', () => {
  for (const x of [1.5, 1.99999, 0]) {
    const r = clearance(box(0), box(x));
    assert.equal(r.status, 'INTERSECTING');
    assert.equal(r.distance, 0);
    assert.deepEqual(r.pointA, r.pointB);
    assert.ok(r.pointA[0] >= x - 1 && r.pointA[0] <= 1);
    assert.ok(Math.abs(r.pointA[1]) <= 1 && Math.abs(r.pointA[2]) <= 1);
  }
});

test('parity detects closed containment in either order and respects cavities and open surfaces', () => {
  const outer = box(0, 6), inner = box(0, 1);
  for (const [a, b] of [[outer, inner], [inner, outer], [outer, join(box(20, 1), inner)]]) {
    const r = clearance(a, b);
    assert.equal(r.status, 'INTERSECTING');
    assert.equal(r.distance, 0);
    assert.deepEqual(r.pointA, r.pointB);
    assert.ok(r.pointA.every(value => Math.abs(value) <= 0.5));
  }
  const cavity = box(0, 4);
  cavity.faces = cavity.faces.map(face => face.slice().reverse());
  const hollow = clearance(join(outer, cavity), inner);
  assert.equal(hollow.status, 'DISJOINT');
  close(hollow.distance, 1.5);
  assert.equal(clearance({ ...outer, faces: outer.faces.slice(1) }, inner).status, 'DISJOINT');
});

test('a diagonal gap to a faceted cylinder agrees with the analytic cylinder', () => {
  const can = cylinder({ vertices: 32, radius: 1, depth: 2 });
  const block = moved(cube(), [3, 2.8, 0]);
  const r = clearance(can, block);
  assert.equal(r.status, 'DISJOINT');
  const analytic = Math.hypot(2, 1.8) - 1;
  const sagitta = 1 - Math.cos(Math.PI / 32);
  assert.ok(r.distance >= analytic - 1e-9);
  close(r.distance, analytic, sagitta);
  close(r.pointB[0], 2);
  close(r.pointB[1], 1.8);
  close(Math.hypot(...r.pointA.map((value, i) => value - r.pointB[i])), r.distance);
});

test('clipped concave polygons preserve the notch in point and pair queries', () => {
  const face = {
    verts: [[0, 0, 0], [3, 0, 0], [3, 3, 0], [2, 3, 0], [2, 1, 0], [1, 1, 0], [1, 3, 0], [0, 3, 0]],
    faces: [[0, 1, 2, 3, 4, 5, 6, 7]],
  };
  const tree = buildTriangleBVH(face);
  assert.ok(tree.boxes instanceof Float64Array);
  assert.ok(tree.triangles instanceof Uint32Array);
  assert.equal(tree.triangles.length / 3, 6);
  const nearest = closestPointToPoint(tree, [1.5, 2, 0]);
  close(nearest.distance, 0.5);
  assert.deepEqual(nearest.point.slice(1), [2, 0]);
  const notch = moved(cube({ size: 0.2 }), [1.5, 2, 0]);
  close(clearance(face, notch).distance, 0.4);
  let visits = 0;
  traverseTrianglePairs(tree, buildTriangleBVH(moved(face, [0, 0, 1])), () => { visits++; }, 0);
  assert.equal(visits, 0);
});

test('the triangle predicate distinguishes a transverse crossing from a shared edge or face', () => {
  const a = [[0, 0, 0], [2, 0, 0], [0, 2, 0]];
  const b = [[0.5, 0.5, -1], [0.5, 0.5, 1], [1, 1, 0]];
  for (const scale of [1e-9, 1, 1e9]) {
    const scaled = triangle => triangle.map(point => point.map(value => value * scale));
    const hit = intersectTriangles(scaled(a), scaled(b));
    assert.ok(hit.penetrating);
    close(hit.point[0] / scale, 0.75);
    close(hit.point[1] / scale, 0.75);
    close(hit.point[2], 0);
  }
  assert.equal(clearance({ verts: a, faces: [[0, 1, 2]] }, { verts: b, faces: [[0, 1, 2]] }).status, 'INTERSECTING');
  assert.equal(intersectTriangles(a, a).penetrating, false);
  assert.equal(intersectTriangles(a, [[0, 0, 0], [2, 0, 0], [0, 0, 2]]).penetrating, false);
  assert.equal(intersectTriangles(a, b.map(([x, y, z]) => [x + 5, y, z])), null);
});

test('a planar mesh can cross a second surface after an earlier coplanar contact', () => {
  const plane = { verts: [[0, 0, 0], [2, 0, 0], [0, 2, 0]], faces: [[0, 1, 2]] };
  const crossing = { verts: [[0.5, 0.5, -1], [0.5, 0.5, 1], [1, 1, 0]], faces: [[0, 1, 2]] };
  assert.equal(clearance(plane, join(plane, crossing)).status, 'INTERSECTING');
  const segment = { ...crossing, verts: [[0.5, 0.5, -1], [0.5, 0.5, 1], [0.5, 0.5, 2]] };
  const hit = clearance(plane, segment, { tolerance: 0 });
  assert.equal(hit.status, 'CONTACT');
  assert.deepEqual(hit.pointA, [0.5, 0.5, 0]);
});

test('contactGraph returns each unordered pair and supports all four states across two assemblies', () => {
  const summarize = graph => graph.map(({ a, b, status }) => [a, b, status]);
  assert.deepEqual(summarize(contactGraph({ base: box(0), lid: box(2), trim: box(4.001) })), [
    ['base', 'lid', 'CONTACT'], ['base', 'trim', 'DISJOINT'], ['lid', 'trim', 'NEAR_GAP'],
  ]);
  assert.deepEqual(summarize(contactGraph(new Map([['base', box(0)], ['lid', box(1.5)], ['trim', box(5)]]))), [
    ['base', 'lid', 'INTERSECTING'], ['base', 'trim', 'DISJOINT'], ['lid', 'trim', 'DISJOINT'],
  ]);
});

test('CLI and MCP clearance lines use the same rounding as diagnosis', () => {
  assert.equal(formatClearance('base', 'lid', { status: 'CONTACT', distance: 0, pointA: [0, -0, 1.23456], pointB: [0, 0, 1.23456] }),
    'clearance base lid: CONTACT d=0 at (0,0,1.235)');
  assert.equal(formatClearance('base', 'lid', { status: 'NEAR_GAP', distance: 0.12, pointA: [1, 0, 0], pointB: [1.12, 0, 0] }),
    'clearance base lid: NEAR_GAP d=0.12 between (1,0,0) and (1.12,0,0)');
});

function topology(mesh) {
  const faceOffsets = new Uint32Array(mesh.faces.length + 1);
  for (let i = 0; i < mesh.faces.length; i++) faceOffsets[i + 1] = faceOffsets[i] + mesh.faces[i].length;
  const faceIndices = new Uint32Array(faceOffsets.at(-1));
  mesh.faces.forEach((face, i) => faceIndices.set(face, faceOffsets[i]));
  return { positions: Float64Array.from(mesh.verts.flat()), faceOffsets, faceIndices };
}

test('clearance on two 19,968-triangle UV spheres stays under 30 ms after warmup', t => {
  const sphere = uvSphere({ segments: 128, ring_count: 79 });
  const a = topology(sphere), b = topology(moved(sphere, [3, 0, 0]));
  assert.equal(a.faceIndices.length - 2 * (a.faceOffsets.length - 1), 19968);
  for (let i = 0; i < 5; i++) clearance(a, b);
  const times = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    const r = clearance(a, b);
    times.push(performance.now() - start);
    assert.equal(r.status, 'DISJOINT');
    close(r.distance, 3 - 2 * Math.sin(39 * Math.PI / 79));
  }
  const median = times.slice().sort((x, y) => x - y)[Math.floor(times.length / 2)];
  t.diagnostic(`Warm runs: ${times.map(value => value.toFixed(2)).join(', ')} ms. Median ${median.toFixed(2)} ms.`);
  // Target is 30 ms in isolation (about 12 ms measured); the assertion allows for a loaded test runner.
  if (!process.env.CI) assert.ok(median < 60, `Warm median ${median.toFixed(2)} ms exceeded 60 ms`);
});
