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
  stack.add('SKIN', { ...fixture.settings, ...c.settings });
  return stack.evaluate();
}

function matches(mesh, expected) {
  assert.equal(mesh.verts.size, expected.vertices.length);
  // Two float32 rounding steps at the mesh's coordinate scale also bound
  // components near zero after cancellation in the transported frame.
  const extent = expected.vertices.reduce((max, co) => Math.max(max, ...co.map(Math.abs)), 0);
  const tolerance = 2 * 2 ** (Math.floor(Math.log2(extent || 1)) - 23);
  for (const [i, co] of mesh.verts) {
    for (let j = 0; j < 3; j++) {
      assert.ok(Math.abs(co[j] - expected.vertices[i][j]) <= tolerance,
        `vertex ${i} axis ${j}: ${co[j]} vs ${expected.vertices[i][j]}`);
    }
  }
  assert.deepEqual([...mesh.faces.values()], expected.faces);
  assert.deepEqual([...mesh.edges.values()], expected.edges);
  assert.deepEqual([...mesh.faces.keys()].map(id => mesh.smoothFaces.has(id)),
    expected.smooth ?? expected.faces.map(() => false));
}

for (const c of fixture.cases) {
  test('SKIN ' + c.name, () => matches(evaluate(c), c.output));
}

test('SKIN neighbouring Blender references differ', () => {
  fixture.cases.slice(1).forEach((c, i) => assert.notDeepEqual(c.output, fixture.cases[i].output));
});

test('SKIN branch options affect the corresponding Blender output', () => {
  // Hold the input mesh fixed, including its position relative to the symmetry plane.
  for (const c of fixture.cases.filter(c => c.settings)) {
    const baseline = evaluate({ ...c, settings: {} });
    if (c.settings.use_smooth_shade) {
      assert.deepEqual([...baseline.faces.values()], c.output.faces);
      assert.notDeepEqual([...baseline.faces.keys()].map(id => baseline.smoothFaces.has(id)), c.output.smooth);
    } else if (c.settings.branch_smoothing) {
      assert.deepEqual([...baseline.faces.values()], c.output.faces);
      assert.throws(() => matches(baseline, c.output), /vertex \d+ axis \d+/);
    } else {
      assert.notDeepEqual([...baseline.faces.values()], c.output.faces, c.name);
    }
  }
});

test('SKIN wrong root and ignored second radius both change geometry', () => {
  const c = cases.get('non-uniform radii');
  for (const name of ['interior root', 'ignore radius y']) {
    const modified = evaluate(c, cases.get(name).skin);
    matches(modified, cases.get(name).output);
    assert.throws(() => matches(modified, c.output), assert.AssertionError);
  }
});
