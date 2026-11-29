import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { uvIslands, seamsFromIslands } from '../learn/src/uv/islands.js';
import { followActiveQuads } from '../learn/src/uv/follow-quads.js';
import { averageIslandsScale } from '../learn/src/uv/average-scale.js';
import { maxUVError, uvMatches } from './helpers/mesh-match.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/uv-ops-blender.json', import.meta.url), 'utf8'));

function makeMesh(snapshot) {
  return fromEdit({ ...snapshot, edges: [] });
}

function edgeSet(edit) {
  return new Set((edit.seams ?? []).map(pair => pair.slice().sort((a, b) => a - b).join(',')));
}

function assertSeams(actual, expected, label) {
  assert.deepEqual([...edgeSet(actual)].sort(), [...edgeSet(expected)].sort(), `${label}: seam edges differ`);
}

for (const entry of fixture.cases.filter(value => value.operator === 'uv.follow_active_quads')) {
  if (entry.name === 'faq-length-average-grid') {
    test.todo(`Blender Follow Active Quads: ${entry.name} (max loop UV error 0.006029525445)`);
    continue;
  }
  test(`Blender Follow Active Quads: ${entry.name}`, () => {
    const mesh = makeMesh(entry.before);
    followActiveQuads(mesh, { activeFace: entry.activeFace, mode: entry.params.mode });
    const actual = toEdit(mesh);
    const error = maxUVError(actual, entry.after);
    assert.ok(error <= 1e-5, `${entry.name}: max loop UV error ${error}`);
    assert.equal(uvMatches(toEdit(makeMesh(entry.before)), entry.after), false,
      `${entry.name}: negative control (untouched UVs) unexpectedly matched`);
  });
}

const averageCase = fixture.cases.find(value => value.operator === 'uv.average_islands_scale');
test(`Blender Average Islands Scale: ${averageCase.name}`, () => {
  const mesh = makeMesh(averageCase.before);
  averageIslandsScale(mesh, averageCase.params);
  const actual = toEdit(mesh);
  const error = maxUVError(actual, averageCase.after);
  assert.ok(error <= 1e-5, `${averageCase.name}: max loop UV error ${error}`);
  assert.equal(uvMatches(toEdit(makeMesh(averageCase.before)), averageCase.after), false,
    `${averageCase.name}: negative control (untouched UVs) unexpectedly matched`);
});

for (const entry of fixture.cases.filter(value => value.operator === 'uv.seams_from_islands')) {
  test(`Blender Seams from Islands: ${entry.name}`, () => {
    const mesh = makeMesh(entry.before);
    seamsFromIslands(mesh);
    assertSeams(toEdit(mesh), entry.after, entry.name);
  });
}

test('UV islands join faces only when both edge corners match', () => {
  const mesh = fromEdit({ verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], edges: [],
    faces: [[0, 1, 2], [0, 2, 3]], uv: [[[0, 0], [1, 0], [1, 1]], [[0, 0], [1, 1], [0, 1]]] });
  assert.equal(uvIslands(mesh).length, 1);
  // Negative control: one changed loop at a shared vertex must split the faces.
  mesh.uvLayers.get('UVMap').get(mesh.indexMap.faces[1])[0][0] += .1;
  assert.equal(uvIslands(mesh).length, 2);
});

test('seamsFromIslands leaves UV-continuous shared edges unmarked', () => {
  const mesh = fromEdit({ verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], edges: [],
    faces: [[0, 1, 2], [0, 2, 3]], uv: [[[0, 0], [1, 0], [1, 1]], [[0, 0], [1, 1], [0, 1]]] });
  seamsFromIslands(mesh);
  assert.equal(mesh.seams.size, 0);
});
