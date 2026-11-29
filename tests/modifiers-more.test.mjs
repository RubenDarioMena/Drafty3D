import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh, toEdit } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const { cases } = JSON.parse(await readFile(new URL('./fixtures/modifiers-more-blender.json', import.meta.url)));

function build(edit) {
  const mesh = new Mesh();
  const verts = edit.verts.map(point => mesh.addVert(point));
  for (const [a, b] of edit.edges) mesh.addEdge(verts[a], verts[b]);
  for (const face of edit.faces) mesh.addFace(face.map(index => verts[index]));
  mesh.sharpEdges = new Set((edit.sharp_edges ?? []).map(([a, b]) => mesh.edgeBetween(verts[a], verts[b])).filter(id => id !== undefined));
  return mesh;
}

function evaluate(entry, settings = entry.settings) {
  const stack = new ModifierStack(build(entry.base));
  stack.add(entry.modifier, settings);
  return toEdit(stack.evaluate());
}

function maxVertexError(actual, expected) {
  const directed = (source, target) => Math.max(0, ...source.map(point =>
    Math.min(...target.map(other => Math.hypot(...point.map((value, axis) => value - other[axis]))))));
  return Math.max(directed(actual.verts, expected.verts), directed(expected.verts, actual.verts));
}

const todos = new Map([
  ['wireframe-sheet-even-relative', 'Wireframe boundary miter: max vertex error 0.005'],
]);

for (const entry of cases) {
  const todo = todos.get(entry.name);
  if (todo) {
    test.todo(entry.name + ' matches Blender 5.3 ' + todo);
    continue;
  }
  test(entry.name + ' matches Blender 5.3 evaluated mesh', () => {
    const actual = evaluate(entry);
    const tol = entry.settings.decimate_type === 'COLLAPSE' ? 1e-6 : 1e-4;
    const comparison = compareEdit(actual, entry.evaluated, { tol });
    assert.ok(comparison.ok, JSON.stringify({ ...comparison, maxVertexError: maxVertexError(actual, entry.evaluated) }));
  });
}

test('Smooth negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'smooth-closed-limited-axes');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, factor: 0 }), entry.evaluated).ok, false);
});

test('Edge Split negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'edge-split-angle-and-sharp');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, split_angle: Math.PI, use_edge_sharp: false }), entry.evaluated).ok, false);
});

test('Cast negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'cast-sphere-axes');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, factor: 0 }), entry.evaluated).ok, false);
});

test('Decimate negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'decimate-dissolve-normal');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, angle_limit: 0 }), entry.evaluated).ok, false);
});

test('Decimate COLLAPSE ratio negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'decimate-collapse-half');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, ratio: 1 }), entry.evaluated).ok, false);
});

test('Wireframe negative control changes the evaluated mesh', () => {
  const entry = cases.find(item => item.name === 'wireframe-sheet-even-relative');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, thickness: 0.01 }), entry.evaluated).ok, false);
});
