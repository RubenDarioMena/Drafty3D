import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cube, circle, cone, cylinder, grid, icoSphere, plane, torus, uvSphere } from '../learn/src/primitives.js';
import { fromEdit, toEdit, Mesh } from '../learn/src/mesh.js';
import { cubeProject, cylinderProject, resetUVs, sphereProject } from '../learn/src/uv/project.js';
import { clearSeam, markSeam } from '../learn/src/uv/seams.js';
import { exportOBJ, importOBJ } from '../learn/src/io/obj.js';
import { exportGLB } from '../learn/src/io/gltf.js';
import { io } from './helpers/glb.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/uv-blender.json', import.meta.url), 'utf8'));
const primitiveFunctions = { cube, plane, grid, cylinder, cone, uv_sphere: uvSphere,
  ico_sphere: icoSphere, circle, torus };

function geometryMap(actual, expected, tol = 1e-4) {
  if (actual.verts.length !== expected.verts.length || actual.faces.length !== expected.faces.length) return null;
  const map = Array(actual.verts.length).fill(-1), used = new Set();
  for (let i = 0; i < actual.verts.length; i++) {
    const candidates = expected.verts.map((point, j) => ({ j,
      distance: Math.hypot(...point.map((value, axis) => value - actual.verts[i][axis])) }))
      .filter(candidate => candidate.distance <= tol && !used.has(candidate.j))
      .sort((a, b) => a.distance - b.distance);
    if (!candidates.length) return null;
    map[i] = candidates[0].j;
    used.add(map[i]);
  }
  const unmatched = new Set(expected.faces.map((_, i) => i));
  const matches = [];
  for (const face of actual.faces) {
    const mapped = face.map(index => map[index]);
    let match = null;
    for (const i of unmatched) {
      const target = expected.faces[i];
      if (target.length !== mapped.length) continue;
      const offset = target.findIndex(vertex => vertex === mapped[0]);
      if (offset < 0 || mapped.some((vertex, j) => vertex !== target[(offset + j) % target.length])) continue;
      match = { index: i, offset };
      break;
    }
    if (!match) return null;
    unmatched.delete(match.index);
    matches.push(match);
  }
  return matches;
}

function uvMatches(actual, expected, tolerance = 1e-5) {
  const matches = geometryMap(actual, expected);
  if (!matches || !actual.uv || !expected.uv) return false;
  return matches.every(({ index, offset }, face) => {
    const left = actual.uv[face], right = expected.uv[index];
    return left?.length === right?.length && left.every((point, corner) =>
      point.every((value, axis) => Math.abs(value - right[(offset + corner) % right.length][axis]) <= tolerance));
  });
}

function assertFixture(actual, expected, label) {
  const matches = geometryMap(actual, expected);
  assert.ok(matches, `${label}: geometry or cyclic face order differs`);
  const mismatch = matches.flatMap(({ index, offset }, face) => {
    const left = actual.uv?.[face], right = expected.uv?.[index];
    return (left ?? []).flatMap((point, corner) => point.some((value, axis) =>
      Math.abs(value - (right?.[(offset + corner) % (right?.length || 1)]?.[axis] ?? NaN)) > 1e-5)
      ? [{ face, expectedFace: index, corner, actual: point,
        expected: right?.[(offset + corner) % (right?.length || 1)] }] : []);
  })[0];
  assert.ok(uvMatches(actual, expected), `${label}: loop UV differs ${JSON.stringify(mismatch)}`);
}

for (const entry of fixture.primitives) {
  test(`Blender default UVs: ${entry.primitive}`, () => {
    const actual = toEdit(fromEdit(primitiveFunctions[entry.primitive](entry.params)));
    assertFixture(actual, entry.mesh, entry.primitive);
  });
}

