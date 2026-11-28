import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { Ray, Vector3 } from 'three';
import { Mesh } from '../learn/src/mesh.js';
import { meshToGeometry } from '../learn/src/mesh-three.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { applyStep, initialState, isSolved } from '../learn/src/state.js';
import { compareSurface } from '../learn/src/surface-compare.js';
import { io, loadGLB, glbObjects } from './helpers/glb.mjs';

io.registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule() });

function triangleMesh(triangles) {
  const mesh = new Mesh(), ids = new Map();
  for (const triangle of triangles) mesh.addFace(triangle.map(p => {
    if (!ids.has(p.join())) ids.set(p.join(), mesh.addVert(p));
    return ids.get(p.join());
  }));
  return mesh;
}

// Both authored helpers are right prisms extruded along Y. Recover the front
// cap by walking its wire edges and pair each corner with its extrusion edge.
function helperMesh(segments) {
  const mesh = new Mesh(), ids = new Map(), neighbors = new Map();
  for (let i = 0; i < segments.length; i += 2) {
    const [a, b] = segments.slice(i, i + 2).map(p => {
      if (!ids.has(p.join())) ids.set(p.join(), mesh.addVert(p));
      return ids.get(p.join());
    });
    for (const [v, w] of [[a, b], [b, a]]) {
      if (!neighbors.has(v)) neighbors.set(v, []);
      neighbors.get(v).push(w);
    }
  }
  const y = id => mesh.verts.get(id)[1];
  const frontY = Math.min(...[...neighbors.keys()].map(y));
  const front = [[...neighbors.keys()].find(id => y(id) === frontY)];
  let prev;
  while (true) {
    const v = front.at(-1);
    const next = neighbors.get(v).find(w => y(w) === frontY && w !== prev);
    if (next === front[0]) break;
    assert.ok(next !== undefined && !front.includes(next));
    front.push(next);
    prev = v;
  }
  assert.equal(front.length * 2, ids.size);
  const area = front.reduce((sum, id, i) => {
    const [x,,z] = mesh.verts.get(id), [u,,v] = mesh.verts.get(front[(i + 1) % front.length]);
    return sum + x*v - u*z;
  }, 0);
  if (area < 0) front.reverse();
  const back = front.map(id => neighbors.get(id).find(w => y(w) !== frontY));
  mesh.addFace(front);
  mesh.addFace(back.toReversed());
  front.forEach((v, i) => {
    const j = (i + 1) % front.length;
    assert.ok(neighbors.get(back[i]).includes(back[j]));
    mesh.addFace([v, back[i], back[j], front[j]]);
  });
  return mesh;
}

function triangles(mesh) {
  const positions = meshToGeometry(mesh).getAttribute('position');
  const result = [];
  for (let i = 0; i < positions.count; i += 3) {
    result.push([i, i + 1, i + 2].map(j => [positions.getX(j), -positions.getZ(j), positions.getY(j)]));
  }
  return result;
}

// Probe through the opening, across its wall and beside the cutter. Each ray
// reports all boundary depths, including the recessed back of the opening.
function probeDepths(tris, origin, direction, tol) {
  const ray = new Ray(new Vector3(...origin), new Vector3(...direction));
  const point = new Vector3(), depths = [];
  for (const tri of tris) {
    if (ray.intersectTriangle(...tri.map(p => new Vector3(...p)), false, point)) {
      depths.push(point.distanceTo(ray.origin));
    }
  }
  return depths.sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > tol);
}

async function measureDraco(path, name) {
  const doc = await io.read(fileURLToPath(path));
  const positions = new Set(doc.getRoot().listMeshes().flatMap(m =>
    m.listPrimitives().map(p => p.getAttribute('POSITION'))));
  for (const accessor of positions) {
    const data = accessor.getArray();
    for (let i = 0; i < data.length; i += 3) {
      const [x, y, z] = data.subarray(i, i + 3);
      data.set([2 * (0.8*x - 0.6*z) + 0.13, 1.7*y, 2 * (0.6*x + 0.8*z)], i);
    }
  }
  const vertices = doc => [...new Map(glbObjects(doc).get(name).world.flat().map(p => [p.join(), p])).values()];
  const before = vertices(doc);
  await doc.transform(draco({ method: 'edgebreaker' }));
  const after = vertices(await io.readBinary(await io.writeBinary(doc)));
  assert.equal(after.length, before.length);
  const error = Math.max(...before.map(([x,y,z]) =>
    Math.min(...after.map(p => Math.hypot(p[0]-x, p[1]-y, p[2]-z)))));
  assert.ok(error > 0 && error < 1e-4);
  return error;
}

