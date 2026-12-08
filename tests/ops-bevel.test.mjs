import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { invoke, adjust } from '../learn/src/operators.js';
import { bevelEdges } from '../learn/src/ops/bevel.js';
import { lessonGesture } from './operators.test.mjs';

function check(mesh, edit, step, options) {
  const comparison = compareEdit(toEdit(mesh), { ...edit, selection: step.after.selection }, options);
  assert.ok(comparison.ok, step.id + ' ' + comparison.reason);
}

function evaluate(base, params) {
  const field = name => params['redo.mesh.bevel.' + name];
  return bevelEdges(base, { offset: field('offset'), segments: field('segments'), profile: field('profile'),
    affect: field('affect'), offsetType: field('offset_type'), clampOverlap: field('clamp_overlap') });
}

function selectEdges(mesh, edges) {
  mesh.selection = { edges: new Set(edges), faces: new Set(),
    verts: new Set([...edges].flatMap(e => mesh.edges.get(e))) };
}

function tap(mesh, step) {
  const edit = toEdit(mesh);
  const matches = edit.edges.flatMap(([a, b], i) => edit.verts[a].every((x, axis) =>
    Math.abs((x + edit.verts[b][axis]) / 2 - step.value[axis]) < 1e-4) ? [mesh.indexMap.edges[i]] : []);
  assert.equal(matches.length, 1);
  selectEdges(mesh, step.toggle ? [...mesh.selection.edges, ...matches] : matches);
}

for (const lesson of ['bevel-edges', 'bevel-corner', 'project-mug', 'project-jug']) {
  const url = new URL('../learn/public/examples/modeling/' + lesson + '/timeline.json', import.meta.url);
  const { steps } = JSON.parse(await readFile(url, 'utf8'));
  const start = steps.findIndex(s => s.operator === 'mesh.bevel');
  const prior = steps.slice(0, start).findLast(s => s.edit);
  const transform = prior.after.scene.objects.find(o => o.name === prior.edit.object);
  // Both rim snapshots round X and Y to four decimals. Their independent rounding
  // can accumulate to one unit in each axis when replaying from the saved edit.
  function comparisonOptions(step) {
    if (lesson === 'project-mug' && step.id === 'redo.mesh.bevel.segments') {
      return { tol: Math.SQRT2 * 1e-4 };
    }
  }
  function initial(selection) {
    return fromEdit({ ...prior.edit, selection }, transform);
  }
  function values(params, step) {
    return step.action === 'menu' ? invoke(step.operator, lessonGesture(lesson, start + 1))
      : adjust(params, step.id, step.value);
  }

  test(lesson + ' isolated bevel and redo from the pre-operation edit', () => {
    let params;
    for (const step of steps.slice(start)) {
      const base = initial(steps[start - 1].after.selection);
      const snapshot = toEdit(base);
      params = values(params, step);
      check(evaluate(base, params), step.edit, step, comparisonOptions(step));
      assert.deepEqual(toEdit(base), snapshot);
    }
  });

  test(lesson + ' from the preceding edit through edge selection and bevel adjustments', () => {
    let mesh = initial(prior.after.selection), base, params;
    for (const step of steps.slice(steps.indexOf(prior) + 1)) {
      if (step.action === 'tap') {
        tap(mesh, step);
      } else if (step.operator === 'mesh.select_edge_loop_multi') {
        const [edge] = mesh.selection.edges;
        selectEdges(mesh, mesh.edgeLoop(edge));
      } else if (step.operator === 'mesh.bevel') {
        if (step.action === 'menu') base = mesh;
        params = values(params, step);
        mesh = evaluate(base, params);
      } else {
        assert.equal(step.action, 'select_mode');
      }
      check(mesh, step.edit ?? prior.edit, step, comparisonOptions(step));
    }
  });
}

// A closed rim has no terminal caps. Each pair of adjacent strips shares one
// profile row, including the pair that closes the loop.
test('beveling a closed square rim produces two continuous bands', () => {
  const square = [[-1,-1], [1,-1], [1,1], [-1,1]];
  const ring = (radius, z) => square.map(([x, y]) => [radius * x, radius * y, z]);
  const band = (lower, upper) => square.map((_, i) => {
    const next = (i + 1) % square.length;
    return [lower + i, lower + next, upper + next, upper + i];
  });
  const bottom = [3, 2, 1, 0];
  const base = fromEdit({ verts: [...ring(1, 0), ...ring(1, 1)], edges: [],
    faces: [bottom, ...band(0, 4), [4, 5, 6, 7]] });
  const edges = square.map((_, i) => base.edgeBetween(4 + i, 4 + (i + 1) % 4));
  const width = 0.25;
  const mesh = bevelEdges(base, { edges, offset: width, segments: 2 });
  const middle = 1 - width * (1 - Math.SQRT1_2);
  const reference = fromEdit({
    verts: [...ring(1, 0), ...ring(1, 1 - width), ...ring(middle, middle), ...ring(1 - width, 1)],
    edges: [], faces: [bottom, ...band(0, 4), ...band(4, 8), ...band(8, 12), [12, 13, 14, 15]],
  });
  for (const face of reference.faces.keys()) {
    if (face < 5 || face > 12) continue;
    reference.selection.faces.add(face);
    const cycle = reference.faces.get(face);
    cycle.forEach((v, i) => {
      reference.selection.verts.add(v);
      reference.selection.edges.add(reference.edgeBetween(v, cycle[(i + 1) % cycle.length]));
    });
  }
  const comparison = compareEdit(toEdit(mesh), toEdit(reference));
  assert.ok(comparison.ok, comparison.reason);
});

function cube() {
  return fromEdit({
    verts: [[-1,-1,-1], [1,-1,-1], [1,1,-1], [-1,1,-1],
      [-1,-1,1], [1,-1,1], [1,1,1], [-1,1,1]],
    edges: [],
    faces: [[0,3,2,1], [4,5,6,7], [0,1,5,4], [1,2,6,5], [2,3,7,6], [3,0,4,7]],
  });
}

const fixture = JSON.parse(await readFile(new URL('./fixtures/bevel-cube-blender.json', import.meta.url)));
for (const { selection, offset, segments, verts, faces } of fixture.cases) {
  test(`Blender cube bevel, ${selection}, offset ${offset}, ${segments} segment(s)`, () => {
    const base = cube();
    // The fixture generator selects the three edges incident to (-1, -1, -1).
    const edges = selection === 'all 12 edges' ? base.edges.keys() : base.vertexEdges.get(base.indexMap.verts[0]);
    const mesh = bevelEdges(base, { edges, segments, offset, profile: fixture.profile,
      offsetType: fixture.offset_type, clampOverlap: fixture.clamp_overlap });

    // Derive the fixture edges from its oriented faces. Blender did not export selection flags.
    const reference = fromEdit({ verts, faces, edges: [] });
    const expected = { verts, faces, edges: toEdit(reference).edges };
    const comparison = compareEdit(toEdit(mesh), expected, { tol: 1e-4 });
    assert.ok(comparison.ok, comparison.reason);
  });
}
