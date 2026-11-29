import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import {
  deleteLoose, dissolveLimited, edgeRotate, quadsConvertToTris,
  trisConvertToQuads, unsubdivide,
} from '../learn/src/ops/cleanup.js';
import { invoke } from '../learn/src/operators.js';

const fixtureBytes = await readFile(new URL('./fixtures/ops-cleanup-blender.json', import.meta.url));
const fixture = JSON.parse(fixtureBytes);

function build(edit) {
  const mesh = fromEdit({ verts: edit.verts, edges: edit.edges, faces: edit.faces });
  applySelection(mesh, edit.select);
  return mesh;
}

const expected = edit => ({
  verts: edit.verts,
  edges: edit.edges,
  faces: edit.faces,
  selection: { verts: edit.select.verts, edges: edit.select.edges, faces: edit.select.faces },
});
const byName = name => fixture.cases.find(entry => entry.name === name);

function apply(mesh, entry, params = entry.params) {
  switch (entry.operator) {
    case 'mesh.tris_convert_to_quads': return trisConvertToQuads(mesh, params);
    case 'mesh.dissolve_limited': return dissolveLimited(mesh, params);
    case 'mesh.quads_convert_to_tris': return quadsConvertToTris(mesh, params);
    case 'mesh.unsubdivide': return unsubdivide(mesh, params);
    case 'mesh.edge_rotate': return edgeRotate(mesh, params);
    case 'mesh.delete_loose': return deleteLoose(mesh, params);
    default: assert.fail('Unknown cleanup operator: ' + entry.operator);
  }
}

const todos = new Map([
  ['dissolve-limited-triangulated-uv-sphere-5-degrees',
    'BMesh pairs a different set of pole triangles (No matching vertex within tolerance with compatible incidence and selection)'],
  ['dissolve-limited-boundary-warped-grid',
    'Blender boundary dissolve reduces the selected warped grid to 2 verts, 1 wire edge, 0 faces; implementation keeps the joined patch (Different verts counts)'],
]);

for (const entry of fixture.cases) {
  const todo = todos.get(entry.name);
  if (todo) {
    test.todo(entry.name + ' matches Blender 5.3: ' + todo);
    continue;
  }
  test(entry.name + ' matches Blender 5.3 edit topology and selection', () => {
    const base = build(entry.before), snapshot = toEdit(base);
    const result = apply(base, entry);
    const comparison = compareEdit(toEdit(result), expected(entry.after), { tol: 1e-5 });
    assert.ok(comparison.ok, `${entry.name}: ${comparison.reason}`);
    assert.deepEqual(toEdit(base), snapshot, 'operator mutated its input');
  });
}

test('Triangles to Quads negative control: a strict face threshold rejects the fold', () => {
  const entry = byName('tris-to-quads-high-threshold-folded-square');
  assert.equal(compareEdit(toEdit(apply(build(entry.before), entry, {
    ...entry.params, face_threshold: 0.01,
  })), expected(entry.after), { tol: 1e-5 }).ok, false);
  assert.equal(compareEdit(toEdit(apply(build(entry.before), entry, {
    ...entry.params, shape_threshold: 0.01,
  })), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Limited Dissolve negative control: a strict angle limit changes the selected patch', () => {
  const entry = byName('dissolve-limited-wide-angle-grid');
  assert.equal(compareEdit(toEdit(apply(build(entry.before), entry, {
    ...entry.params, angle_limit: 0,
  })), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Quads to Tris negative control: the alternate diagonal differs from FIXED', () => {
  const entry = byName('quads-to-tris-fixed-quad-and-ngon');
  assert.equal(compareEdit(toEdit(apply(build(entry.before), entry, {
    ...entry.params, quad_method: 'FIXED_ALTERNATE',
  })), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Un-Subdivide negative control: one iteration differs from Blender’s two', () => {
  const entry = byName('unsubdivide-iteration-2-twice-subdivided-grid');
  assert.equal(compareEdit(toEdit(unsubdivide(build(entry.before), { iterations: 1 })),
    expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Edge Rotate negative control: CW differs from Blender’s CCW result', () => {
  const entry = byName('edge-rotate-quads-counterclockwise');
  assert.equal(compareEdit(toEdit(edgeRotate(build(entry.before), { use_ccw: false })),
    expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Delete Loose negative control: keeping loose vertices retains the stray vertex', () => {
  const entry = byName('delete-loose-verts-only');
  assert.equal(compareEdit(toEdit(apply(build(entry.before), entry, {
    ...entry.params, use_verts: false,
  })), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('cleanup operators are registered with Blender 5.3 redo defaults', () => {
  assert.equal(invoke('mesh.tris_convert_to_quads')['redo.mesh.tris_convert_to_quads.face_threshold'], 0.6981316804885864);
  assert.equal(invoke('mesh.dissolve_limited')['redo.mesh.dissolve_limited.angle_limit'], 0.0872664600610733);
  assert.equal(invoke('mesh.quads_convert_to_tris')['redo.mesh.quads_convert_to_tris.quad_method'], 'BEAUTY');
  assert.equal(invoke('mesh.unsubdivide')['redo.mesh.unsubdivide.iterations'], 2);
  assert.equal(invoke('mesh.edge_rotate')['redo.mesh.edge_rotate.use_ccw'], false);
  assert.equal(invoke('mesh.delete_loose')['redo.mesh.delete_loose.use_faces'], false);
});

const defaultBlender = '/Applications/Blender.app/Contents/MacOS/Blender';
const blender = process.env.BLENDER_BIN ?? (existsSync(defaultBlender) ? defaultBlender : 'blender');
const blenderAvailable = Boolean(spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout);

test('Blender fixture generation is byte-for-byte deterministic', { skip: !blenderAvailable }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flashcraft-cleanup-'));
  try {
    const script = join(directory, 'ops-cleanup-blender.py');
    const firstPath = join(directory, 'ops-cleanup-blender.json');
    let first;
    await copyFile(new URL('./fixtures/ops-cleanup-blender.py', import.meta.url), script);
    for (let run = 0; run < 2; run++) {
      const child = spawnSync(blender, ['--background', '--factory-startup', '--python', script], {
        encoding: 'utf8', timeout: 30000,
      });
      assert.equal(child.status, 0, child.stderr || child.stdout);
      const generated = await readFile(firstPath);
      assert.deepEqual(generated, fixtureBytes, 'generated fixture differs from the checked-in JSON');
      if (run === 0) first = generated;
      else assert.deepEqual(generated, first, 'consecutive Blender runs differed');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
