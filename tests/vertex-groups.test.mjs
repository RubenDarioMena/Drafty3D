import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { duplicate } from '../learn/src/ops/cut.js';
import { extrudeRegion } from '../learn/src/ops/extrude.js';
import { loopCut } from '../learn/src/ops/loopcut.js';
import { merge } from '../learn/src/ops/merge.js';
import { subdivide } from '../learn/src/ops/subdivide.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { invoke } from '../learn/src/operators.js';
import { objectOperator } from '../learn/src/scene-ops.js';
import { vertexGroupOperator } from '../learn/src/vertex-groups.js';

const fixtureUrl = new URL('./fixtures/vertex-groups-blender.json', import.meta.url);
const generatorPath = new URL('./fixtures/vertex-groups-blender.py', import.meta.url).pathname;
const fixture = JSON.parse(readFileSync(fixtureUrl, 'utf8'));
const blenderPath = existsSync('/Applications/Blender.app/Contents/MacOS/Blender')
  ? '/Applications/Blender.app/Contents/MacOS/Blender'
  : spawnSync('which', ['blender'], { encoding: 'utf8' }).status === 0 ? 'blender' : null;

function weightError(actual, expected, tolerance = 2e-5) {
  const names = expected.vertexGroups ?? [];
  if (JSON.stringify(actual.vertexGroups ?? []) !== JSON.stringify(names)) return 'different vertex group names/order';
  if ((actual.activeVertexGroupIndex ?? 0) !== (expected.activeVertexGroupIndex ?? 0)) return 'different active vertex group';
  if (actual.verts.length !== expected.verts.length) return `vertex count ${actual.verts.length} != ${expected.verts.length}`;
  const actualWeights = actual.vertexGroupWeights ?? [];
  const expectedWeights = expected.vertexGroupWeights ?? [];
  const remaining = new Set(actual.verts.map((_, index) => index));
  for (let reference = 0; reference < expected.verts.length; reference++) {
    const point = expected.verts[reference];
    const candidates = [...remaining].map(index => ({ index,
      distance: Math.hypot(...point.map((value, axis) => value - actual.verts[index][axis])) }))
      .filter(candidate => candidate.distance <= tolerance)
      .sort((a, b) => a.distance - b.distance);
    if (!candidates.length) return `no vertex at reference position ${JSON.stringify(point)}`;
    const match = candidates[0].index;
    remaining.delete(match);
    for (const name of names) {
      const a = actualWeights[match]?.[name] ?? 0;
      const b = expectedWeights[reference]?.[name] ?? 0;
      if (Math.abs(a - b) > tolerance) return `${name} at ${JSON.stringify(point)}: ${a} != ${b}`;
    }
  }
  return null;
}

function assertWeights(actual, expected, label = '') {
  const error = weightError(actual, expected);
  assert.equal(error, null, label ? `${label}: ${error}` : error);
}

function build(edit) {
  return fromEdit(edit);
}

function evaluateModifier(entry, invert = entry.settings.invert_vertex_group) {
  const mesh = build(entry.base);
  const settings = structuredClone(entry.settings);
  settings.invert_vertex_group = invert;
  if (settings.targets) settings.targets = settings.targets.map(target => ({ ...target, mesh: build(target.mesh) }));
  const stack = new ModifierStack(mesh);
  stack.add(entry.modifier, settings);
  return toEdit(stack.evaluate({ frame: 3 }));
}

function evaluateTopology(entry) {
  const mesh = build(entry.base);
  if (entry.operation === 'extrude') return toEdit(extrudeRegion(mesh, { offset: [0, 0, 0.6] }));
  if (entry.operation === 'subdivide') return toEdit(subdivide(mesh, { cuts: 1, ...(entry.options ?? {}) }));
  if (entry.operation === 'loop_cut') return toEdit(loopCut(mesh, { edge: [...mesh.selection.edges][0], numberCuts: 1 }));
  if (entry.operation === 'merge') return toEdit(merge(mesh, { type: 'CENTER', selectMode: 'VERT' }));
  if (entry.operation === 'duplicate') return toEdit(duplicate(mesh));
  throw new Error('Unknown topology operation ' + entry.operation);
}

for (const entry of fixture.topology) {
  test(`vertex groups after ${entry.operation} match Blender by position`, () => {
    assertWeights(evaluateTopology(entry), entry.result, entry.name);
  });
}

for (const entry of fixture.operators) {
  test(`${entry.operator} matches Blender 5.3 weights and selection`, () => {
    const actualMesh = vertexGroupOperator(build(entry.base), entry.operator, entry.params);
    const actual = toEdit(actualMesh);
    assertWeights(actual, entry.result, entry.name);
    assert.deepEqual([...actual.selection.verts].sort((a, b) => a - b), [...entry.result.selection.verts].sort((a, b) => a - b));
  });
}

test('mesh copies and edit conversion preserve ordered groups and per-vertex weights', () => {
  const original = build(fixture.topology[0].base);
  const before = toEdit(original);
  assert.deepEqual(toEdit(original.copy()), before);
  const copy = original.copy();
  copy.setVertexGroupWeight(copy.indexMap.verts[0], 'Gradient', 0.42);
  assert.equal(original.vertexGroupWeight(original.indexMap.verts[0], 'Gradient'), before.vertexGroupWeights[0].Gradient);
  assertWeights(toEdit(build(before)), before);
});

test('Blender ids are registered and object operators update the active mesh', () => {
  const entry = fixture.operators.find(item => item.operator === 'object.vertex_group_assign');
  const scene = { objects: [{ name: 'Plane', mesh: structuredClone(entry.base) }], active: 'Plane', selected: ['Plane'] };
  const changed = objectOperator(scene, entry.operator, invoke(entry.operator));
  assert.equal(changed.objects[0].mesh.vertexGroups[0], 'Group');
  for (const id of ['object.vertex_group_add', 'object.vertex_group_remove', 'object.vertex_group_assign',
    'object.vertex_group_remove_from', 'object.vertex_group_select', 'object.vertex_group_deselect',
    'object.vertex_group_normalize', 'object.vertex_group_clean', 'object.vertex_group_invert']) {
    assert.doesNotThrow(() => invoke(id), id);
  }
});

for (const entry of fixture.modifiers) {
  test(`${entry.modifier} ${entry.settings.invert_vertex_group ? 'inverted' : 'weighted'} vertex group matches Blender`, () => {
    assertWeights(evaluateModifier(entry), entry.evaluated, entry.name);
  });
}

for (const entry of fixture.modifiers.filter(item => !item.settings.invert_vertex_group)) {
  test(`negative control: ${entry.modifier} changes when its group influence is inverted`, () => {
    const wrong = evaluateModifier(entry, true);
    assert.notEqual(weightError(wrong, entry.evaluated), null);
  });
}

test('Blender vertex group fixture is byte-for-byte reproducible', { skip: !blenderPath }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'flashcraft-vertex-groups-'));
  const output = join(directory, 'fixture.json');
  try {
    const result = spawnSync(blenderPath, ['--background', '--factory-startup', '--python', generatorPath, '--', output],
      { encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(readFileSync(output, 'utf8'), readFileSync(fixtureUrl, 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
