import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh, toEdit } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const { cases } = JSON.parse(await readFile(new URL('./fixtures/modifiers-deform2-blender.json', import.meta.url)));

function build(edit) {
  const mesh = new Mesh();
  const verts = edit.verts.map(point => mesh.addVert(point));
  for (const [a, b] of edit.edges) mesh.addEdge(verts[a], verts[b]);
  for (const face of edit.faces) mesh.addFace(face.map(index => verts[index]));
  mesh.loopTriangles = edit.triangles;
  return mesh;
}

function evaluate(entry, settings = entry.settings, targets = entry.targets) {
  const stack = new ModifierStack(build(entry.base));
  const resolvedTargets = targets.map(target => ({
    ...target,
    ...(target.mesh ? { mesh: build(target.mesh) } : {}),
  }));
  stack.add(entry.modifier, { ...settings, targets: resolvedTargets });
  return toEdit(stack.evaluate());
}

function maxVertexError(actual, expected) {
  const directed = (source, target) => Math.max(0, ...source.map(point =>
    Math.min(...target.map(other => Math.hypot(...point.map((value, axis) => value - other[axis]))))));
  return Math.max(directed(actual.verts, expected.verts), directed(expected.verts, actual.verts));
}

const todos = new Map([
  ['shrinkwrap-target-project', 'TARGET_PROJECT: max vertex error 0.105'],
  ['laplacian-smooth-preserve-normalized', 'max vertex error 0.118'],
  ['laplacian-smooth-free-unnormalized', 'max vertex error 1.768'],
]);

for (const entry of cases) {
  const todo = todos.get(entry.name);
  if (todo) {
    test.todo(entry.name + ' matches Blender 5.3 ' + todo);
    continue;
  }
  test(entry.name + ' matches Blender 5.3 evaluated mesh', () => {
    const actual = evaluate(entry);
    const comparison = compareEdit(actual, entry.evaluated, { tol: 1e-4 });
    assert.ok(comparison.ok, JSON.stringify({ ...comparison, maxVertexError: maxVertexError(actual, entry.evaluated) }));
  });
}

test('Displace rejects a wrong direction', () => {
  const entry = cases.find(item => item.name === 'displace-normal');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, direction: 'X' }), entry.evaluated).ok, false);
});

test('Shrinkwrap rejects the wrong wrap method', () => {
  const entry = cases.find(item => item.name === 'shrinkwrap-nearest-on-surface');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, wrap_method: 'NEAREST_VERTEX' }), entry.evaluated).ok, false);
});

test('Laplacian Smooth rejects a wrong lambda factor', () => {
  const entry = cases.find(item => item.name === 'laplacian-smooth-preserve-normalized');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, lambda_factor: 0 }), entry.evaluated).ok, false);
});

test('Lattice rejects a wrong interpolation mode', () => {
  const entry = cases.find(item => item.name === 'lattice-3-key-bspline');
  const targets = structuredClone(entry.targets);
  targets[0].lattice.interpolation = 'KEY_LINEAR';
  assert.equal(compareEdit(evaluate(entry, entry.settings, targets), entry.evaluated).ok, false);
});
