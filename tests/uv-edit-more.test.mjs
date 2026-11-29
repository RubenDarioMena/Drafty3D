import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { runUVOperator } from '../learn/src/uv/operators.js';
import { geometryMap, maxUVError } from './helpers/mesh-match.mjs';

const fixtureUrl = new URL('./fixtures/uv-edit-more-blender.json', import.meta.url);
const fixturePath = new URL(fixtureUrl).pathname;
const fixture = JSON.parse(readFileSync(fixtureUrl, 'utf8'));

function makeMesh(snapshot) {
  const mesh = fromEdit({ ...snapshot, edges: [] });
  mesh.uvEdgeSelection = new Map((snapshot.uvEdgeSelection ?? []).map((flags, index) =>
    [mesh.indexMap.faces[index], flags.slice()]));
  mesh.operatorFaceIndex = new Map((snapshot.operatorFaceIndex ?? []).map((index, face) =>
    [mesh.indexMap.faces[face], index]));
  return mesh;
}

function assertState(actualMesh, expected, label) {
  const actual = toEdit(actualMesh), matches = geometryMap(actual, expected);
  assert.ok(matches, `${label}: geometry or face winding differs`);
  const error = maxUVError(actual, expected);
  assert.ok(error <= 1e-6, `${label}: max UV error ${error}`);
  const seams = edit => (edit.seams ?? []).map(pair => pair.slice().sort((a, b) => a - b).join(',')).sort();
  assert.deepEqual(seams(actual), seams(expected), `${label}: seam selection differs`);
  for (let face = 0; face < matches.length; face++) {
    const { index, offset } = matches[face];
    for (let corner = 0; corner < actual.faces[face].length; corner++) {
      const expectedCorner = (offset + corner) % expected.faces[index].length;
      assert.equal(actual.uvSelection?.[face]?.[corner] ?? false,
        expected.uvSelection?.[index]?.[expectedCorner] ?? false,
        `${label}: UV selection differs at face ${index}, corner ${expectedCorner}`);
      assert.equal(actual.uvPins?.[face]?.[corner] ?? false,
        expected.uvPins?.[index]?.[expectedCorner] ?? false,
        `${label}: UV pins differ at face ${index}, corner ${expectedCorner}`);
    }
  }
}

const copyCase = fixture.cases.find(entry => entry.operator === 'uv.copy');
for (const entry of fixture.cases) {
  test(`Blender ${fixture.blender} ${entry.operator}: ${entry.name}`, () => {
    const mesh = makeMesh(entry.before);
    const context = { ...(entry.context ?? {}) };
    if (entry.operator === 'uv.paste') context.clipboard = copyCase.clipboard;
    const result = runUVOperator(mesh, entry.operator, entry.params, context);
    assertState(mesh, entry.after, entry.name);
    if (entry.operator === 'uv.copy') assert.deepEqual(result, entry.clipboard, `${entry.name}: clipboard data differs`);
  });
}

test.todo('uv.select_loop: Blender 5.3 poll passed, but EXEC_DEFAULT returned CANCELLED for the explicit normalized UV location; the background Image Editor has no View2D mapping');
test.todo('uv.select_edge_ring: Blender 5.3 poll passed, but EXEC_DEFAULT returned CANCELLED for the explicit normalized UV location; the background Image Editor has no View2D mapping');

test('neighboring UV operator parameter cases produce distinct Blender states', () => {
  const byName = new Map(fixture.cases.map(entry => [entry.name, entry]));
  const state = entry => JSON.stringify({ uv: entry.after.uv, selection: entry.after.uvSelection,
    edgeSelection: entry.after.uvEdgeSelection, seams: entry.after.seams, pins: entry.after.uvPins });
  for (const [leftName, rightName] of fixture.neighborPairs) {
    const left = byName.get(leftName), right = byName.get(rightName);
    assert.ok(left && right, `neighboring pair ${leftName}/${rightName} exists`);
    assert.notEqual(state(left), state(right), `${leftName} and ${rightName}: Blender states unexpectedly match`);
  }
});

test('UV operator negative controls expose mode, seed, pivot and sticky-selection differences', () => {
  const byName = name => fixture.cases.find(entry => entry.name === name);
  const diff = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  assert.ok(diff(byName('stitch-vertex-midpoint').after.uv, byName('stitch-edge-midpoint').after.uv),
    'EDGE stitch must differ from the VERTEX reference');
  assert.ok(diff(byName('randomize-seed-17').after.uv, byName('randomize-seed-29').after.uv),
    'a different random seed must change randomized UVs');
  assert.ok(diff(byName('transform-rotate-center').after.uv, byName('transform-rotate-cursor').after.uv),
    'a wrong pivot must change the transformed UVs');
  assert.ok(diff(byName('select-more-location').after.uvSelection, byName('select-more-vertex').after.uvSelection),
    'SHARED_VERTEX must differ from SHARED_LOCATION on the UV seam');
});

test('UV paste negative control rejects an island with mismatched face adjacency', () => {
  const entry = fixture.cases.find(item => item.name === 'paste-matching-topology');
  const clipboard = structuredClone(copyCase.clipboard);
  clipboard[0].neighbors.push(clipboard.length - 1);
  const mesh = makeMesh(entry.before);
  runUVOperator(mesh, 'uv.paste', {}, { clipboard });
  assertState(mesh, entry.before, 'paste with wrong topology');
});

test('UV operator fixture is pinned byte for byte with full precision', () => {
  const bytes = readFileSync(fixturePath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    'b77fed433a904cbefaf1996c71cf917bc24c853c886ca5312cf20b75136f9ea7');
  assert.ok(fixture.cases.every(entry => entry.before.uv.flat(2).every(Number.isFinite)));
  assert.ok(fixture.cases.every(entry => entry.before.cornerAddress.length === entry.before.faces.length));
});
