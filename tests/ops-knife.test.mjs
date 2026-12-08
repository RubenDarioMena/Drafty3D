import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { knifeCut } from '../learn/src/ops/knife.js';

function matches(mesh, edit) {
  const result = compareEdit(toEdit(mesh), edit);
  assert.ok(result.ok, result.reason);
}

for (const lesson of ['cut-and-join', 'cut-and-patch']) {
  test(lesson + ' confirms either stroke direction and can discard a complete stroke', async () => {
    const url = new URL('../learn/public/examples/modeling/' + lesson + '/timeline.json', import.meta.url);
    const { steps } = JSON.parse(await readFile(url, 'utf8'));
    const [merged, modal, cut] = steps.slice(3, 6);
    const transform = merged.after.scene.objects.find(o => o.name === merged.edit.object);
    const mesh = fromEdit({ ...merged.edit, selection: modal.after.selection }, transform);
    const before = toEdit(mesh);
    const expected = { ...cut.edit, selection: cut.after.selection };
    const options = { points: cut.knife.points, view: cut.camera };
    assert.equal(compareEdit(before, expected).ok, false);
    matches(knifeCut(mesh, { ...options, confirmed: false }), before);
    for (const points of [options.points, options.points.toReversed()]) {
      const out = knifeCut(mesh, { ...options, points });
      assert.deepEqual([out.verts.size, out.edges.size, out.faces.size], [7, 11, 6]);
      matches(out, expected);
    }
    const wrong = [options.points[0], [0, 0, 1.6]];
    assert.equal(compareEdit(toEdit(knifeCut(mesh, { ...options, points: wrong })), expected).ok, false);
    assert.deepEqual(toEdit(mesh), before);
  });
}

const view = { position: [0, 0, 5], target: [0, 0, 0], ortho: 2, regionHeight: 0 };
const quad = [[0,0,0], [1,0,0], [1,1,0], [0,1,0]];
const meshOf = (verts, faces) => fromEdit({ verts, faces, edges: [] });
const cut = (mesh, points) => knifeCut(mesh, { points, view });

test('a stroke crosses two faces in depth order and leaves the occluded sheet intact', () => {
  const back = quad.map(([x,y]) => [2*x,y,-1]);
  const verts = [...back, ...quad, [2,0,0], [2,1,0]];
  const mesh = meshOf(verts, [[0,1,2,3], [4,5,6,7], [5,8,9,6]]);
  const expected = meshOf([...verts, [0,0.5,0], [1,0.5,0], [2,0.5,0]],
    [[0,1,2,3], [4,5,11,10], [10,11,6,7], [5,8,12,11], [11,12,9,6]]);
  for (const points of [[[-1,0.5,0], [3,0.5,0]], [[2,0.5,0], [1,0.5,0], [0,0.5,0]]]) {
    matches(cut(mesh, points), toEdit(expected));
  }
});

test('perspective intersections are interpolated at the depth of the crossed edge', () => {
  const verts = [[-1,-1,0],[0,-1,1],[1,-1,0],[1,1,0],[0,1,1],[-1,1,0]];
  const mesh = meshOf(verts, [[0,1,4,5],[1,2,3,4]]);
  const camera = { ...view, ortho: undefined, fov: 45 };
  // y/zDepth is 0.1 throughout the screen stroke. The ridge is one unit closer.
  const out = knifeCut(mesh, { view: camera, points: [[-1,0.5,0],[1,0.5,0]] });
  matches(out, toEdit(meshOf([...verts, [-1,0.5,0],[0,0.4,1],[1,0.5,0]],
    [[0,1,7,6],[6,7,4,5],[1,2,8,7],[7,8,3,4]])));
});

test('a bent path ends at an existing vertex without duplicating the corner', () => {
  const mesh = meshOf(quad, [[0,1,2,3]]);
  matches(cut(mesh, [[0,0.5,0],[0.4,0.6,0],[1,1,0]]),
    toEdit(meshOf([...quad, [0,0.5,0],[0.4,0.6,0]], [[4,0,1,2,5],[2,3,4,5]])));
  for (const points of [[quad[0], quad[1]], [quad[3], quad[3]], [[-1,1,0], quad[3]]]) {
    matches(cut(mesh, points), toEdit(mesh));
  }
});

test('later segments can cross a previously inserted chord', () => {
  const mesh = meshOf(quad, [[0,1,2,3]]);
  const out = cut(mesh, [quad[0], quad[2], quad[1], quad[3]]);
  matches(out, toEdit(meshOf([...quad, [0.5,0.5,0]], [[0,1,4],[1,2,4],[2,3,4],[3,0,4]])));
});

test('retracing to the same edge point leaves no loose split vertex', () => {
  const mesh = meshOf(quad, [[0,1,2,3]]);
  matches(cut(mesh, [[0,0.5,0], [0.5,0.5,0], [0,0.5,0]]), toEdit(mesh));
});

test('a concave face splits only on the two intervals inside its boundary', () => {
  const verts = [[0,0,0],[3,0,0],[3,3,0],[2,3,0],[2,1,0],[1,1,0],[1,3,0],[0,3,0]];
  const mesh = meshOf(verts, [[0,1,2,3,4,5,6,7]]);
  const out = cut(mesh, [[-1,2,0],[4,2,0]]);
  matches(out, toEdit(meshOf([...verts, [0,2,0],[1,2,0],[2,2,0],[3,2,0]],
    [[8,0,1,11,10,4,5,9],[8,9,6,7],[10,11,2,3]])));
});