for (const lesson of ['boolean-birdhouse', 'boolean-lantern']) test(lesson, async t => {
  const dir = new URL('../learn/public/examples/modifiers/' + lesson + '/', import.meta.url);
  const timeline = JSON.parse(await readFile(new URL('timeline.json', dir)));
  const targets = timeline.helpers.map(h => ({ name: h.name, mesh: helperMesh(h.segments) }));
  async function reference(file) {
    const path = new URL(file, dir);
    const error = await measureDraco(path, timeline.object);
    t.diagnostic(file + ' measured Draco displacement (m): ' + error);
    return { expected: (await loadGLB(path)).get(timeline.object).world, tol: 1e-4 + error };
  }
  let { expected, tol } = await reference(timeline.initial.mesh);
  const stack = new ModifierStack(triangleMesh(expected));
  const compare = () => compareSurface(triangles(stack.evaluate()), expected, { tol });
  let modifier;
  for (const step of timeline.steps) {
    if (step.mesh) ({ expected, tol } = await reference(step.mesh));
    if (step.action === 'select_panel') {
      const initial = initialState(timeline);
      assert.equal(isSolved(initial, step), false);
      assert.equal(isSolved(applyStep(initial, step), step), true);
    } else {
      let field, wrong;
      if (step.action === 'add_modifier') {
        modifier = stack.add(step.modifier, { targets });
        assert.equal(modifier.operation, 'DIFFERENCE');
        assert.equal(modifier.solver, 'EXACT');
        assert.equal(modifier.object, null);
        field = 'object';
        wrong = targets[0].name;
      } else {
        assert.equal(step.action, 'set_value');
        field = step.id.split('.').at(-1);
        assert.ok(Object.hasOwn(modifier, field));
        wrong = modifier[field];
        modifier[field] = step.value;
      }
      const correct = modifier[field];
      modifier[field] = wrong;
      assert.equal(compare().ok, false, step.id + ' wrong ' + field);
      modifier[field] = correct;
    }
    const evaluated = stack.evaluate();
    assert.ok([...evaluated.edgeFaces.values()].every(faces => faces.size === 2), step.id + ' watertight');
    const actual = triangles(evaluated);
    for (const [origin, direction] of [
      [[0.013, -1, 0.337], [0, 1, 0]], [[-1, -0.175, 0.337], [1, 0, 0]],
      [[0.16, -1, 0.337], [0, 1, 0]],
    ]) {
      const hits = probeDepths(actual, origin, direction, tol);
      const depths = probeDepths(expected, origin, direction, tol);
      assert.equal(hits.length, depths.length, step.id + ' boundary count');
      assert.ok(hits.every((hit, i) => Math.abs(hit - depths[i]) <= tol), step.id + ' boundary depths');
    }
    assert.deepEqual(compare(), { ok: true }, step.id);
  }
});

function box(low, high) {
  const mesh = new Mesh();
  for (let i = 0; i < 8; i++) mesh.addVert(low.map((v, axis) => (i & 1 << axis) ? high[axis] : v));
  for (const loop of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) {
    mesh.addFace(loop);
  }
  return mesh;
}

// Oriented volume also detects inside-out cavity walls. CompareSurface alone
// accepts a polygon with its winding reversed.
function volume(mesh) {
  let sixVolume = 0;
  for (const loop of mesh.faces.values()) {
    const [a, ...rest] = loop.map(id => mesh.verts.get(id));
    for (let i = 1; i < rest.length; i++) {
      const b = rest[i - 1], c = rest[i];
      sixVolume += a[0]*(b[1]*c[2] - b[2]*c[1]) + a[1]*(b[2]*c[0] - b[0]*c[2]) + a[2]*(b[0]*c[1] - b[1]*c[0]);
    }
  }
  return sixVolume / 6;
}

test('Boolean distinguishes shared, touching, enclosed and almost coincident boundaries', () => {
  const thin = 2 ** -40;
  for (const [offset, size, overlap] of [
    [[0, 0, 0], 1, 1], [[0.5, 0, 0], 1, 0.5], [[1, 0, 0], 1, 0],
    [[1 - thin, 0, 0], 1, thin], [[0.25, 0.25, 0.25], 0.5, 0.125], [[2, 2, 2], 1, 0],
  ]) {
    const stack = new ModifierStack(box([0, 0, 0], [1, 1, 1]));
    const cutter = box([0, 0, 0], [size, size, size]);
    cutter.transform = { location: offset };
    const mod = stack.add('BOOLEAN', { object: 'other', targets: [{ name: 'other', mesh: cutter }] });
    for (const [operation, expected] of Object.entries({
      UNION: 1 + size ** 3 - overlap, DIFFERENCE: 1 - overlap, INTERSECT: overlap,
    })) {
      mod.operation = operation;
      const result = stack.evaluate();
      assert.ok(Math.abs(volume(result) - expected) < 5e-15, operation + ' at ' + offset);
      assert.ok([...result.edgeFaces.values()].every(faces => faces.size === 2));
      if (expected === 0) assert.equal(result.faces.size, 0);
    }
  }
});

test('A reflected cutter clips a concave prism in object space', () => {
  const mesh = new Mesh();
  const section = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];
  const [bottom, top] = [0, 2].map(z => section.map(([x, y]) => mesh.addVert([x, y, z])));
  mesh.addFace(bottom.toReversed());
  mesh.addFace(top);
  bottom.forEach((v, i) => {
    const j = (i + 1) % section.length;
    mesh.addFace([v, bottom[j], top[j], top[i]]);
  });
  mesh.transform = { location: [5, 0, 0] };
  const cutter = box([0, 0, 0], [1, 1, 1]);
  cutter.transform = { location: [6.5, 0.5, 0.25], scale: [-1, 1, 1] };
  const stack = new ModifierStack(mesh);
  stack.add('BOOLEAN', { object: 'box', targets: [{ name: 'box', mesh: cutter }], operation: 'INTERSECT' });
  const result = stack.evaluate();
  assert.equal(volume(result), 0.75);
  assert.deepEqual(result.transform, mesh.transform);
  assert.ok([...result.edgeFaces.values()].every(faces => faces.size === 2));
});
