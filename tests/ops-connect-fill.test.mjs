import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { applySelection, fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { fillHoles, beautifyFill } from '../learn/src/ops/fill.js';
import { subdivide } from '../learn/src/ops/subdivide.js';
import { vertConnect, vertConnectPath, edgeCollapse, dissolveDegenerate, faceMakePlanar } from '../learn/src/ops/connect.js';
import { offsetEdgeLoopsSlide } from '../learn/src/ops/slide.js';
import { invoke } from '../learn/src/operators.js';

const fixtureBytes = await readFile(new URL('./fixtures/ops-connect-fill-blender.json', import.meta.url));
const fixture = JSON.parse(fixtureBytes);

function build(edit, selectionOrder) {
  const mesh = fromEdit({ verts: edit.verts, edges: edit.edges, faces: edit.faces });
  applySelection(mesh, edit.select);
  if (selectionOrder) mesh.selection.verts = new Set(selectionOrder.map(index => mesh.indexMap.verts[index]));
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
    case 'mesh.subdivide': return subdivide(mesh, params);
    case 'mesh.vert_connect_path': return vertConnectPath(mesh);
    case 'mesh.vert_connect': return vertConnect(mesh);
    case 'mesh.edge_collapse': return edgeCollapse(mesh);
    case 'mesh.fill_holes': return fillHoles(mesh, params);
    case 'mesh.beautify_fill': return beautifyFill(mesh, params);
    case 'mesh.dissolve_degenerate': return dissolveDegenerate(mesh, params);
    case 'mesh.face_make_planar': return faceMakePlanar(mesh, params);
    case 'mesh.offset_edge_loops_slide': return offsetEdgeLoopsSlide(mesh, {
      use_cap_endpoint: params.use_cap_endpoint, factor: params.factor,
    });
    default: assert.fail('Unknown connect/fill operator: ' + entry.operator);
  }
}

for (const entry of fixture.cases) {
  test(entry.name + ' matches Blender 5.3 edit topology, positions and selection', () => {
    const base = build(entry.before, entry.selectionOrder), snapshot = toEdit(base);
    const result = apply(base, entry);
    const comparison = compareEdit(toEdit(result), expected(entry.after), { tol: 1e-5 });
    assert.ok(comparison.ok, `${entry.name}: ${comparison.reason}`);
    assert.deepEqual(toEdit(base), snapshot, 'operator mutated its input');
  });
}

test('Subdivide negative control: another quadcorner mode changes the result', () => {
  const cases = fixture.cases.filter(entry => entry.name.startsWith('subdivide-partial-grid-'));
  const modes = ['INNERVERT', 'PATH', 'STRAIGHT_CUT', 'FAN'];
  for (let i = 0; i < cases.length; i++) for (let j = i + 1; j < cases.length; j++) {
    assert.equal(compareEdit(expected(cases[i].after), expected(cases[j].after), { tol: 1e-5 }).ok, false,
      `Blender quadcorner modes ${cases[i].params.quadcorner} and ${cases[j].params.quadcorner} must differ`);
  }
  for (const entry of cases) {
    const alternate = modes[(modes.indexOf(entry.params.quadcorner) + 1) % modes.length];
    const result = toEdit(subdivide(build(entry.before), { ...entry.params, quadcorner: alternate }));
    assert.equal(compareEdit(result, expected(entry.after), { tol: 1e-5 }).ok, false,
      `${alternate} must fail the ${entry.params.quadcorner} case`);
  }
});

test('Vert Connect Path negative control: another selection order draws another path', () => {
  const entry = byName('vert-connect-path-three-face-order');
  const other = byName('vert-connect-path-other-order');
  assert.equal(compareEdit(expected(entry.after), expected(other.after), { tol: 1e-5 }).ok, false);
  const result = toEdit(vertConnectPath(build(entry.before, other.selectionOrder)));
  assert.equal(compareEdit(result, expected(entry.after), { tol: 1e-5 }).ok, false);
  assert.equal(compareEdit(result, expected(other.after), { tol: 1e-5 }).ok, true);
});

