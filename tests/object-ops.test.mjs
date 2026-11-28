import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Euler, Quaternion } from 'three';
import { applyTransform, createScene, joinObjects, separate, setOrigin } from '../learn/src/scene-ops.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const { cases } = JSON.parse(readFileSync(new URL('./fixtures/object-ops-blender.json', import.meta.url)));
const rotation = values => new Quaternion().setFromEuler(new Euler(...values.map(v => v * Math.PI / 180), 'ZYX'));
const edgesFor = mesh => {
  if (mesh.edges) return mesh.edges;
  const edges = [], seen = new Set();
  for (const face of mesh.faces) face.forEach((a, i) => {
    const b = face[(i + 1) % face.length], key = a < b ? `${a},${b}` : `${b},${a}`;
    if (!seen.has(key)) { seen.add(key); edges.push([a, b]); }
  });
  return edges;
};
const edit = mesh => ({ verts: mesh.verts, edges: edgesFor(mesh), faces: mesh.faces });

function beforeScene(entry) {
  const { objects, active, selected } = entry.before;
  return createScene({ objects, collections: [], active, selected });
}

function run(entry, scene = beforeScene(entry), params = entry.params) {
  switch (entry.operator) {
    case 'object.join': return joinObjects(scene);
    case 'mesh.separate': return separate(scene, { ...params, selectedFaces: entry.beforeSelectedFaces ?? [] });
    case 'object.transform_apply': return applyTransform(scene, params);
    case 'object.origin_set': return setOrigin(scene, params, entry.before.cursor);
    default: throw new Error('Unknown fixture operator ' + entry.operator);
  }
}

function matchesFixture(actual, expected) {
  assert.equal(actual.objects.length, expected.objects.length, 'object count');
  assert.equal(actual.active, expected.active, 'active object');
  assert.deepEqual([...actual.selected].sort(), [...expected.selected].sort(), 'selected objects');
  const byName = new Map(actual.objects.map(object => [object.name, object]));
  for (const reference of expected.objects) {
    const object = byName.get(reference.name);
    assert.ok(object, `missing object ${reference.name}`);
    for (const field of ['location', 'scale']) {
      assert.equal(object[field].length, reference[field].length);
      object[field].forEach((value, i) => assert.ok(Math.abs(value - reference[field][i]) <= 1e-4,
        `${reference.name}.${field}[${i}]: ${value} != ${reference[field][i]}`));
    }
    assert.ok(rotation(object.rotation).angleTo(rotation(reference.rotation)) <= 1e-4,
      `${reference.name}.rotation`);
    const comparison = compareEdit(edit(object.mesh), edit(reference.mesh), { tol: 1e-4 });
    assert.ok(comparison.ok, `${reference.name}.mesh: ${comparison.reason}`);
  }
}

for (const entry of cases) {
  test(`Blender ${entry.operator}: ${entry.name}`, () => {
    matchesFixture(run(entry), entry.after);
  });
}

test('negative control: join without the other object selected does not match Blender', () => {
  const entry = cases.find(item => item.name === 'join');
  const scene = beforeScene(entry);
  scene.selected = [scene.active];
  assert.throws(() => matchesFixture(joinObjects(scene), entry.after), assert.AssertionError);
});

test('negative control: separate selects the requested face indices', () => {
  const entry = cases.find(item => item.name === 'separate-selected');
  const wrong = separate(beforeScene(entry), { type: 'SELECTED', selectedFaces: [0] });
  assert.throws(() => matchesFixture(wrong, entry.after), assert.AssertionError);
});

test('negative control: transform apply respects its component flags', () => {
  const entry = cases.find(item => item.name === 'apply-all');
  const wrong = applyTransform(beforeScene(entry), { location: false, rotation: true, scale: true });
  assert.throws(() => matchesFixture(wrong, entry.after), assert.AssertionError);
});

test('negative control: set origin uses the requested cursor position', () => {
  const entry = cases.find(item => item.name === 'origin-to-cursor');
  const wrong = setOrigin(beforeScene(entry), entry.params, [0, 0, 0]);
  assert.throws(() => matchesFixture(wrong, entry.after), assert.AssertionError);
});
