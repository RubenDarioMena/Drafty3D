import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { runUVOperator } from '../learn/src/uv/operators.js';

const fixtureUrl = new URL('./fixtures/uv-select-loop-blender.json', import.meta.url);
const fixturePath = fileURLToPath(fixtureUrl);
const generatorPath = fileURLToPath(new URL('./fixtures/uv-select-loop-blender.py', import.meta.url));
const fixtureBytes = readFileSync(fixtureUrl);
const fixture = JSON.parse(fixtureBytes);

function makeMesh(entry) {
  const geometry = fixture.meshes[entry.mesh];
  return fromEdit({
    ...geometry,
    edges: geometry.edges,
    uvSelection: entry.before.uvSelection,
    uvEdgeSelection: entry.before.uvEdgeSelection,
  });
}

function stateByAddress(mesh, geometry) {
  const edit = toEdit(mesh);
  const state = new Map();
  for (let face = 0; face < edit.faces.length; face++) {
    const faceId = mesh.indexMap.faces[face];
    for (let corner = 0; corner < edit.faces[face].length; corner++) {
      const address = JSON.stringify(geometry.cornerAddress[face][corner]);
      assert.ok(!state.has(address), `fixture has a unique address for face ${face}, corner ${corner}`);
      state.set(address, [
        Boolean(mesh.uvSelection.get(faceId)?.[corner]),
        Boolean(mesh.uvEdgeSelection.get(faceId)?.[corner]),
      ]);
    }
  }
  return Object.fromEntries([...state].sort(([a], [b]) => a.localeCompare(b)));
}

function expectedByAddress(entry) {
  const geometry = fixture.meshes[entry.mesh];
  const state = new Map();
  for (let face = 0; face < geometry.faces.length; face++) {
    for (let corner = 0; corner < geometry.faces[face].length; corner++) {
      state.set(JSON.stringify(geometry.cornerAddress[face][corner]), [
        Boolean(entry.after.uvSelection[face][corner]),
        Boolean(entry.after.uvEdgeSelection[face][corner]),
      ]);
    }
  }
  return Object.fromEntries([...state].sort(([a], [b]) => a.localeCompare(b)));
}

function distanceToSegmentSquared(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1,
    ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared)) : 0;
  return (point[0] - a[0] - t * dx) ** 2 + (point[1] - a[1] - t * dy) ** 2;
}

function assertLocationTargetsNearestEdge(entry) {
  const geometry = fixture.meshes[entry.mesh], { face, corner } = entry.target;
  const location = entry.params.location;
  const targetUV = geometry.uv[face], targetDistance = distanceToSegmentSquared(
    location, targetUV[corner], targetUV[(corner + 1) % targetUV.length]);
  let nearest = Infinity;
  for (const uv of geometry.uv) for (let index = 0; index < uv.length; index++) {
    nearest = Math.min(nearest, distanceToSegmentSquared(location, uv[index], uv[(index + 1) % uv.length]));
  }
  assert.ok(targetDistance <= nearest + 1e-12,
    `${entry.name}: Blender's location targets a nearest UV edge`);
}

assert.equal(fixture.cases.length, 72, 'fixture contains all loop/ring parameter combinations');
for (const entry of fixture.cases) {
  test(`Blender ${fixture.blender} ${entry.operator}: ${entry.name}`, () => {
    assertLocationTargetsNearestEdge(entry);
    const mesh = makeMesh(entry);
    runUVOperator(mesh, entry.operator, entry.params);
    assert.deepEqual(stateByAddress(mesh, fixture.meshes[entry.mesh]), expectedByAddress(entry),
      `${entry.name}: UV corner/edge selections differ at a (face position, corner vertex position) address`);
  });
}

test('all neighboring loop and ring parameter cases differ in Blender data', () => {
  const byName = new Map(fixture.cases.map(entry => [entry.name, entry]));
  const record = entry => JSON.stringify({
    params: entry.params,
    before: entry.before,
    after: entry.after,
  });
  for (const [leftName, rightName] of fixture.neighborPairs) {
    const left = byName.get(leftName), right = byName.get(rightName);
    assert.ok(left && right, `neighbor pair exists: ${leftName} / ${rightName}`);
    assert.notEqual(record(left), record(right), `Blender records differ: ${leftName} / ${rightName}`);
  }
});

test('running a loop where Blender ran a ring fails the reference state', () => {
  const control = fixture.negativeControl;
  const entry = fixture.cases.find(item => item.name === control.case);
  assert.ok(entry, `negative-control case exists: ${control.case}`);
  assert.equal(entry.operator, control.referenceOperator);
  const mesh = makeMesh(entry);
  runUVOperator(mesh, control.operator, entry.params);
  assert.notDeepEqual(stateByAddress(mesh, fixture.meshes[entry.mesh]), expectedByAddress(entry),
    'uv.select_loop must not accidentally match Blender uv.select_edge_ring');
});

test('UV loop/ring fixture regenerates byte for byte in windowed Blender', {
  skip: process.env.FLASHCRAFT_BLENDER_GUI !== '1',
}, () => {
  const outputDir = mkdtempSync(join(tmpdir(), 'flashcraft-uv-select-'));
  try {
    const outputPath = join(outputDir, 'uv-select-loop-blender.json');
    const blender = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender';
    execFileSync(blender, [
      '--factory-startup', '--window-geometry', '0', '0', '800', '600', '--python', generatorPath,
    ], {
      env: { ...process.env, FLASHCRAFT_UV_SELECT_OUTPUT: outputPath },
      stdio: 'pipe',
      timeout: 300_000,
    });
    assert.deepEqual(readFileSync(outputPath), fixtureBytes, 'regenerated fixture bytes match the checked-in fixture');
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
  }
});
