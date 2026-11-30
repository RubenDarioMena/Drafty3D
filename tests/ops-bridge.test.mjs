import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { invoke } from '../learn/src/operators.js';
import { bridgeEdgeLoops } from '../learn/src/ops/bridge.js';
import { cube } from '../learn/src/primitives.js';

for (const lesson of ['project-mug', 'project-jug']) {
  test(lesson + ' bridges both selected caps from step 19', async () => {
    const url = new URL('../learn/public/examples/modeling/' + lesson + '/timeline.json', import.meta.url);
    const { steps } = JSON.parse(await readFile(url, 'utf8'));
    const [before, after] = steps.slice(18, 20);
    const object = before.after.scene.objects.find(o => o.name === before.edit.object);
    const base = fromEdit({ ...before.edit, selection: before.after.selection }, object);
    const snapshot = toEdit(base);
    const fields = invoke(after.operator), prefix = 'redo.' + after.operator + '.';
    const options = { numberCuts: fields[prefix + 'number_cuts'], twist: fields[prefix + 'twist_offset'],
      type: fields[prefix + 'type'], useMerge: fields[prefix + 'use_merge'] };
    const expected = { ...after.edit, selection: after.after.selection };
    const result = compareEdit(toEdit(bridgeEdgeLoops(base, options)), expected);
    assert.ok(result.ok, result.reason);
    // A different selection order must connect the same two oriented boundaries.
    const selection = { ...base.selection, faces: new Set([...base.selection.faces].reverse()) };
    const reversed = bridgeEdgeLoops(base, { ...options, selection });
    const equivalent = compareEdit(toEdit(reversed), expected);
    assert.ok(equivalent.ok, equivalent.reason);
    assert.ok(!compareEdit(snapshot, expected).ok);
    assert.ok(!compareEdit(toEdit(bridgeEdgeLoops(base, { ...options, twist: 1 })), expected).ok);
    assert.deepEqual(toEdit(base), snapshot);
  });
}

test('Bridge Edge Loops bridges two selected closed edge loops', () => {
  const mesh = fromEdit(cube());
  const faces = [...mesh.faces.values()];
  const pair = faces.flatMap((first, i) => faces.slice(i + 1).map(second => [first, second]))
    .find(([first, second]) => first.length === second.length && first.every(vertex => !second.includes(vertex)));
  assert.ok(pair, 'cube has two disjoint matching face loops');
  const edges = new Set(pair.flatMap(cycle => cycle.map((vertex, index) =>
    mesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length]))));
  const selection = { verts: new Set(), edges, faces: new Set() };

  const result = bridgeEdgeLoops(mesh, { selection });

  assert.equal(result.faces.size, mesh.faces.size - 2 + pair[0].length);
  assert.equal(result.selection.faces.size, pair[0].length);
  assert.doesNotThrow(() => fromEdit(toEdit(result)));
});

test('Bridge Edge Loops joins two open boundary loops without cap faces', () => {
  const mesh = new Mesh();
  const loops = [[0, 0, 0], [0, 0, 1]].map(([x, y, z]) => {
    const vertices = [[x, y, z], [x + 1, y, z], [x + 1, y + 1, z], [x, y + 1, z]]
      .map(point => mesh.addVert(point));
    return vertices.map((vertex, index) => mesh.addEdge(vertex, vertices[(index + 1) % vertices.length]));
  });
  mesh.selection.edges = new Set(loops.flat());

  const result = bridgeEdgeLoops(mesh);

  assert.equal(result.faces.size, 4);
  assert.equal(result.selection.faces.size, 4);
  assert.doesNotThrow(() => fromEdit(toEdit(result)));
});
