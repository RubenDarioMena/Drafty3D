import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { Triangle, Vector3 } from 'three';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareSurface } from '../learn/src/surface-compare.js';
import { glbObjects, io, loadGLB } from './helpers/glb.mjs';

io.registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule() });
const examples = new URL('../learn/public/examples/modifiers/', import.meta.url);

function baseMesh(triangles) {
  const mesh = new Mesh(), ids = new Map();
  for (const tri of triangles) {
    mesh.addFace(tri.map(p => {
      const key = p.join(',');
      if (!ids.has(key)) ids.set(key, mesh.addVert(p));
      return ids.get(key);
    }));
  }
  return mesh;
}

function worldTriangles(mesh, matrix) {
  const triangles = [];
  for (const face of mesh.faces.values()) {
    const points = face.map(id => {
      const [x, y, z] = mesh.verts.get(id);
      const p = new Vector3(x, z, -y).applyMatrix4(matrix);
      return [p.x, -p.z, p.y];
    });
    // Blender normally splits a quad at 0-2. When deformation folds the
    // triangles across that diagonal it switches to the 1-3 split.
    if (points.length === 4) {
      const [a, b, c, d] = points.map(p => new Vector3(...p));
      const first = Triangle.getNormal(a, b, c, new Vector3());
      const second = Triangle.getNormal(a, c, d, new Vector3());
      if (first.dot(second) < 0) points.push(points.shift());
    }
    for (let i = 1; i < points.length - 1; i++) triangles.push([points[0], points[i], points[i + 1]]);
  }
  return triangles;
}

// Every cross-section of the authored strips has the same four corners. Draco
// quantizes their width and height, but the input accessor retains both bounds.
async function restoreStripSection(mesh, path) {
  const { json } = await io.readAsJSON(fileURLToPath(path));
  const [primitive] = json.meshes[0].primitives;
  const { min, max } = json.accessors[primitive.attributes.POSITION];
  for (const [axis, gltfAxis] of [[0, 0], [2, 1]]) {
    const sides = [...new Set(Array.from(mesh.verts.values(), p => p[axis]))].sort((a, b) => a - b);
    assert.equal(sides.length, 2, 'Expected a rectangular strip section');
    for (const point of mesh.verts.values()) {
      point[axis] = point[axis] === sides[0] ? min[gltfAxis] : max[gltfAxis];
    }
  }
}

// lesson.py builds each strip by bisecting a six-sided box perpendicular to Y.
// Each side between consecutive cuts is one quad, as is each end cap. The
// convex input rectangles retain Blender's original 0-2 diagonal in step-00.
function restoreStripFaces(mesh, cuts) {
  const levels = [...new Set(Array.from(mesh.verts.values(), p => p[1]))].sort((a, b) => a - b);
  assert.equal(levels.length, cuts + 2);
  const panels = new Map();
  for (const [id, face] of mesh.faces) {
    const points = face.map(v => mesh.verts.get(v));
    const axis = [0, 1, 2].find(i => points.every(p => p[i] === points[0][i]));
    assert.notEqual(axis, undefined);
    const rings = points.map(p => levels.indexOf(p[1]));
    assert.equal(Math.max(...rings) - Math.min(...rings), axis === 1 ? 0 : 1);
    const key = [axis, points[0][axis], Math.min(...rings)].join(',');
    if (!panels.has(key)) panels.set(key, []);
    panels.get(key).push(id);
  }
  assert.equal(panels.size, 4 * (cuts + 1) + 2);
  for (const pair of panels.values()) {
    assert.equal(pair.length, 2);
    const [a, b] = pair.map(id => mesh.faces.get(id));
    const tip = a.findIndex(v => !b.includes(v));
    assert.equal(a.filter(v => b.includes(v)).length, 2);
    const start = a[(tip + 2) % 3], end = a[(tip + 1) % 3];
    const diagonal = mesh.edgeBetween(start, end);
    for (const id of pair) mesh.removeFace(id);
    mesh.removeEdge(diagonal);
    mesh.addFace([start, a[tip], end, b.find(v => !a.includes(v))]);
  }
}

