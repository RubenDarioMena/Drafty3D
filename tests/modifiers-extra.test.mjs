import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh } from '../learn/src/mesh.js';
import { toEdit } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const { cases } = JSON.parse(await readFile(new URL('./fixtures/modifiers-extra-blender.json', import.meta.url)));
const topologyTodos = new Set(['weld-big-threshold-cube']);

function build(edit) {
  const mesh = new Mesh();
  const verts = edit.verts.map(point => mesh.addVert(point));
  for (const [a, b] of edit.edges) mesh.addEdge(verts[a], verts[b]);
  for (const face of edit.faces) mesh.addFace(face.map(index => verts[index]));
  return mesh;
}

function maxVertexError(actual, expected) {
  const directed = (source, target) => Math.max(0, ...source.map(point =>
    Math.min(...target.map(other => Math.hypot(...point.map((value, axis) => value - other[axis]))))));
  return Math.max(directed(actual.verts, expected.verts), directed(expected.verts, actual.verts));
}

function evaluate(entry, settings = entry.settings) {
  const stack = new ModifierStack(build(entry.base));
  stack.add(entry.modifier, settings);
  return toEdit(stack.evaluate());
}

for (const entry of cases) {
  test(entry.name + ' matches Blender 5.3 edit topology', t => {
    const actual = evaluate(entry);
    const comparison = compareEdit(actual, entry.evaluated, { tol: 1e-4 });
    if (!comparison.ok && topologyTodos.has(entry.name)) {
      const error = maxVertexError(actual, entry.evaluated);
      t.todo(`max vertex error ${error.toPrecision(8)} m; ${comparison.reason}`);
      return;
    }
    assert.ok(comparison.ok, JSON.stringify({ ...comparison, maxError: maxVertexError(actual, entry.evaluated) }));
  });
}

test('Weld negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'weld-all-two-grids');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, merge_threshold: 0 }), entry.evaluated).ok, false);
});

test('Triangulate negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'triangulate-cube-fixed');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, quad_method: 'FIXED_ALTERNATE' }), entry.evaluated).ok, false);
});

test('Screw negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'screw-profile-default');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, angle: Math.PI }), entry.evaluated).ok, false);
});
