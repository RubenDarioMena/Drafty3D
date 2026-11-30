import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { Mesh, fromEdit } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareSurface } from '../learn/src/surface-compare.js';
import { glbObjects, io, loadGLB } from './helpers/glb.mjs';
import { extrudeEdges } from '../learn/src/ops/extrude.js';
import { grid } from '../learn/src/primitives.js';

// Port of the six quad loops in pipeline/blender/lesson.py::blocks.
function box(mesh, low, high, open = []) {
  const ids = Array.from({ length: 8 }, (_, k) => mesh.addVert(low.map((x, i) => k & (4 >> i) ? high[i] : x)));
  const sides = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  sides.forEach((cycle, i) => { if (!open.includes(i)) mesh.addFace(cycle.map(k => ids[k])); });
}

function seed(lesson) {
  const mesh = new Mesh();
  if (lesson.startsWith('stack')) {
    const block = lesson === 'stack-block';
    box(mesh, [-0.5, block ? -0.5 : -0.35, 0], [0.5, block ? 0.5 : 0.35, block ? 1 : 0.25]);
  } else if (lesson.startsWith('mirror')) {
    const table = lesson === 'mirror-table';
    box(mesh, [0, 0, table ? 0.7 : 0.4], table ? [0.55, 0.35, 0.76] : [0.7, 0.2, 0.47], [0, 2]);
    box(mesh, table ? [0.45, 0.25, 0] : [0.56, 0.07, 0], table ? [0.51, 0.31, 0.7] : [0.64, 0.15, 0.4], [5]);
  } else {
    // The source cylinder has one quad strip per bisect_plane cut and two ngon caps.
    const square = lesson === 'twisted-column';
    const [n, intervals, radius, height] = square ? [4, 28, 0.26, 1.4] : [6, 24, 0.17, 0.95];
    let previous;
    for (let j = 0; j <= intervals; j++) {
      const ring = Array.from({ length: n }, (_, i) => {
        const t = i * 2 * Math.PI / n + (square ? Math.PI / 4 : Math.PI / 2);
        return mesh.addVert([radius * Math.cos(t), radius * Math.sin(t), height * j / intervals]);
      });
      if (!previous) mesh.addFace(ring.toReversed());
      else ring.forEach((v, i) => mesh.addFace([previous[i], previous[(i + 1) % n], ring[(i + 1) % n], v]));
      if (j === intervals) mesh.addFace(ring);
      previous = ring;
    }
  }
  return mesh;
}

// open_cylinder creates a 16-gon floor and 16 side quads. Simple
// Solidify duplicates these loops and bridges the upper boundary. Read
// only the positions from the preceding step, keeping those source loops.
function solidifiedCylinder(triangles) {
  const mesh = new Mesh();
  const points = [...new Map(triangles.flat().map(p => [p.join(), p])).values()];
  assert.equal(points.length, 64);
  const radius = ([x, y]) => Math.hypot(x, y);
  const sorted = points.sort((a, b) => a[2] - b[2] || radius(b) - radius(a));
  const rings = [0, 16, 32, 48].map(start => sorted.slice(start, start + 16)
    .sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]))
    .map(p => mesh.addVert(p)));
  const [base, floor, rim, lip] = rings;
  mesh.addFace(base.toReversed());
  mesh.addFace(floor);
  for (const [a, b] of [[base, rim], [rim, lip], [lip, floor]]) {
    a.forEach((v, i) => {
      const j = (i + 1) % a.length;
      mesh.addFace([v, a[j], b[j], b[i]]);
    });
  }
  return mesh;
}

function triangles(mesh) {
  return [...mesh.faces.values()].flatMap(cycle => cycle.slice(2).map((v, i) =>
    [cycle[0], cycle[i + 1], v].map(id => Array.from(mesh.verts.get(id)))));
}

// As in modifiers-array-mirror, measure a second Draco round trip after a
// rotation and stretch to sample fresh quantization bins at the lesson scale.
io.registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule() });
async function compressionError(path) {
  const document = await io.read(fileURLToPath(path));
  const positions = document.getRoot().listMeshes().flatMap(mesh =>
    mesh.listPrimitives().map(primitive => primitive.getAttribute('POSITION')));
  for (const accessor of new Set(positions)) {
    const data = accessor.getArray();
    for (let i = 0; i < data.length; i += 3) {
      const [x, y, z] = data.subarray(i, i + 3);
      data.set([2 * (0.8 * x - 0.6 * z) + 0.13, 1.7 * y, 2 * (0.6 * x + 0.8 * z)], i);
    }
  }
  const vertices = doc => [...new Map([...glbObjects(doc).values()][0].local.flat().map(p => [p.join(), p])).values()];
  const before = vertices(document);
  await document.transform(draco({ method: 'edgebreaker' }));
  const after = vertices(await io.readBinary(await io.writeBinary(document)));
  assert.equal(before.length, after.length);
  const error = Math.max(...before.map(([x, y, z]) =>
    Math.min(...after.map(p => Math.hypot(x - p[0], y - p[1], z - p[2])))));
  assert.ok(error > 0 && error < 1e-4);
  return error;
}

const lessons = ['stack-block', 'stack-cushion', 'mirror-table', 'mirror-bench',
  'twisted-column', 'twisted-candle', 'cup', 'bowl'];
