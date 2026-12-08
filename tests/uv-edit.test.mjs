import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { loadProject, saveProject } from '../learn/src/io/project.js';
import { alignUV, weldUV, mergeUVByDistance, snapSelected,
  snapCursorToSelected, selectSplit, pinUV, clearPin } from '../learn/src/uv/edit.js';
import { geometryMap, maxUVError } from './helpers/mesh-match.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/uv-edit-blender.json', import.meta.url), 'utf8'));

function makeMesh(snapshot) {
  return fromEdit({ ...snapshot, edges: [] });
}

function assertUVState(actual, expected, label) {
  const matches = geometryMap(actual, expected);
  assert.ok(matches, `${label}: geometry or face winding differs`);
  const seams = edit => (edit.seams ?? []).map(pair => pair.slice().sort((a, b) => a - b).join(',')).sort();
  assert.deepEqual(seams(actual), seams(expected), `${label}: seam edges differ`);
  const error = maxUVError(actual, expected);
  assert.ok(error <= 1e-5, `${label}: max loop UV error ${error}`);
  for (let face = 0; face < matches.length; face++) {
    const { index, offset } = matches[face];
    for (let corner = 0; corner < actual.faces[face].length; corner++) {
      assert.equal(actual.uvSelection?.[face]?.[corner] ?? false,
        expected.uvSelection?.[index]?.[(offset + corner) % expected.uvSelection[index].length] ?? false,
        `${label}: UV selection differs at face ${index}, corner ${(offset + corner) % actual.faces[face].length}`);
      assert.equal(actual.uvPins?.[face]?.[corner] ?? false,
        expected.uvPins?.[index]?.[(offset + corner) % expected.uvPins[index].length] ?? false,
        `${label}: UV pin differs at face ${index}, corner ${(offset + corner) % actual.faces[face].length}`);
    }
  }
}

function run(entry, mesh) {
  switch (entry.operator) {
    case 'uv.align': return alignUV(mesh, entry.params.axis);
    case 'uv.weld': return weldUV(mesh);
    case 'uv.remove_doubles': return mergeUVByDistance(mesh, {
      threshold: entry.params.threshold, useUnselected: entry.params.use_unselected });
    case 'uv.snap_selected': return snapSelected(mesh, {
      target: entry.params.target, cursor: entry.cursor });
    case 'uv.snap_cursor': return snapCursorToSelected(mesh);
    case 'uv.select_split': return selectSplit(mesh);
    case 'uv.pin': return entry.params.clear ? clearPin(mesh) : pinUV(mesh);
    default: throw new Error(`Unsupported UV fixture operator ${entry.operator}`);
  }
}

for (const entry of fixture.cases) {
  test(`Blender ${fixture.blender} UV edit: ${entry.name}`, () => {
    const mesh = makeMesh(entry.before);
    const cursor = run(entry, mesh);
    assertUVState(toEdit(mesh), entry.after, entry.name);
    if (entry.operator === 'uv.snap_cursor') {
      assert.ok(cursor, `${entry.name}: selected UVs should yield a cursor location`);
      assert.ok(Math.hypot(...cursor.map((value, axis) => value - entry.cursorAfter[axis])) <= 1e-5,
        `${entry.name}: cursor differs from Blender`);
    }
  });
}

test('UV editing negative controls preserve the Blender cases as changed states', () => {
  const byName = name => fixture.cases.find(entry => entry.name === name);
  for (const entry of fixture.cases.filter(value => value.operator === 'uv.align')) {
    assert.ok(maxUVError(entry.before, entry.after) > 1e-5, `${entry.name}: untouched UVs unexpectedly match`);
  }
  const weld = byName('weld-two-selected');
  assert.ok(maxUVError(weld.before, weld.after) > 1e-5, 'weld: untouched UVs unexpectedly match');
  for (const entry of fixture.cases.filter(value => value.operator === 'uv.remove_doubles')) {
    assert.ok(maxUVError(entry.before, entry.after) > 1e-5, `${entry.name}: untouched UVs unexpectedly match`);
  }
  for (const entry of fixture.cases.filter(value => value.operator === 'uv.snap_selected')) {
    assert.ok(maxUVError(entry.before, entry.after) > 1e-5, `${entry.name}: untouched UVs unexpectedly match`);
  }
  const snapCursor = byName('snap-cursor-selected');
  assert.ok(Math.hypot(...snapCursor.cursorBefore.map((value, axis) => value - snapCursor.cursorAfter[axis])) > 1e-5,
    'snap cursor: unchanged cursor unexpectedly matches');
  const split = byName('select-split');
  assert.notDeepEqual(split.before.uvSelection, split.after.uvSelection,
    'select split: untouched selection unexpectedly matches');
  for (const name of ['pin-selected', 'clear-pin-selected']) {
    const entry = byName(name);
    assert.notDeepEqual(entry.before.uvPins, entry.after.uvPins,
      `${name}: untouched pins unexpectedly match`);
  }
});

test('UV corner selection and pins survive Mesh conversion and clone', () => {
  const entry = fixture.cases.find(value => value.name === 'clear-pin-selected');
  const mesh = makeMesh(entry.after);
  const copy = mesh.copy();
  assert.deepEqual(toEdit(copy).uvSelection, entry.after.uvSelection);
  assert.deepEqual(toEdit(copy).uvPins, entry.after.uvPins);
});

test('UV corner selection and pins survive project serialization', () => {
  const entry = fixture.cases.find(value => value.name === 'clear-pin-selected');
  const mesh = makeMesh(entry.after);
  const project = loadProject(saveProject({ objects: [{ name: 'Grid', mesh }] }));
  const restored = project.objects[0].mesh;
  assert.deepEqual(toEdit(restored).uvSelection, entry.after.uvSelection);
  assert.deepEqual(toEdit(restored).uvPins, entry.after.uvPins);
});