// Repeat the pipeline's compression on a rotated, stretched input at lesson scale.
async function measureDraco(path, name) {
  const doc = await io.read(fileURLToPath(path));
  const positions = new Set(doc.getRoot().listMeshes().flatMap(m =>
    m.listPrimitives().map(p => p.getAttribute('POSITION'))));
  for (const accessor of positions) {
    const data = accessor.getArray();
    for (let i = 0; i < data.length; i += 3) {
      const [x, y, z] = data.subarray(i, i + 3);
      data.set([2 * (0.8 * x - 0.6 * z) + 0.13, 1.7 * y, 2 * (0.6 * x + 0.8 * z)], i);
    }
  }
  const before = glbObjects(doc).get(name).world;
  await doc.transform(draco({ method: 'edgebreaker' }));
  const after = glbObjects(await io.readBinary(await io.writeBinary(doc))).get(name).world;
  const unique = tris => [...new Map(tris.flat().map(p => [p.join(','), p])).values()];
  const decoded = unique(after);
  let error = 0;
  for (const [x, y, z] of unique(before)) {
    error = Math.max(error, Math.min(...decoded.map(p => Math.hypot(x - p[0], y - p[1], z - p[2]))));
  }
  return error;
}

// Reproduce the authored inputs in build.py (bezier_curve and the default
// Bezier circle primitive) until the helpers are regenerated with their spline.
function authoredSpline(name) {
  assert.ok(['Path', 'Ring'].includes(name), 'Unknown authored spline');
  const cyclic = name === 'Ring';
  const knots = cyclic ? [[-0.6, 0], [0, 0.6], [0.6, 0], [0, -0.6]]
    : [[0, 0], [0.6, 0.55], [1.2, 0.05], [1.8, 0.6]];
  const points = knots.map((co, i) => {
    const prev = knots[i - 1] ?? (cyclic ? knots.at(-1) : co.map((v, j) => 2 * v - knots[1][j]));
    const next = knots[i + 1] ?? (cyclic ? knots[0] : co.map((v, j) => 2 * v - prev[j]));
    const a = co.map((v, j) => v - prev[j]), b = next.map((v, j) => v - co[j]);
    const la = Math.hypot(...a), lb = Math.hypot(...b);
    const dir = a.map((v, j) => v / la + b[j] / lb);
    const handle = length => [...co.map((v, j) => v + length * dir[j] / (2.5614 * Math.hypot(...dir))), 0];
    return { co: [...co, 0], left: handle(-la), right: handle(lb) };
  });
  return { points, resolution: 12, cyclic, meshToCurve: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] };
}

for (const [lesson, first, last] of [
  ['cup', 2, 3], ['bowl', 2, 3], ['twisted-column', 5, 7], ['twisted-candle', 5, 7],
  ['curve-garden-path', 2, 4], ['curve-ring-track', 2, 4],
]) {
  test(lesson + ' evaluates the recorded modifier', async t => {
    const dir = new URL(lesson + '/', examples);
    const timeline = JSON.parse(await readFile(new URL('timeline.json', dir)));
    const path = new URL(first === 5 ? timeline.steps[3].mesh : timeline.initial.mesh, dir);
    const base = (await loadGLB(path)).get(timeline.object);
    const cage = timeline.initial.cage;
    let mesh;
    if (cage) {
      mesh = new Mesh();
      for (const point of cage.vertices) mesh.addVert(point);
      for (const face of cage.faces) mesh.addFace(face);
    } else {
      mesh = baseMesh(base.local);
      if (lesson.startsWith('curve-')) {
        await restoreStripSection(mesh, path);
        restoreStripFaces(mesh, lesson === 'curve-ring-track' ? 63 : 47);
      }
    }
    const stack = new ModifierStack(mesh);
    const error = await measureDraco(path, timeline.object);
    const tol = 1e-4 + error;
    t.diagnostic('Measured Draco displacement (m): ' + error);
    let modifier;
    for (let n = first; n <= last; n++) {
      const step = timeline.steps[n - 1];
      let field, wrongValue;
      if (step.action === 'add_modifier') {
        modifier = stack.add(step.modifier);
        if (modifier.type === 'CURVE') {
          modifier.targets = timeline.helpers.map(helper => ({
            name: helper.name, spline: helper.spline ?? authoredSpline(helper.name),
          }));
          field = 'object';
          wrongValue = modifier.targets[0].name;
        } else {
          field = modifier.type === 'SOLIDIFY' ? 'thickness' : 'angle';
          wrongValue = 0;
        }
      } else {
        field = step.id.split('.').at(-1);
        assert.ok(Object.hasOwn(modifier, field));
        wrongValue = modifier[field];
        modifier[field] = step.value;
      }
      const expected = step.mesh ? (await loadGLB(new URL(step.mesh, dir))).get(timeline.object) : base;
      const compare = () => compareSurface(worldTriangles(stack.evaluate(), base.matrix), expected.world, { tol });
      assert.deepEqual(compare(), { ok: true }, 'step ' + n);
      const correct = modifier[field];
      modifier[field] = wrongValue;
      assert.equal(compare().ok, false, 'step ' + n + ' must reject the wrong ' + field);
      modifier[field] = correct;
    }
  });
}
