import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareSurface } from '../learn/src/surface-compare.js';
import { loadGLB } from './helpers/glb.mjs';

// Port of the six quad loops in pipeline/blender/lesson.py::blocks.
function box(mesh, low, high, open = []) {
  const ids = Array.from({ length: 8 }, (_, k) => mesh.addVert(low.map((x, i) => k & (4 >> i) ? high[i] : x)));
  const sides = [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
  sides.forEach((cycle, i) => { if (!open.includes(i)) mesh.addFace(cycle.map(k => ids[k])); });
}

function seed(lesson) {
  const mesh = new Mesh();
  if (lesson.startsWith('stack')) {
    const block = lesson === 'stack-block';
    box(mesh, [-0.5, block ? -0.5 : -0.35, 0], [0.5, block ? 0.5 : 0.35, block ? 1 : 0.25]);
  } else if (lesson.startsWith('mirror')) {
    const table = lesson === 'mirror-table';
    box(mesh, [0,0,table ? 0.7 : 0.4], table ? [0.55,0.35,0.76] : [0.7,0.2,0.47], [0,2]);
    box(mesh, table ? [0.45,0.25,0] : [0.56,0.07,0], table ? [0.51,0.31,0.7] : [0.64,0.15,0.4], [5]);
  } else {
    // The source cylinder has one quad strip per bisect_plane cut and two ngon caps.
    const square = lesson === 'twisted-column';
    const [n, intervals, radius, height] = square ? [4,28,0.26,1.4] : [6,24,0.17,0.95];
    let previous;
    for (let j = 0; j <= intervals; j++) {
      const ring = Array.from({length:n}, (_, i) => {
        const t = i * 2 * Math.PI / n + (square ? Math.PI / 4 : Math.PI / 2);
        return mesh.addVert([radius * Math.cos(t), radius * Math.sin(t), height * j / intervals]);
      });
      if (!previous) mesh.addFace(ring.toReversed());
      else ring.forEach((v,i) => mesh.addFace([previous[i],previous[(i+1)%n],ring[(i+1)%n],v]));
      if (j === intervals) mesh.addFace(ring);
      previous = ring;
    }
  }
  return mesh;
}

function triangles(mesh) {
  return [...mesh.faces.values()].flatMap(cycle => cycle.slice(2).map((v,i) =>
    [cycle[0], cycle[i+1], v].map(id => Array.from(mesh.verts.get(id)))));
}

const lessons = ['stack-block','stack-cushion','mirror-table','mirror-bench','twisted-column','twisted-candle'];
for (const lesson of lessons) test(lesson + ' modifier surfaces', async () => {
  const dir = new URL('../learn/public/examples/modifiers/' + lesson + '/', import.meta.url);
  const timeline = JSON.parse(await readFile(new URL('timeline.json', dir)));
  const stack = new ModifierStack(seed(lesson)), modifiers = {};
  let expected;
  for (const [i, step] of timeline.steps.entries()) {
    if (step.id.includes('simple_deform')) break;
    const [, type, field] = step.id.split('.');
    if (step.action === 'add_modifier') modifiers[type] = stack.add(type.toUpperCase());
    if (step.action === 'set_value') modifiers[type][field] = step.value;
    if (step.action === 'toggle_modifier') stack.toggle(modifiers[type]);
    if (step.action === 'move_modifier') stack.move(modifiers[type], 0);
    if (step.action === 'apply_modifier') {
      stack.apply(modifiers[type]);
      assert.deepEqual(stack.modifiers, [modifiers.subsurf]);
    }
    if (step.mesh || !expected) expected = [...(await loadGLB(new URL(step.mesh ?? timeline.initial.mesh, dir))).values()][0].local;
    if (process.env.DEBUG_MOD) console.log(lesson,i+1,triangles(stack.evaluate())[0],expected[0]);
    const result = compareSurface(triangles(stack.evaluate()), expected, {tol:1e-4});
    assert.ok(result.ok, (i+1) + ' ' + JSON.stringify(result));
  }
  const changed = stack.modifiers.at(-1);
  if (changed.type === 'SUBSURF') changed.levels = 0;
  else changed.amount = 0;
  assert.equal(compareSurface(triangles(stack.evaluate()), expected, {tol:1e-4}).ok, false);
});