function projectionMesh(entry) {
  const data = primitiveFunctions[entry.primitive](entry.primitiveParams);
  const mesh = fromEdit(data);
  mesh.selection.faces = new Set(mesh.faces.keys());
  const original = toEdit(mesh);
  if (entry.operator === 'uv.cube_project') cubeProject(mesh, entry.params);
  else if (entry.operator === 'uv.cylinder_project') cylinderProject(mesh, entry.params);
  else if (entry.operator === 'uv.sphere_project') sphereProject(mesh, entry.params);
  else if (entry.operator === 'uv.reset') resetUVs(mesh);
  return { actual: toEdit(mesh), original };
}

for (const entry of fixture.projections) {
  test(`Blender UV projection: ${entry.name}`, () => {
    const { actual, original } = projectionMesh(entry);
    assertFixture(actual, entry.mesh, entry.name);
    // Negative control: the primitive's untouched default map must not match
    // the projection result for this fixture case.
    assert.equal(uvMatches(original, entry.mesh), false, `${entry.name}: negative control unexpectedly matched`);
  });
}

test('UV layers, active layer, and seams survive Mesh edit conversion and copies', () => {
  const expected = fixture.primitives.find(entry => entry.primitive === 'cube').mesh;
  const mesh = fromEdit({ verts: expected.verts, edges: [], faces: expected.faces,
    uv: expected.uv, seams: expected.seams });
  mesh.uvLayers.set('Detail', new Map([...mesh.uvLayers.get('UVMap')].map(([id, uvs]) =>
    [id, uvs.map(([u, v]) => [u * 2, v * 2])])));
  mesh.seams.add(mesh.edgeBetween(3, 7));
  mesh.activeUVLayer = 'Detail';
  const restored = fromEdit(toEdit(mesh));
  const copy = Object.assign(new Mesh(), structuredClone(restored));
  assert.equal(copy.activeUVLayer, 'Detail');
  assert.deepEqual([...copy.uvLayers.get('Detail')], [...mesh.uvLayers.get('Detail')]);
  assert.deepEqual([...copy.seams], [...mesh.seams]);
});

test('markSeam and clearSeam operate on selected edges', () => {
  const mesh = fromEdit(cube());
  for (const [id, [a, b]] of mesh.edges) {
    const p = mesh.verts.get(a), q = mesh.verts.get(b);
    if ((Math.abs(p[2] - q[2]) > 1 && p[0] > 0 && p[1] > 0) ||
        (p[2] > .99 && q[2] > .99 && !(Math.abs(p[0] - q[0]) < 1e-6 && p[0] < 0)) ) {
      mesh.selection.edges.add(id);
    }
  }
  markSeam(mesh);
  const canonical = pairs => pairs.map(pair => pair.slice().sort((a, b) => a - b).join(',')).sort();
  assert.deepEqual(canonical(toEdit(mesh).seams), canonical(fixture.seams.mesh.seams));
  clearSeam(mesh);
  assert.equal(mesh.seams.size, 0);
});

test('OBJ writes and reads per-corner texture coordinates', () => {
  const source = fromEdit(cylinder({ vertices: 8 }));
  const scene = { objects: [{ name: 'Cylinder', mesh: source }] };
  const text = exportOBJ(scene);
  assert.match(text, /^vt /m);
  assert.match(text, /^f \d+\/\d+/m);
  const imported = importOBJ(text).objects[0].mesh;
  assert.ok(uvMatches(toEdit(imported), toEdit(source)));
});

test('GLB exports TEXCOORD_0 with glTF V coordinates flipped', async () => {
  const source = fromEdit(cube());
  const document = await io.readBinary(exportGLB({ objects: [{ name: 'Cube', mesh: source }] }));
  const attribute = document.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('TEXCOORD_0');
  assert.ok(attribute);
  const values = attribute.getArray();
  const expected = toEdit(source).uv.flat(2);
  assert.equal(values.length, expected.length);
  for (let i = 0; i < expected.length; i += 2) {
    assert.ok(Math.abs(values[i] - expected[i]) < 1e-6);
    assert.ok(Math.abs(values[i + 1] - (1 - expected[i + 1])) < 1e-6);
  }
});
