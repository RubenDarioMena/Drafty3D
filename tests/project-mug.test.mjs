import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { invoke, adjust } from '../learn/src/operators.js';
import { createScene, objectOperator, compareScene } from '../learn/src/scene-ops.js';
import { normalOffset } from '../learn/src/ops/geometry.js';
import { insetRegion } from '../learn/src/ops/inset.js';
import { extrudeRegion } from '../learn/src/ops/extrude.js';
import { loopCut } from '../learn/src/ops/loopcut.js';
import { bridgeEdgeLoops } from '../learn/src/ops/bridge.js';
import { bevelEdges } from '../learn/src/ops/bevel.js';
import { selectAll } from '../learn/src/ops/merge.js';
import { lessonGesture } from './operators.test.mjs';

// The recorder stores world-space face centers and edge midpoints in value.
// Resolve them on the live mesh. The recorded ring uses Blender's edge indices,
// so use its clicked midpoint as the seed and walk the live quad ring instead.
function touched(mesh, kind, point) {
  const edit = toEdit(mesh);
  const ids = [...mesh[kind].keys()];
  const hits = edit[kind].flatMap((cycle, i) => {
    const distance = point.map((x, axis) =>
      x - cycle.reduce((sum, v) => sum + edit.verts[v][axis], 0) / cycle.length);
    return Math.hypot(...distance) <= 1e-4 ? [ids[i]] : [];
  });
  assert.equal(hits.length, 1, 'Expected one ' + kind + ' hit at ' + point);
  return hits[0];
}

function select(mesh, faces, edges = []) {
  const selection = { faces: new Set(faces), edges: new Set(edges), verts: new Set() };
  for (const face of selection.faces) {
    const cycle = mesh.faces.get(face);
    cycle.forEach((v, i) => selection.edges.add(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length])));
  }
  for (const edge of selection.edges) {
    for (const v of mesh.edges.get(edge)) selection.verts.add(v);
  }
  mesh.selection = selection;
}

function evaluate(base, operator, fields, edge) {
  const field = name => fields['redo.' + operator + '.' + name];
  switch (operator) {
    case 'mesh.inset':
      return insetRegion(base, { thickness: field('thickness'), depth: field('depth'),
        useIndividual: field('use_individual') });
    case 'mesh.extrude_region_move': {
      assert.equal(field('TRANSFORM_OT_translate.orient_type'), 'NORMAL');
      const offset = normalOffset(base, base.selection.faces, field('TRANSFORM_OT_translate.value.z'));
      return extrudeRegion(base, { offset });
    }
    case 'mesh.loopcut_slide':
      return loopCut(base, { edge, numberCuts: field('MESH_OT_loopcut.number_cuts'),
        smoothness: field('MESH_OT_loopcut.smoothness'), falloff: field('MESH_OT_loopcut.falloff'),
        edgeSlide: field('TRANSFORM_OT_edge_slide.value') });
    case 'mesh.bridge_edge_loops':
      return bridgeEdgeLoops(base, { twist: field('twist_offset'), numberCuts: field('number_cuts'),
        useMerge: field('use_merge'), type: field('type') });
    case 'mesh.bevel':
      return bevelEdges(base, { offset: field('offset'), segments: field('segments'), profile: field('profile'),
        affect: field('affect'), offsetType: field('offset_type'), clampOverlap: field('clamp_overlap') });
    default: throw new Error('Unknown edit operator ' + operator);
  }
}

for (const lesson of ['project-mug', 'project-jug']) {
  test(lesson + ' models the vessel from initial through all 26 steps', async () => {
    const url = new URL('../learn/public/examples/modeling/' + lesson + '/timeline.json', import.meta.url);
    const { initial, steps } = JSON.parse(await readFile(url, 'utf8'));
    let scene = createScene(initial.scene), mode = initial.mode, selectMode = initial.selectMode;
    let mesh, base, fields, edge, reference = initial.edit, tool = initial.tool;
    assert.equal(steps.length, 26);
    for (const [i, step] of steps.entries()) {
      const operator = step.operator ?? tool;
      switch (step.action) {
        case 'set_mode': {
          mode = step.value;
          const { mesh: primitive, ...object } = scene.objects.find(o => o.name === scene.active);
          mesh = selectAll(fromEdit({ ...primitive, object: object.name }, object));
          break;
        }
        case 'select_mode':
          selectMode = [step.value];
          if (step.value === 'FACE') select(mesh, mesh.selection.faces);
          break;
        case 'tap':
          if (selectMode.includes('FACE')) {
            const faces = step.toggle ? new Set(mesh.selection.faces) : new Set();
            const hit = touched(mesh, 'faces', step.value);
            if (faces.has(hit)) faces.delete(hit);
            else faces.add(hit);
            select(mesh, faces);
          } else {
            select(mesh, [], [touched(mesh, 'edges', step.value)]);
          }
          break;
        case 'menu':
          fields = invoke(operator, { ...lessonGesture(lesson, i + 1), previous: fields });
          base = mode === 'OBJECT' ? scene : mesh;
          if (operator === 'mesh.loopcut_slide') tool = operator;
          else if (operator === 'mesh.select_edge_loop_multi') {
            const [seed] = mesh.selection.edges;
            select(mesh, [], mesh.edgeLoop(seed));
          } else if (mode === 'OBJECT') scene = objectOperator(base, operator, fields);
          else mesh = evaluate(base, operator, fields);
          break;
        case 'loop_cut':
          edge = touched(mesh, 'edges', step.value);
          assert.equal(mesh.edgeRing(edge).size, step.ring.length);
          fields = invoke(operator, { confirmed: true });
          mesh = evaluate(base, operator, fields, edge);
          tool = null;
          break;
        case 'redo_value':
          fields = adjust(fields, step.id, step.value);
          if (mode === 'OBJECT') scene = objectOperator(base, operator, fields);
          else mesh = evaluate(base, operator, fields, edge);
          break;
        default: assert.fail(step.action);
      }

      const label = lesson + ' step ' + (i + 1) + ' ' + step.id;
      const objects = compareScene(scene, step.after.scene);
      assert.ok(objects.ok, label + ' ' + objects.reason);
      assert.equal(mode, step.after.mode, label);
      assert.deepEqual(selectMode, step.after.selectMode, label);
      assert.equal(tool, step.after.tool, label);
      reference = step.edit ?? reference;
      if (reference) {
        const result = compareEdit(toEdit(mesh), { ...reference, selection: step.after.selection });
        assert.ok(result.ok, label + ' ' + result.reason);
      }
    }
  });
}
