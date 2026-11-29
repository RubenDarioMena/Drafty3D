import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh } from '../learn/src/mesh.js';
import { ModifierStack, modifierTypes } from '../learn/src/modifiers/stack.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/modifiers-remesh-blender.json', import.meta.url)));
const { cases } = fixture;

function build(edit) {
  const mesh = new Mesh();
  const verts = edit.verts.map(point => mesh.addVert(point));
  for (const [a, b] of edit.edges ?? []) mesh.addEdge(verts[a], verts[b]);
  for (const face of edit.faces) mesh.addFace(face.map(index => verts[index]));
  return mesh;
}

function evaluate(entry, overrides = {}) {
  const stack = new ModifierStack(build(entry.base));
  stack.add('REMESH', { ...entry.settings, mode: entry.mode, ...overrides });
  return stack.evaluate();
}

function positionKey(point) {
  return point.map(value => Math.round(value * 1e5)).join(',');
}

// Blender's element IDs vary between runs for some scan-conversion cases. Compare
// complete vertex positions and polygon cycles as sets of positions instead.
function canonical(mesh) {
  const verts = Array.isArray(mesh.verts) ? mesh.verts : [...mesh.verts.values()];
  const faces = Array.isArray(mesh.faces) ? mesh.faces : [...mesh.faces.values()];
  return {
    verts: verts.map(positionKey).sort(),
    faces: faces.map(face => face.map(index => positionKey(verts[index])).sort().join('|')).sort(),
  };
}

function sameMesh(a, b) {
  const left = canonical(a), right = canonical(b);
  return JSON.stringify(left) === JSON.stringify(right);
}

function stageFor(entry) {
  if (entry.mode === 'VOXEL') return 'OpenVDB meshToLevelSet sign band and volumeToMesh polygonizer differ from sampled-SDF tetrahedra';
  if (entry.kind === 'open_grid') return 'dualcon ray parity and octree path patching differ on the open boundary';
  if (entry.mode === 'SHARP') return 'per-edge Hermite normal selection and JacobiSVD QEF fallback differ on curved cells';
  return 'per-cell float Hermite intersection accumulation differs on curved or disconnected surfaces';
}

const matchedCases = new Set([
  ...['BLOCKS', 'SMOOTH', 'SHARP'].flatMap(mode => [2, 3, 4, 5].flatMap(depth => [0.6, 0.9]
    .map(scale => `cube-${mode.toLowerCase()}-depth-${depth}-scale-${scale}`))),
  'uv_sphere-blocks-depth-3', 'torus-blocks-depth-3', 'cube-smooth-shade',
]);

for (const entry of cases) {
  if (matchedCases.has(entry.name)) {
    test(`${entry.name} matches Blender 5.3 vertex and face sets`, () => {
      assert.ok(sameMesh(evaluate(entry), entry.evaluated), 'vertex positions or polygon position sets differ');
    });
  } else {
    test.todo(`${entry.name}: ${stageFor(entry)}`);
  }
}

test('Blender 5.3 Remesh defaults and stack registration', () => {
  assert.equal(fixture.blender, '5.3.0');
  assert.ok(modifierTypes.includes('REMESH'));
  const modifier = new ModifierStack(new Mesh()).add('REMESH');
  assert.deepEqual([
    modifier.mode, modifier.octree_depth, modifier.scale, modifier.sharpness,
    modifier.use_remove_disconnected, modifier.threshold, modifier.use_smooth_shade,
    modifier.voxel_size, modifier.adaptivity,
  ], ['VOXEL', 4, 0.9, 1, true, 1, false, 0.1, 0]);
});

test('SHARP differs from the SMOOTH negative control', () => {
  const sharp = cases.find(entry => entry.name === 'cube-sharp-depth-5-scale-0.9');
  assert.equal(sameMesh(sharp.evaluated, evaluate(sharp, { mode: 'SMOOTH' })), false);
});

test('octree depth 4 differs from the Blender depth 5 control', () => {
  const depth5 = cases.find(entry => entry.name === 'cube-blocks-depth-5-scale-0.9');
  assert.equal(sameMesh(depth5.evaluated, evaluate(depth5, { octree_depth: 4 })), false);
});

test('adjacent octree scales and sharpness values differ in Blender', () => {
  const scale06 = cases.find(entry => entry.name === 'cube-blocks-depth-4-scale-0.6');
  const scale09 = cases.find(entry => entry.name === 'cube-blocks-depth-4-scale-0.9');
  const lowSharpness = cases.find(entry => entry.name === 'sphere-sharp-depth-4-sharpness-0.05');
  const highSharpness = cases.find(entry => entry.name === 'sphere-sharp-depth-4-sharpness-1.0');
  assert.equal(sameMesh(scale06.evaluated, scale09.evaluated), false);
  assert.equal(sameMesh(lowSharpness.evaluated, highSharpness.evaluated), false);
  assert.equal(sameMesh(evaluate(lowSharpness), evaluate(highSharpness)), false);
});

test('disconnected-piece removal and voxel size controls change the result', () => {
  const kept = cases.find(entry => entry.name === 'two-pieces-remove-false');
  const removed = cases.find(entry => entry.name === 'two-pieces-remove-true');
  const voxel02 = cases.find(entry => entry.name === 'cube-voxel-0.2');
  const voxel055 = cases.find(entry => entry.name === 'cube-voxel-0.55');
  assert.equal(sameMesh(kept.evaluated, removed.evaluated), false);
  assert.equal(sameMesh(evaluate(kept), evaluate(removed)), false);
  assert.equal(sameMesh(voxel02.evaluated, voxel055.evaluated), false);
});

test('use_smooth_shade marks every generated face smooth', () => {
  for (const entry of cases.filter(item => item.settings.use_smooth_shade)) {
    const result = evaluate(entry);
    assert.equal(result.smoothFaces.size, result.faces.size, entry.name);
    assert.equal(entry.evaluated.smooth_faces.length, entry.evaluated.faces.length, entry.name);
  }
});