for (const lesson of lessons) test(lesson + ' modifier surfaces', async t => {
  const dir = new URL('../learn/public/examples/modifiers/' + lesson + '/', import.meta.url);
  const timeline = JSON.parse(await readFile(new URL('timeline.json', dir)));
  const vessel = ['cup', 'bowl'].includes(lesson);
  const input = vessel ? timeline.steps[2].mesh : timeline.initial.mesh;
  const dracoError = await compressionError(new URL(input, dir));
  t.diagnostic(input + ' Draco round-trip displacement (m): ' + dracoError);
  const tol = 1e-4 + dracoError;
  async function reference(path) {
    const objects = await loadGLB(new URL(path, dir));
    assert.equal(objects.size, 1);
    return [...objects.values()][0].local;
  }
  let expected = await reference(input);
  const stack = new ModifierStack(vessel ? solidifiedCylinder(expected) : seed(lesson));
  const matches = (mesh, target = expected) => compareSurface(triangles(mesh), target, { tol });
  assert.ok(matches(stack.base).ok, 'Input cage differs from ' + input);
  const modifiers = {};
  let bevelOnly;
  for (const step of timeline.steps.slice(vessel ? 3 : 1)) {
    const [, type, field] = step.id.split('.');
    if (type === 'simple_deform') break;
    if (step.action === 'add_modifier') modifiers[type] = stack.add(type.toUpperCase());
    const modifier = modifiers[type];
    if (step.action === 'set_value') {
      assert.ok(Object.hasOwn(modifier, field));
      modifier[field] = step.value;
    }
    if (step.action === 'toggle_modifier') {
      stack.toggle(modifier);
      assert.equal(modifier.show_viewport, step.value);
    }
    if (step.action === 'move_modifier') {
      assert.equal(step.value, 'FIRST');
      stack.move(modifier, 0);
    }
    if (step.action === 'apply_modifier') {
      stack.apply(modifier);
      assert.deepEqual(stack.modifiers, [modifiers.subsurf]);
      assert.ok(matches(stack.base, bevelOnly).ok, 'Apply bakes the bevel-only surface into the base');
    }
    if (step.mesh) expected = await reference(step.mesh);
    const result = matches(stack.evaluate());
    assert.ok(result.ok, step.id + ' ' + JSON.stringify(result));
    if (step.action === 'toggle_modifier' && !step.value) bevelOnly = expected;

    if ((step.action === 'add_modifier' && type === 'bevel' && modifiers.subsurf) || step.action === 'move_modifier') {
      // On the block no edge passes the angle limit after Subsurf. Reversing
      // the order is observable even when changing Bevel width would be inert.
      const index = stack.indexOf(modifier);
      stack.move(modifier, 1 - index);
      assert.equal(matches(stack.evaluate()).ok, false, step.id + ' wrong order');
      stack.move(modifier, index);
    } else {
      const changed = step.action === 'apply_modifier' ? modifiers.subsurf : modifier;
      const property = step.action === 'set_value' ? field : 'show_viewport';
      const value = changed[property];
      changed[property] = typeof value === 'boolean' ? !value : property === 'segments' ? 1 : 0;
      assert.equal(matches(stack.evaluate()).ok, false, step.id + ' wrong ' + property);
      changed[property] = value;
    }
  }
});

test('Catmull-Clark refines an open quad and projects its cubic boundary to the limit', () => {
  const mesh = new Mesh();
  mesh.addFace([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]].map(p => mesh.addVert(p)));
  const stack = new ModifierStack(mesh);
  const modifier = stack.add('SUBSURF');
  const rounded = stack.evaluate();
  assert.equal(rounded.verts.size, 9);
  assert.equal(rounded.faces.size, 4);
  assert.ok([...rounded.faces.values()].every(face => face.length === 4));
  assert.deepEqual([...rounded.verts.get(0)], [1 / 6, 1 / 6, 0]);
  modifier.boundary_smooth = 'PRESERVE_CORNERS';
  assert.deepEqual([...stack.evaluate().verts.get(0)], [0, 0, 0]);
  assert.equal(compareSurface(triangles(rounded), triangles(stack.evaluate())).ok, false);
});

test('Bevel joins a corner when adjacent extruded edge rails have opposite winding', () => {
  const mesh = fromEdit(grid({ x_subdivisions: 3, y_subdivisions: 3, size: 2 }));
  mesh.selection.edges = new Set([mesh.indexMap.edges[0], mesh.indexMap.edges[3]]);
  const extruded = extrudeEdges(mesh, { offset: [0.01, 0.01, 0.01] });
  const stack = new ModifierStack(extruded);
  stack.add('BEVEL', { amount: 0.1, segments: 1, angle: 30, clamp_overlap: true });
  assert.doesNotThrow(() => stack.evaluate());
});

test('Bevel skips an open cap when an internal edge extrusion leaves unmatched rails', () => {
  const mesh = fromEdit(grid({ x_subdivisions: 3, y_subdivisions: 3, size: 2 }));
  mesh.selection.edges = new Set([mesh.indexMap.edges[1], mesh.indexMap.edges[4]]);
  const extruded = extrudeEdges(mesh, { offset: [0.01, 0.01, 0.01] });
  const stack = new ModifierStack(extruded);
  stack.add('SOLIDIFY', { thickness: 0.05, offset: 0 });
  stack.add('BEVEL', { amount: 0.1, segments: 1, angle: 30, clamp_overlap: true });
  assert.doesNotThrow(() => stack.evaluate());
});
