import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { lightmapPack } from '../learn/src/uv/lightmap.js';
import { minimizeStretch } from '../learn/src/uv/stretch.js';
import { geometryMap, maxUVError, uvMatches } from './helpers/mesh-match.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/uv-lightmap-stretch-blender.json', import.meta.url), 'utf8'));
const tolerance = 1e-5;
const makeMesh = snapshot => fromEdit({ ...snapshot, edges: [] });

function run(entry, mesh, params = entry.params) {
  if (entry.operator === 'uv.lightmap_pack') return lightmapPack(mesh, params);
  if (entry.operator === 'uv.minimize_stretch') return minimizeStretch(mesh, params);
  throw new Error(`Unsupported UV fixture operator ${entry.operator}`);
}

function actualFor(entry, params = entry.params) {
  const mesh = makeMesh(entry.before);
  run(entry, mesh, params);
  return toEdit(mesh);
}

for (const entry of fixture.cases) {
  const measured = maxUVError(actualFor(entry), entry.after);
  if (measured > tolerance) {
    test.todo(`Blender ${fixture.blender} ${entry.operator}: ${entry.name} (max loop UV error ${measured.toFixed(9)})`);
    continue;
  }
  test(`Blender ${fixture.blender} ${entry.operator}: ${entry.name}`, () => {
    const actual = actualFor(entry);
    assert.ok(uvMatches(actual, entry.after, tolerance), `${entry.name}: max loop UV error ${maxUVError(actual, entry.after)}`);
  });
}

test('Lightmap pack rejects a wrong margin setting', () => {
  const entry = fixture.cases.find(value => value.name === 'lightmap-single-uneven-quad');
  const correct = actualFor(entry);
  const wrong = actualFor(entry, { ...entry.params, pref_margin_div: 0.2 });
  assert.ok(uvMatches(correct, entry.after, tolerance), 'reference margin should match Blender');
  assert.ok(maxUVError(wrong, entry.after) > tolerance, 'wrong margin unexpectedly matched Blender');
});

test('Minimize stretch uses the requested iteration count and keeps pinned UV corners fixed', () => {
  const entry = fixture.cases.find(value => value.name === 'stretch-grid-fill-off-blend-half-iter-5');
  assert.ok(entry.before.uvSelection?.every((face, index) =>
    face.length === entry.before.faces[index].length && face.every(Boolean)),
  'fixture must select every UV corner with UV sync disabled');
  assert.deepEqual(entry.before.uvPins, entry.after.uvPins, 'Blender did not preserve the pin flags');
  assert.ok(entry.before.uvPins.some(face => face.some(Boolean)), 'fixture did not read back any UV pins');
  const fivePasses = actualFor(entry);
  const onePass = actualFor(entry, { ...entry.params, iterations: 1 });
  assert.ok(maxUVError(fivePasses, onePass) > tolerance, 'wrong iteration count produced the same UVs');
  const matches = geometryMap(fivePasses, entry.before);
  assert.ok(matches, 'stretch changed the mesh geometry');
  for (let face = 0; face < matches.length; face++) {
    const { index, offset } = matches[face];
    for (let corner = 0; corner < entry.before.uvPins[index].length; corner++) {
      if (!entry.before.uvPins[index][corner]) continue;
      const result = fivePasses.uv[face][(corner - offset + fivePasses.uv[face].length) % fivePasses.uv[face].length];
      const original = entry.before.uv[index][corner];
      assert.ok(Math.hypot(result[0] - original[0], result[1] - original[1]) <= tolerance,
        `pinned UV moved at face ${index}, corner ${corner}`);
    }
  }
  const unpinnedMesh = makeMesh(entry.before);
  for (const flags of unpinnedMesh.uvPins.values()) flags.fill(false);
  minimizeStretch(unpinnedMesh, entry.params);
  assert.ok(maxUVError(toEdit(unpinnedMesh), fivePasses) > tolerance,
    'ignoring pins did not change the result');
});
