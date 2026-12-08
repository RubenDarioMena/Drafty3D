import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { circle, cone, cube, cylinder, grid, icoSphere, plane, torus, uvSphere } from '../learn/src/primitives.js';
import { beginOperator, createScene } from '../learn/src/scene-ops.js';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/primitives-blender.json', import.meta.url), 'utf8'));
const primitiveFunctions = { circle, cone, cylinder, grid, ico_sphere: icoSphere, plane, torus, uv_sphere: uvSphere };

function comparePrimitive(entry, params = entry.params) {
  const mesh = fromEdit(primitiveFunctions[entry.primitive](params));
  applySelection(mesh, entry.mesh.select);
  return compareEdit(toEdit(mesh), { ...entry.mesh, selection: entry.mesh.select }, { tol: 1e-4 });
}

for (const entry of fixture.primitives) {
  test(`${entry.primitive} ${JSON.stringify(entry.params)} matches Blender 5.3 Edit Mode`, () => {
    const result = comparePrimitive(entry);
    assert.ok(result.ok, result.reason);
  });
}

test('circle rejects a wrong segment count', () => {
  const entry = fixture.primitives.find(item => item.primitive === 'circle' && !item.params.vertices);
  assert.equal(compareEdit(circle({ ...entry.params, vertices: 31 }), entry.mesh, { tol: 1e-4 }).ok, false);
});

for (const path of ['basics/modes', 'basics/modes-tower', 'modeling/project-mug', 'modeling/project-jug',
  'modeling/proportional-hill', 'modeling/proportional-dent']) {
  test(path + ' first Edit Mode capture', () => {
    const url = new URL('../learn/public/examples/' + path + '/timeline.json', import.meta.url);
    const { initial, steps } = JSON.parse(readFileSync(url));
    let state = { scene: createScene(initial.scene) };
    for (const step of steps) {
      if (step.edit) {
        const o = state.scene.objects.find(o => o.name === state.scene.active);
        const actual = toEdit(fromEdit(o.mesh ?? cube({ size: 1 })), o);
        const comparison = compareEdit(actual, step.edit);
        assert.ok(comparison.ok, comparison.reason);
        return;
      }
      state = step.action === 'redo_value' ? state.redo(step.id, step.value)
        : beginOperator(state.scene, step.operator);
    }
    assert.fail('Missing edit capture');
  });
}

test('default and adjusted primitive topology counts', () => {
  const counts = mesh => [mesh.verts.length, mesh.edges.length, mesh.faces.length];
  assert.deepEqual(counts(cylinder()), [64,96,34]);
  assert.deepEqual(counts(cylinder({ vertices: 8 })), [16,24,10]);
  assert.deepEqual(counts(cylinder({ vertices: 8, end_fill_type: 'NOTHING' })), [16,24,8]);
  assert.deepEqual(counts(uvSphere()), [482,992,512]);
  assert.deepEqual(counts(uvSphere({ segments: 12, ring_count: 6 })), [62,132,72]);
  assert.deepEqual(counts(grid()), [121,220,100]);
  assert.deepEqual(counts(plane()), [4,4,1]);
  assert.deepEqual(counts(circle()), [32,32,0]);
  assert.deepEqual(counts(cone()), [33,64,33]);
  assert.deepEqual(counts(torus()), [576,1152,576]);
  assert.deepEqual(counts(icoSphere()), [42,120,80]);
});

for (const [lesson, vertices, segments, rings, size] of [
  ['add-objects', 8, 12, 6, 1], ['add-shapes', 6, 16, 8, 1.5],
]) {
  test(lesson + ' preserves adjusted geometry across location edits', () => {
    const url = new URL('../learn/public/examples/basics/' + lesson + '/timeline.json', import.meta.url);
    const { initial, steps } = JSON.parse(readFileSync(url));
    let state = { scene: createScene(initial.scene) };
    for (const [index, step] of steps.entries()) {
      state = step.action === 'redo_value' ? state.redo(step.id, step.value)
        : beginOperator(state.scene, step.operator);
      const mesh = state.scene.objects.find(o => o.name === state.scene.active).mesh;
      const counts = [mesh.verts.length, mesh.edges.length, mesh.faces.length];
      if (index < 2) {
        assert.deepEqual(counts, [8,12,6]);
        assert.equal(Math.max(...mesh.verts.flat()) * 2, index === 0 ? 2 : size);
      } else if (index < 5) {
        const sides = index === 2 ? 32 : vertices;
        assert.deepEqual(counts, [2 * sides, 3 * sides, sides + 2]);
      } else {
        const n = index === 5 ? 32 : segments;
        const r = index < 7 ? 16 : rings;
        assert.deepEqual(counts, [2 + n * (r - 1), n * (2 * r - 1), n * r]);
      }
    }
  });
}
