import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import {
  extrudeEdges, extrudeFaces, extrudeRegionShrinkFatten, extrudeVertices,
} from '../learn/src/ops/extrude.js';
import { shrinkFatten, toSphere } from '../learn/src/ops/transform.js';
import { invoke } from '../learn/src/operators.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/ops-extrude-more-blender.json', import.meta.url), 'utf8'));
const expected = edit => ({ ...edit, selection: edit.select });

function build(edit) {
  const mesh = fromEdit({ verts: edit.verts, edges: edit.edges, faces: edit.faces });
  applySelection(mesh, edit.select);
  return mesh;
}

function apply(entry, base, params = entry.params) {
  switch (entry.operator) {
    case 'mesh.extrude_edges_move':
      return extrudeEdges(base, { offset: params.TRANSFORM_OT_translate.value });
    case 'mesh.extrude_vertices_move':
      return extrudeVertices(base, { offset: params.TRANSFORM_OT_translate.value });
    case 'mesh.extrude_faces_move':
      return extrudeFaces(base, { value: params.TRANSFORM_OT_shrink_fatten.value });
    case 'mesh.extrude_region_shrink_fatten':
      return extrudeRegionShrinkFatten(base, {
        value: params.TRANSFORM_OT_shrink_fatten.value,
        useEvenOffset: params.TRANSFORM_OT_shrink_fatten.use_even_offset ?? false,
      });
    case 'transform.shrink_fatten':
      return shrinkFatten(base, { value: params.value, useEvenOffset: params.use_even_offset ?? false });
    case 'transform.tosphere':
      return toSphere(base, params);
    default:
      assert.fail('Unknown extrude/transform operator: ' + entry.operator);
  }
}

function matches(mesh, edit, label, tol = 1e-5) {
  const result = compareEdit(toEdit(mesh), expected(edit), { tol });
  assert.ok(result.ok, label + ': ' + result.reason);
  return result;
}

for (const entry of fixture.cases) {
  test(entry.name + ' matches Blender 5.3', () => {
    const base = build(entry.before);
    const snapshot = toEdit(base);
    matches(apply(entry, base), entry.after, entry.name);
    assert.deepEqual(toEdit(base), snapshot, 'operator mutated its input');
  });
}

const byName = name => fixture.cases.find(entry => entry.name === name);

test('the six Blender operator IDs expose their Adjust Last Operation fields', () => {
  const registered = [
    ['mesh.extrude_edges_move', 'TRANSFORM_OT_translate.value.x', 0],
    ['mesh.extrude_vertices_move', 'TRANSFORM_OT_translate.value.x', 0],
    ['mesh.extrude_faces_move', 'TRANSFORM_OT_shrink_fatten.value', 0],
    ['mesh.extrude_region_shrink_fatten', 'TRANSFORM_OT_shrink_fatten.value', 0],
    ['transform.shrink_fatten', 'value', 0],
    ['transform.tosphere', 'value', 0],
  ];
  for (const [operator, field, value] of registered) {
    assert.equal(invoke(operator)['redo.' + operator + '.' + field], value, operator);
  }
  assert.equal(invoke('transform.shrink_fatten')['redo.transform.shrink_fatten.use_even_offset'], false);
  assert.equal(invoke('mesh.extrude_region_shrink_fatten')['redo.mesh.extrude_region_shrink_fatten.TRANSFORM_OT_shrink_fatten.use_even_offset'], false);
  assert.equal(invoke('mesh.extrude_edges_move', { value: [0.1, 0.2, 0.3] })[
    'redo.mesh.extrude_edges_move.TRANSFORM_OT_translate.value.y'], 0.2);
  assert.equal(invoke('mesh.extrude_vertices_move', { value: [0.1, 0.2, 0.3] })[
    'redo.mesh.extrude_vertices_move.TRANSFORM_OT_translate.value.z'], 0.3);
  assert.equal(invoke('mesh.extrude_faces_move', { value: 0.4 })[
    'redo.mesh.extrude_faces_move.TRANSFORM_OT_shrink_fatten.value'], 0.4);
  assert.equal(invoke('mesh.extrude_region_shrink_fatten', { value: 0.5 })[
    'redo.mesh.extrude_region_shrink_fatten.TRANSFORM_OT_shrink_fatten.value'], 0.5);
  assert.equal(invoke('transform.shrink_fatten', { value: 0.6 })['redo.transform.shrink_fatten.value'], 0.6);
  assert.equal(invoke('transform.tosphere', { value: 0.7 })['redo.transform.tosphere.value'], 0.7);
});

test('negative control: edge extrusion cannot be replaced by vertex extrusion', () => {
  const entry = byName('extrude-edges-cube-edge');
  const base = build(entry.before);
  const wrong = extrudeVertices(base, { offset: entry.params.TRANSFORM_OT_translate.value });
  assert.equal(compareEdit(toEdit(wrong), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('negative control: vertex extrusion cannot be replaced by edge extrusion', () => {
  const entry = byName('extrude-vertices-cube-pair');
  const base = build(entry.before);
  const wrong = extrudeEdges(base, { offset: entry.params.TRANSFORM_OT_translate.value });
  assert.equal(compareEdit(toEdit(wrong), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('negative control: individual faces cannot be replaced by a connected region extrusion', () => {
  const entry = byName('extrude-faces-individual-cube-corner');
  const base = build(entry.before);
  const wrong = extrudeRegionShrinkFatten(base, {
    value: entry.params.TRANSFORM_OT_shrink_fatten.value,
  });
  assert.equal(compareEdit(toEdit(wrong), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('negative control: turning off even offset changes a warped region extrusion', () => {
  const entry = byName('extrude-region-warped-grid-even');
  const wrong = extrudeRegionShrinkFatten(build(entry.before), {
    value: entry.params.TRANSFORM_OT_shrink_fatten.value, useEvenOffset: false,
  });
  assert.equal(compareEdit(toEdit(wrong), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('negative control: turning on even offset changes the plain shrink/fatten result', () => {
  const entry = byName('shrink-fatten-warped-grid-normal');
  const wrong = shrinkFatten(build(entry.before), { value: entry.params.value, useEvenOffset: true });
  assert.equal(compareEdit(toEdit(wrong), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('negative control: zero To Sphere value leaves the partial selection unchanged', () => {
  const entry = byName('to-sphere-warped-grid-full');
  const wrong = toSphere(build(entry.before), { value: 0 });
  assert.equal(compareEdit(toEdit(wrong), expected(entry.after), { tol: 1e-5 }).ok, false);
});
