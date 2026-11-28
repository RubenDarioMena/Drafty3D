import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { Document } from '@gltf-transform/core';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { Vector3 } from 'three';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareSurface } from '../learn/src/surface-compare.js';
import { glbObjects, io, loadGLB } from './helpers/glb.mjs';

const examples = new URL('../learn/public/examples/modifiers/', import.meta.url);
const lessons = ['array-stairs', 'array-floating-steps', 'mirror-table', 'mirror-bench'];

test('measure Draco round-trip error on transformed step-00 geometry', async t => {
  io.registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule() });
  for (const lesson of lessons) {
    const document = await io.read(fileURLToPath(new URL(lesson + '/step-00.glb', examples)));
    // Rotate and stretch to exercise different quantization bins at lesson scale.
    for (const accessor of new Set(document.getRoot().listMeshes().flatMap(mesh =>
      mesh.listPrimitives().map(primitive => primitive.getAttribute('POSITION'))))) {
      const data = accessor.getArray();
      for (let i = 0; i < data.length; i += 3) {
        const [x, y, z] = data.subarray(i, i + 3);
        data.set([2 * (0.8 * x - 0.6 * z) + 0.13, 1.7 * y, 2 * (0.6 * x + 0.8 * z)], i);
      }
    }
    const before = glbObjects(document);
    await document.transform(draco({ method: 'edgebreaker' }));
    const after = glbObjects(await io.readBinary(await io.writeBinary(document)));
    let error = 0;
    for (const [name, object] of before) {
      const decoded = after.get(name).local;
      assert.ok(compareSurface(object.local, decoded, { tol: dracoError[lesson] }).ok);
      const vertices = decoded.flat();
      for (const [x, y, z] of object.local.flat()) {
        error = Math.max(error, Math.min(...vertices.map(p => Math.hypot(x - p[0], y - p[1], z - p[2]))));
      }
    }
    t.diagnostic(lesson + ' transformed step-00 maximum vertex error (m): ' + error);
    assert.ok(error > 0 && error <= dracoError[lesson]);
  }
});

// Maximum measured displacement above, rounded up to the next micrometre.
// This measures a second compression at lesson scale; the original uncompressed
// Blender exports are not shipped. Add the plan's independent 0.1 mm allowance.
const dracoError = {
  'array-stairs': 58e-6, 'array-floating-steps': 41e-6,
  'mirror-table': 39e-6, 'mirror-bench': 48e-6,
};

function baseMesh(triangles) {
  const mesh = new Mesh(), vertices = new Map();
  for (const triangle of triangles) {
    mesh.addFace(triangle.map(point => {
      const key = point.join(',');
      if (!vertices.has(key)) vertices.set(key, mesh.addVert(point));
      return vertices.get(key);
    }));
  }
  return mesh;
}

function worldTriangles(mesh, gltfMatrix) {
  return Array.from(mesh.faces.values(), face => face.map(id => {
    const [x, y, z] = mesh.verts.get(id);
    const world = new Vector3(x, z, -y).applyMatrix4(gltfMatrix);
    return [world.x, -world.z, world.y];
  }));
}

// The GLB JSON retains the uncompressed POSITION accessor bounds. Relative
// offsets multiply any error in those dimensions at every additional copy.
async function arrayDimensionError(path, triangles) {
  const { json } = await io.readAsJSON(fileURLToPath(path));
  const { min, max } = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
  return [0, 2, 1].map((gltfAxis, axis) => {
    const values = triangles.flat().map(point => point[axis]);
    return Math.max(...values) - Math.min(...values) - (max[gltfAxis] - min[gltfAxis]);
  });
}

for (const lesson of lessons) {
  test(lesson + ' evaluates the recorded steps from the local base surface', async () => {
    const directory = new URL(lesson + '/', examples);
    const timeline = JSON.parse(await readFile(new URL('timeline.json', directory)));
    let reference = await loadGLB(new URL(timeline.initial.mesh, directory));
    assert.equal(reference.size, 1);
    const [[name, base]] = reference;
    const stack = new ModifierStack(baseMesh(base.local));
    let tol = 1e-4 + dracoError[lesson];
    const isArray = lesson.startsWith('array-');
    const dimensions = isArray && await arrayDimensionError(new URL(timeline.initial.mesh, directory), base.local);
    let modifier;
    for (const step of timeline.steps.slice(0, isArray ? 4 : 3)) {
      if (step.action === 'add_modifier') modifier = stack.add(step.value.toUpperCase());
      if (step.action === 'set_value') {
        const field = step.id.split('.').at(-1);
        assert.ok(Object.hasOwn(modifier, field));
        modifier[field] = step.value;
      }
      if (isArray && modifier) {
        const factors = [modifier.factor_x, modifier.factor_y, modifier.factor_z];
        const drift = dimensions.map((error, axis) => error * factors[axis] * (modifier.count - 1));
        tol = 1e-4 + dracoError[lesson] + Math.hypot(...drift);
      }
      const actual = worldTriangles(stack.evaluate(), base.matrix);
      if (step.mesh) reference = await loadGLB(new URL(step.mesh, directory));
      assert.deepEqual([...reference.keys()], [name]);
      const comparison = compareSurface(actual, reference.get(name).world, { tol });
      assert.ok(comparison.ok, step.id + ' ' + JSON.stringify(comparison));
    }

    if (isArray) modifier.count--;
    else Object.assign(modifier, { axis_y: false, axis_z: true });
    assert.equal(compareSurface(worldTriangles(stack.evaluate(), base.matrix),
      reference.get(name).world, { tol }).ok, false);
  });
}

