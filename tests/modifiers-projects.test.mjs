import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareSurface } from '../learn/src/surface-compare.js';
import { loadGLB } from './helpers/glb.mjs';

// Original quad cages from project_ladder and project_bookshelf in build.py.
// Keeping the open sides and separate islands matters for Mirror and Bevel.
function projectCage(lesson) {
  const mesh = new Mesh();
  const ladder = lesson === 'project-ladder';
  function box(low, high, loops) {
    const corners = Array.from({ length: 8 }, (_, k) =>
      mesh.addVert(low.map((v, i) => k & (4 >> i) ? high[i] : v)));
    for (const loop of loops) mesh.addFace(loop.map(k => corners[k]));
  }
  const sidesY = [[0, 4, 5, 1], [2, 3, 7, 6]];
  box(ladder ? [0, -0.045, 0.08] : [0, -0.14, 0],
    ladder ? [0.2, 0.045, 0.16] : [0.32, 0.14, 0.06],
    [[4, 6, 7, 5], ...sidesY, [0, 2, 6, 4], [1, 5, 7, 3]]);
  box(ladder ? [0.18, -0.06, 0] : [0.3, -0.15, 0],
    ladder ? [0.3, 0.06, 0.25] : [0.38, 0.15, 0.32],
    [[0, 1, 3, 2], [4, 6, 7, 5], ...sidesY]);
  return mesh;
}

function triangles(mesh) {
  return [...mesh.faces.values()].flatMap(face => face.slice(2).map((v, i) =>
    [face[0], face[i + 1], v].map(id => Array.from(mesh.verts.get(id)))));
}

// At step 00 we have both the uncompressed source and its Draco export.
function cageDisplacement(mesh, reference) {
  const corners = [...mesh.verts.values()];
  const decoded = [...new Map(reference.flat().map(p => [p.join(), p])).values()];
  assert.equal(decoded.length, corners.length);
  return Math.max(...corners.map(([x, y, z]) =>
    Math.min(...decoded.map(p => Math.hypot(x - p[0], y - p[1], z - p[2])))));
}

for (const lesson of ['project-bookshelf', 'project-ladder']) {
  test(lesson + ' evaluates the full Array, Mirror, Bevel stack', async t => {
    const dir = new URL('../learn/public/examples/modifiers/' + lesson + '/', import.meta.url);
    const timeline = JSON.parse(await readFile(new URL('timeline.json', dir)));
    async function reference(path) {
      const objects = await loadGLB(new URL(path, dir));
      assert.deepEqual([...objects.keys()], [timeline.object]);
      return objects.get(timeline.object).world;
    }

    const stack = new ModifierStack(projectCage(lesson));
    let expected = await reference(timeline.initial.mesh);
    const error = cageDisplacement(stack.base, expected);
    assert.ok(error > 0 && error < 1e-4);
    t.diagnostic('Initial Draco displacement (m): ' + error);
    const tol = 1e-4 + error;
    const compare = () => compareSurface(triangles(stack.evaluate()), expected, { tol });
    assert.deepEqual(compare(), { ok: true }, timeline.initial.mesh);

    for (const step of timeline.steps) {
      if (step.mesh) expected = await reference(step.mesh);
      if (step.action === 'select_panel') {
        assert.deepEqual(compare(), { ok: true }, step.id);
        // Opening Properties keeps the initial surface; adding Array prematurely changes it.
        const premature = stack.add('ARRAY');
        assert.equal(compare().ok, false, step.id + ' premature Array');
        stack.remove(premature);
        continue;
      }

      let modifier, field, wrong;
      if (step.action === 'add_modifier') {
        modifier = stack.add(step.modifier);
        field = 'show_viewport';
        wrong = false;
      } else {
        assert.equal(step.action, 'set_value');
        modifier = stack.modifiers.find(m => m.type === step.modifier);
        field = step.id.split('.').at(-1);
        assert.ok(Object.hasOwn(modifier, field));
        wrong = modifier[field];
        modifier[field] = step.value;
      }
      assert.deepEqual(compare(), { ok: true }, step.id);
      const correct = modifier[field];
      modifier[field] = wrong;
      assert.equal(compare().ok, false, step.id + ' must reject wrong ' + field);
      modifier[field] = correct;
      assert.deepEqual(compare(), { ok: true }, step.id + ' after retry');
    }
    assert.deepEqual(stack.modifiers.map(m => m.type), ['ARRAY', 'MIRROR', 'BEVEL']);
  });
}