test('Vert Connect negative control: a different selected pair makes a different diagonal', () => {
  const entry = byName('vert-connect-pair-on-quad'), base = build(entry.before);
  base.selection = { verts: new Set([base.indexMap.verts[1], base.indexMap.verts[2]]), edges: new Set(), faces: new Set() };
  assert.equal(compareEdit(toEdit(vertConnect(base)), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Edge Collapse negative control: clearing the edge selection leaves the source topology', () => {
  const entry = byName('edge-collapse-selected-grid-edge'), base = build(entry.before);
  base.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  assert.equal(compareEdit(toEdit(edgeCollapse(base)), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Fill Holes negative control: sides 4 leaves the six-sided hole open', () => {
  const entry = byName('fill-holes-unlimited-four-and-six');
  assert.equal(compareEdit(toEdit(fillHoles(build(entry.before), { sides: 4 })),
    expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Beautify Fill negative control: zero angle limit rejects a flip', () => {
  const entry = byName('beautify-fill-default-fan-ngon');
  assert.equal(compareEdit(toEdit(beautifyFill(build(entry.before), { angle_limit: 0 })),
    expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Dissolve Degenerate negative control: zero threshold keeps the short edge', () => {
  const entry = byName('dissolve-degenerate-default-threshold');
  assert.equal(compareEdit(toEdit(dissolveDegenerate(build(entry.before), { threshold: 0 })),
    expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Face Make Planar negative control: factor zero preserves the warp', () => {
  const entry = byName('face-make-planar-warped-grid');
  assert.equal(compareEdit(toEdit(faceMakePlanar(build(entry.before), { ...entry.params, factor: 0 })),
    expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('Offset Edge Loops Slide negative control: zero slide factor changes the geometry', () => {
  const entry = byName('offset-edge-loops-slide-cap-false');
  assert.equal(compareEdit(toEdit(offsetEdgeLoopsSlide(build(entry.before), {
    use_cap_endpoint: false, factor: 0,
  })), expected(entry.after), { tol: 1e-5 }).ok, false);
});

test('new edit operators are registered with Blender 5.3 redo defaults', () => {
  const redo = operator => invoke(operator);
  assert.equal(redo('mesh.subdivide')['redo.mesh.subdivide.number_cuts'], 1);
  assert.equal(redo('mesh.subdivide')['redo.mesh.subdivide.smoothness'], 0);
  assert.equal(redo('mesh.subdivide')['redo.mesh.subdivide.ngon'], true);
  assert.equal(redo('mesh.subdivide')['redo.mesh.subdivide.quadcorner'], 'STRAIGHT_CUT');
  assert.equal(redo('mesh.fill_holes')['redo.mesh.fill_holes.sides'], 4);
  assert.equal(redo('mesh.beautify_fill')['redo.mesh.beautify_fill.angle_limit'], 3.1415927410125732);
  assert.equal(redo('mesh.dissolve_degenerate')['redo.mesh.dissolve_degenerate.threshold'], 9.999999747378752e-5);
  assert.equal(redo('mesh.face_make_planar')['redo.mesh.face_make_planar.repeat'], 1);
  assert.equal(redo('mesh.offset_edge_loops_slide')['redo.mesh.offset_edge_loops_slide.MESH_OT_offset_edge_loops.use_cap_endpoint'], false);
  for (const operator of ['mesh.vert_connect_path', 'mesh.vert_connect', 'mesh.edge_collapse']) assert.equal(redo(operator), null);
});

const defaultBlender = '/Applications/Blender.app/Contents/MacOS/Blender';
const blender = process.env.BLENDER_BIN ?? (existsSync(defaultBlender) ? defaultBlender : 'blender');
const blenderAvailable = Boolean(spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout);

function byteDiff(left, right) {
  let index = 0;
  while (index < Math.min(left.length, right.length) && left[index] === right[index]) index++;
  return `first byte difference at ${index}; checked-in length ${left.length}, generated length ${right.length}`;
}

test('Blender fixture generation is byte-for-byte deterministic', { skip: !blenderAvailable }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flashcraft-connect-fill-'));
  try {
    const script = join(directory, 'ops-connect-fill-blender.py');
    const firstPath = join(directory, 'ops-connect-fill-blender.json');
    let first;
    await copyFile(new URL('./fixtures/ops-connect-fill-blender.py', import.meta.url), script);
    for (let run = 0; run < 2; run++) {
      const child = spawnSync(blender, ['--background', '--factory-startup', '--python', script], {
        encoding: 'utf8', timeout: 30000,
      });
      assert.equal(child.status, 0, child.stderr || child.stdout);
      const generated = await readFile(firstPath);
      assert.equal(generated.equals(fixtureBytes), true,
        'generated fixture differs from checked-in JSON (' + byteDiff(fixtureBytes, generated) + ')');
      if (run === 0) first = generated;
      else assert.equal(generated.equals(first), true, 'consecutive Blender runs differed');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
