import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { invoke } from '../learn/src/operators.js';
import { bridgeEdgeLoops } from '../learn/src/ops/bridge.js';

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
