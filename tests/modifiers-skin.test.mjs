import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/modifiers-skin-blender.json', import.meta.url)));
const cases = new Map(fixture.cases.map(c => [c.name, c]));

function evaluate(c, skin = c.skin) {
  const mesh = new Mesh();
  mesh.skinVertices = new Map();
  c.vertices.forEach((point, i) => mesh.skinVertices.set(mesh.addVert(point), skin[i]));
  for (const [a, b] of c.edges) mesh.addEdge(a, b);
  const stack = new ModifierStack(mesh);
  stack.add('SKIN', fixture.settings);
  return stack.evaluate();
}

function matches(mesh, expected) {
  assert.equal(mesh.verts.size, expected.vertices.length);
  for (const [i, co] of mesh.verts) {
    for (let j = 0; j < 3; j++) {
      assert.ok(Math.abs(co[j] - expected.vertices[i][j]) <= 3e-7, // two float32 ulps at |x| ~ 2
        `vertex ${i} axis ${j}: ${co[j]} vs ${expected.vertices[i][j]}`);
    }
  }
  assert.deepEqual([...mesh.faces.values()], expected.faces);
  assert.deepEqual([...mesh.edges.values()], expected.edges);
  assert.equal(mesh.smoothFaces.size, 0);
}

for (const c of fixture.cases) {
  if (['Y branch', 'X branch', 'small tree'].includes(c.name)) {
    test.todo(`SKIN ${c.name} needs Blender's branch hull faces and frame bridges`,
      () => matches(evaluate(c), c.output));
  } else {
    test('SKIN ' + c.name, () => matches(evaluate(c), c.output));
  }
}

test('SKIN neighbouring Blender references differ', () => {
  fixture.cases.slice(1).forEach((c, i) => assert.notDeepEqual(c.output, fixture.cases[i].output));
});

test('SKIN wrong root and ignored second radius both change geometry', () => {
  const c = cases.get('non-uniform radii');
  for (const name of ['interior root', 'ignore radius y']) {
    const modified = evaluate(c, cases.get(name).skin);
    matches(modified, cases.get(name).output);
    assert.throws(() => matches(modified, c.output), assert.AssertionError);
  }
});