test('Mirror welds the shared edge and preserves reflected winding', () => {
  const base = baseMesh([[[0.0002, 0, 0], [1, 0, 0], [0, 1, 0]]]);
  const stack = new ModifierStack(base);
  const mirror = stack.add('MIRROR');
  const result = stack.evaluate();
  assert.equal(result.verts.size, 4);
  const [a, b] = [...result.faces.values()];
  assert.deepEqual(b.filter(id => a.includes(id)), [a[2], a[0]]);
  assert.equal(result.verts.get(a[0])[0], 0);
  assert.equal(result.edgeFaces.get(result.edgeBetween(a[2], a[0])).size, 2);
  mirror.merge = false;
  assert.equal(stack.evaluate().verts.size, 6);
  assert.equal(base.verts.get(0)[0], 0.0002);
});

test('stack edits evaluate in order and applying the first modifier preserves the result', () => {
  const stack = new ModifierStack(baseMesh([[[1, 0, 0], [2, 0, 0], [1, 1, 0]]]));
  const array = stack.add('ARRAY'), mirror = stack.add('MIRROR');
  const extent = () => Math.max(...Array.from(stack.evaluate().verts.values(), p => p[0]));
  assert.equal(extent(), 3);
  stack.move(mirror, 0);
  assert.equal(extent(), 6);
  stack.toggle(mirror);
  assert.equal(extent(), 3);
  stack.toggle(mirror);
  const before = stack.evaluate();
  stack.apply(mirror);
  assert.deepEqual(stack.modifiers, [array]);
  assert.deepEqual(stack.evaluate(), before);
  array.count = 3;
  assert.equal(extent(), 10);
  stack.remove(array);
  assert.equal(extent(), 2);
});

test('surface comparison checks components and interiors independently of triangulation', () => {
  const a = [0, 0, 0], b = [1, 0, 0], c = [1, 1, 0], d = [0, 1, 0];
  const square = [[a, b, c], [c, d, a]];
  assert.ok(compareSurface(square, [[d, a, b], [b, c, d]]).ok);
  const island = [[0.1, 0.1, 0], [0.2, 0.1, 0], [0.1, 0.2, 0]];
  assert.match(compareSurface(square, [...square, island]).reason, /component/);
  // Three corner triangles retain the bounds and touch pairwise, but leave
  // an interior hole. Only samples from the complete surface detect it.
  const ab = [0.5, 0, 0], ad = [0, 0.5, 0], bd = [0.5, 0.5, 0];
  const full = [[a, b, d]], hole = [[a, ab, ad], [ab, b, bd], [ad, bd, d]];
  assert.match(compareSurface(hole, full).reason, /Expected sample/);
  assert.match(compareSurface(full, hole).reason, /Actual sample/);
});

test('GLB instances retain separate local and Blender world coordinates', () => {
  const doc = new Document();
  const positions = doc.createAccessor().setType('VEC3')
    .setArray(new Float32Array([1, 2, 3, 2, 2, 3, 1, 3, 3]));
  const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', positions));
  const parent = doc.createNode().setTranslation([0, 2, 0]);
  parent.addChild(doc.createNode('Moved').setMesh(mesh).setTranslation([4, 0, -1]));
  doc.createScene().addChild(parent).addChild(doc.createNode('Original').setMesh(mesh));
  const objects = glbObjects(doc);
  assert.equal(objects.size, 2);
  assert.deepEqual(objects.get('Original').world[0][0], [1, -3, 2]);
  assert.deepEqual(objects.get('Moved').local, objects.get('Original').local);
  assert.deepEqual(objects.get('Moved').world[0][0], [5, -2, 4]);
});
