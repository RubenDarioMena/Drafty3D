import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Mesh, toEdit } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const { cases, corrective_probes } = JSON.parse(await readFile(new URL('./fixtures/modifiers-more2-blender.json', import.meta.url)));

function build(entry) {
  const edit = structuredClone(entry.base);
  if (entry.input_positions) edit.verts = entry.input_positions;
  const mesh = new Mesh();
  const verts = edit.verts.map(point => mesh.addVert(point));
  for (const [a, b] of edit.edges) mesh.addEdge(verts[a], verts[b]);
  for (const face of edit.faces) mesh.addFace(face.map(index => verts[index]));
  mesh.sharpEdges = new Set((edit.sharp_edges ?? []).map(([a, b]) => mesh.edgeBetween(verts[a], verts[b])).filter(id => id !== undefined));
  return mesh;
}

function evaluate(entry, settings = entry.settings, frame = entry.frame) {
  const stack = new ModifierStack(build(entry));
  const resolvedSettings = entry.modifier === 'CORRECTIVE_SMOOTH'
    ? { ...settings, rest_positions: entry.base.verts }
    : settings;
  stack.add(entry.modifier, resolvedSettings);
  return toEdit(stack.evaluate({ frame }));
}

function maxVertexError(actual, expected) {
  const directed = (source, target) => Math.max(0, ...source.map(point =>
    Math.min(...target.map(other => Math.hypot(...point.map((value, axis) => value - other[axis]))))));
  return Math.max(directed(actual.verts, expected.verts), directed(expected.verts, actual.verts));
}

for (const entry of cases) {
  test(`${entry.name} matches Blender 5.3 evaluated mesh`, () => {
    const actual = evaluate(entry);
    const comparison = compareEdit(actual, entry.evaluated, { tol: 1e-5 });
    assert.ok(comparison.ok, JSON.stringify({ ...comparison, maxVertexError: maxVertexError(actual, entry.evaluated) }));
  });
}

for (const probe of corrective_probes) {
  test(`Corrective Smooth ORCO on ${probe.kind} under ${probe.transform}`, () => {
    for (const { factor, scale, verts } of probe.samples) {
      const actual = evaluate({ ...probe, modifier: 'CORRECTIVE_SMOOTH', frame: 1 }, { factor, iterations: 1, scale });
      assert.equal(actual.verts.length, verts.length);
      verts.forEach((point, i) => {
        const error = Math.hypot(...point.map((value, axis) => value - actual.verts[i][axis]));
        assert.ok(error < 1e-5, `factor ${factor}, scale ${scale}, vertex ${i}, error ${error}`);
      });
    }
  });
}

test('Wave at the next frame differs from the Blender frame-4 fixture', () => {
  const entry = cases.find(item => item.name === 'wave-x-frame-4-falloff');
  assert.equal(compareEdit(evaluate(entry, entry.settings, entry.frame + 1), entry.evaluated, { tol: 1e-5 }).ok, false);
});

test('Corrective Smooth LENGTH_WEIGHTED differs where Blender used SIMPLE', () => {
  const entry = cases.find(item => item.name === 'corrective-simple-only-smooth');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, smooth_type: 'LENGTH_WEIGHTED' }), entry.evaluated, { tol: 1e-5 }).ok, false);
});

test('Build with use_reverse flipped differs from Blender', () => {
  const entry = cases.find(item => item.name === 'build-reverse-frame-13');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, use_reverse: false }), entry.evaluated, { tol: 1e-5 }).ok, false);
});

test('Warp without volume preservation differs from Blender', () => {
  const entry = cases.find(item => item.name === 'warp-linear-radius-volume-preserve');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, use_volume_preserve: false }), entry.evaluated, { tol: 1e-5 }).ok, false);
});

test('Edge Split with use_edge_sharp off differs from Blender', () => {
  const entry = cases.find(item => item.name === 'edge-split-sharp-flag');
  assert.equal(compareEdit(evaluate(entry, { ...entry.settings, use_edge_sharp: false }), entry.evaluated, { tol: 1e-5 }).ok, false);
});

test('new modifier stack registrations expose Blender 5.3 defaults and empty groups', () => {
  const stack = new ModifierStack(new Mesh());
  const wave = stack.add('WAVE');
  assert.deepEqual([wave.use_x, wave.use_y, wave.use_cyclic, wave.use_normal, wave.speed, wave.height, wave.width, wave.narrowness,
    wave.time_offset, wave.lifetime, wave.damping_time, wave.falloff_radius, wave.start_position_object, wave.vertex_group],
  [true, true, true, false, 0.25, 0.5, 1.5, 1.5, 0, 0, 10, 0, null, '']);
  const corrective = stack.add('CORRECTIVE_SMOOTH');
  assert.deepEqual([corrective.smooth_type, corrective.rest_source, corrective.factor, corrective.iterations,
    corrective.scale, corrective.use_only_smooth, corrective.vertex_group], ['SIMPLE', 'ORCO', 0.5, 5, 1, false, '']);
  const build = stack.add('BUILD');
  assert.deepEqual([build.frame_start, build.frame_duration, build.use_random_order, build.seed, build.use_reverse],
    [1, 100, false, 0, false]);
  const warp = stack.add('WARP');
  assert.deepEqual([warp.object_from, warp.object_to, warp.strength, warp.falloff_type, warp.falloff_radius,
    warp.use_volume_preserve, warp.vertex_group], [null, null, 1, 'NONE', 1, true, '']);
});
