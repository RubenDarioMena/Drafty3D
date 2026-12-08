import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { invoke, adjust } from '../learn/src/operators.js';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { selectAll } from '../learn/src/ops/merge.js';
import { proportionalTranslate } from '../learn/src/ops/proportional.js';
import { subdivide } from '../learn/src/ops/subdivide.js';
import { grid } from '../learn/src/primitives.js';
import { lessonGesture } from './operators.test.mjs';

for (const lesson of ['proportional-hill', 'proportional-dent']) {
  const url = new URL('../learn/public/examples/modeling/' + lesson + '/timeline.json', import.meta.url);
  const { steps, initial } = JSON.parse(await readFile(url, 'utf8'));
  const edit = steps[3].edit;
  const transform = steps[3].after.scene.objects.find(o => o.name === edit.object);
  const restore = i => fromEdit({ ...edit, selection: steps[i].after.selection }, transform);
  for (const chained of [false, true]) {
    test(lesson + (chained ? ' chained' : ' isolated') + ' proportional steps 5–10', () => {
      let mesh = restore(3), enabled = initial.proportional, base, params;
      for (let i = 4; i <= 9; i++) {
        const step = steps[i];
        if (!chained && i <= 7) mesh = restore(i - 1);
        if (step.operator === 'mesh.select_all') {
          assert.equal(step.path.at(-1), 'menu.select_edit_mesh.none');
          assert.equal(invoke(step.operator), null);
          mesh = selectAll(mesh, { action: 'DESELECT' });
        } else if (step.action === 'tap') {
          const positions = toEdit(mesh).verts;
          const hit = positions.findIndex(p => p.every((x, axis) => Math.abs(x - step.value[axis]) < 1e-4));
          assert.ok(hit >= 0);
          mesh.selection.verts.add([...mesh.verts.keys()][hit]);
        } else if (step.action === 'proportional') {
          enabled = step.value;
        } else {
          if (step.action === 'menu') {
            base = mesh;
            params = invoke(step.operator, { proportional: enabled, ...lessonGesture(lesson, i + 1) });
          } else {
            // Adjust Last Operation always re-evaluates the pre-drag geometry.
            if (!chained) base = restore(6);
            params = adjust(params, step.id, step.value);
          }
          const field = name => params['redo.transform.translate.' + name];
          const radius = field('proportional_size');
          const before = toEdit(base);
          mesh = proportionalTranslate(base, { value: ['x','y','z'].map(a => field('value.' + a)),
            enabled: field('use_proportional_edit'), radius, falloff: field('proportional_edit_falloff') });
          assert.deepEqual(toEdit(base), before);
          const after = toEdit(mesh);
          const source = before.verts[before.selection.verts[0]];
          before.verts.forEach((p, v) => {
            if (Math.hypot(...p.map((x, j) => x - source[j])) > radius) {
              assert.ok(Math.hypot(...p.map((x, j) => x - after.verts[v][j])) <= 1e-4);
            }
          });
        }
        assert.equal(enabled, step.after.proportional);
        const result = compareEdit(toEdit(mesh), { ...(step.edit ?? edit), selection: step.after.selection });
        assert.ok(result.ok, step.id + ' ' + result.reason);
      }
    });
  }
}

test('each falloff uses the nearest selected vertex and a world-space radius', () => {
  const mesh = fromEdit({ verts: [[0,0,0], [3,0,0], [3.75,0,0], [5,0,0]], edges: [], faces: [],
    selection: { verts: [0,1], edges: [], faces: [] } }, { scale: [2,1,0.5], rotation: [0,0,45] });
  for (const [falloff, weight] of Object.entries({ SMOOTH: 0.15625, SPHERE: Math.sqrt(7) / 4,
    ROOT: 0.5, SHARP: 0.0625, LINEAR: 0.25, CONSTANT: 1 })) {
    const out = proportionalTranslate(mesh, { value: [0,0,1], radius: 1, falloff });
    const heights = toEdit(out).verts.map(p => p[2]);
    [1,1,weight,0].forEach((z, i) => assert.ok(Math.abs(heights[i] - z) < 1e-10, falloff));
    assert.deepEqual(out.selection, mesh.selection);
  }
});

test('connected proportional falloff uses Euclidean distance within the selected mesh component', () => {
  const mesh = subdivide(selectAll(fromEdit(grid({ x_subdivisions: 4, y_subdivisions: 4, size: 2 })),
    { action: 'SELECT' }), { cuts: 1, smoothness: 0 });
  const center = [...mesh.verts].find(([, point]) => point.every(value => value === 0))?.[0];
  const target = [...mesh.verts].find(([, point]) => point[0] === -.5 && point[1] === -1)?.[0];
  assert.notEqual(center, undefined);
  assert.notEqual(target, undefined);
  mesh.selection = { verts: new Set([center]), edges: new Set(), faces: new Set() };

  const result = proportionalTranslate(mesh, { value: [0, 0, .6], radius: 1.4,
    falloff: 'SMOOTH', connected: true });
  const height = result.verts.get(target)[2];
  const tolerance = 4 * 2 ** -23 * Math.max(1, Math.abs(height));
  assert.ok(Math.abs(height - 0.06321098655462265) <= tolerance,
    `Blender 5.3 connected proportional height ${height}`);
});
