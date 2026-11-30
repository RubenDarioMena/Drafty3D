import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { evaluateBevel } from '../learn/src/modifiers/bevel.js';
import { faceNormal } from '../learn/src/ops/geometry.js';

const fixtureUrl = new URL('./fixtures/bevel-overlap-fan-blender.json', import.meta.url);
const fixturePath = fileURLToPath(fixtureUrl);
const fixtureBytes = readFileSync(fixturePath);
const fixture = JSON.parse(fixtureBytes);
const blender = '/Applications/Blender.app/Contents/MacOS/Blender';
const blenderAvailable = Boolean(spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout);
const float32Epsilon = 2 ** -23;
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const distance = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));
const base = fromEdit({ ...fixture.base, edges: [] });
const normals = new Map([...base.faces.keys()].map(face => [face, faceNormal(base, face)]));
const selected = [...base.edgeFaces].filter(([, faces]) => {
  const [a, b] = faces;
  return faces.size === 2 && dot(normals.get(a), normals.get(b)) < Math.cos(Math.PI / 6);
}).map(([edge]) => edge);
const apexEdges = [...base.vertexEdges.get(0)].filter(edge => selected.includes(edge));
assert.ok(apexEdges.length > 2, 'the short-edge apex has a multi-edge bevel fan');
const shortEdge = Math.min(...apexEdges.map(edge => {
  const [a, b] = base.edges.get(edge);
  return distance(base.verts.get(a), base.verts.get(b));
}));
assert.ok(Math.abs(shortEdge / 2 - fixture.overlap_threshold) < float32Epsilon);

for (const entry of fixture.cases) {
  test(`Blender bevel fan width ${entry.width}, clamp ${entry.clamp_overlap}, ${entry.segments} segment(s)`, () => {
    const actual = toEdit(evaluateBevel(fromEdit({ ...fixture.base, edges: [] }), {
      amount: entry.width,
      segments: entry.segments,
      angle: 30,
      clamp_overlap: entry.clamp_overlap,
    }));
    const reference = toEdit(fromEdit({ ...entry.output, edges: [] }));
    if (entry.segments === 1) {
      assert.equal(actual.verts.length, entry.counts.verts);
      assert.equal(actual.faces.length, entry.counts.faces);
      const maxCoordinate = Math.max(...reference.verts.flat().map(Math.abs));
      const tolerance = 2 * Math.sqrt(3) * float32Epsilon * maxCoordinate;
      const comparison = compareEdit(actual, reference, { tol: tolerance });
      assert.ok(comparison.ok, comparison.reason);
    } else {
      assert.equal(reference.verts.length - actual.verts.length, 4);
      assert.equal(reference.faces.length - actual.faces.length, 8);
    }
  });
}

test.todo('Blender ADJ bevel valence-four corner patch: Forma emits 4 fewer verts and 8 fewer faces at segments=3');

test('Blender clamp_overlap caps the above-threshold width at the short-edge fan', () => {
  const evaluate = entry => toEdit(evaluateBevel(fromEdit({ ...fixture.base, edges: [] }), {
    amount: entry.width, segments: 1, angle: 30, clamp_overlap: true,
  }));
  const atThreshold = fixture.cases.find(entry => entry.width === fixture.overlap_threshold && entry.clamp_overlap && entry.segments === 1);
  const aboveThreshold = fixture.cases.find(entry => entry.width > fixture.overlap_threshold && entry.clamp_overlap && entry.segments === 1);
  const tolerance = 2 * Math.sqrt(3) * float32Epsilon * Math.max(...fixture.base.verts.flat().map(Math.abs));
  const actual = compareEdit(evaluate(aboveThreshold), evaluate(atThreshold), { tol: tolerance });
  assert.ok(actual.ok, actual.reason);
  const expected = compareEdit(toEdit(fromEdit({ ...aboveThreshold.output, edges: [] })),
    toEdit(fromEdit({ ...atThreshold.output, edges: [] })), { tol: tolerance });
  assert.ok(expected.ok, expected.reason);
});

test('Blender bevel overlap fixture regenerates byte for byte', { skip: !blenderAvailable }, () => {
  const temporary = mkdtempSync(join(tmpdir(), 'flashcraft-bevel-overlap-'));
  try {
    const generated = join(temporary, 'fixture.json');
    const script = fileURLToPath(new URL('./fixtures/bevel-overlap-fan-blender.py', import.meta.url));
    const result = spawnSync(blender, ['--background', '--factory-startup', '--python', script, '--', generated], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(readFileSync(generated), fixtureBytes);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
