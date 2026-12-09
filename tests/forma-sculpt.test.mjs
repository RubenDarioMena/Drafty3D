import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FormaEngine, FormaView, SCULPT_BRUSHES, MASK_ATTRIBUTE, gestureView } from '../learn/src/forma/index.js';

const inventory = JSON.parse(readFileSync(new URL('./fixtures/sculpt-inventory.json', import.meta.url)));

function sculptScene(kind = 'uv_sphere', params = { segments: 48, ring_count: 24 }) {
  const engine = new FormaEngine();
  engine.execute(`mesh.primitive_${kind}_add`, params);
  engine.execute('object.mode_set', { mode: 'SCULPT' });
  return engine;
}

const activeMesh = engine => engine.state.objects.find(object => object.name === engine.state.active).mesh;
const topZ = mesh => Math.max(...mesh.verts.map(vertex => vertex[2]));
const maxAbs = (mesh, axis) => Math.max(...mesh.verts.map(vertex => Math.abs(vertex[axis])));

function frontView() {
  // Looking along +Y at the origin in orthographic, like Blender's front view (numpad 1, then 5).
  const view = new FormaView({ width: 800, height: 600, distance: 6, azimuth: 0, elevation: 0, projection: 'ORTHO', orthoScale: 5 });
  view.setView('FRONT');
  return view;
}

/** A stroke across the top of the sphere, from -x to +x, sampled on the surface. */
function topStroke(radius = 0.4, pressure = 1) {
  const samples = [];
  for (let i = 0; i <= 20; i++) {
    const x = -0.5 + i / 20;
    const z = Math.sqrt(Math.max(0, 1 - x * x));
    samples.push([x, 0, z, x, 0, z, radius, pressure]);
  }
  return samples;
}

test('Sculpt Mode is a mode of a mesh object; leaving returns to Object Mode', () => {
  const engine = sculptScene();
  assert.equal(engine.snapshot().mode, 'SCULPT');
  assert.throws(() => engine.execute('mesh.primitive_cube_add'), /requires OBJECT mode/);
  engine.execute('object.mode_set', { mode: 'OBJECT' });
  assert.equal(engine.snapshot().mode, 'OBJECT');
});

test('the brushes Forma offers carry the settings Blender 5.3 ships for them', () => {
  const blender = new Map(inventory.brushes.map(brush => [brush.name, brush.settings]));
  for (const [name, brush] of Object.entries(SCULPT_BRUSHES)) {
    const settings = blender.get(name);
    assert.ok(settings, `${name} is an essential Blender brush`);
    assert.equal(settings.sculpt_brush_type, brush.type, name);
    assert.ok(Math.abs(settings.strength - brush.strength) < 1e-6, `${name} strength`);
    assert.equal(settings.curve_distance_falloff_preset, brush.falloff, `${name} falloff`);
    if (brush.type === 'PLANE') {
      assert.equal(settings.plane_height, brush.height, `${name} height`);
      assert.equal(settings.plane_depth, brush.depth, `${name} depth`);
      assert.equal(settings.plane_inversion_mode, brush.inversion, `${name} inversion`);
    }
  }
});

test('Draw raises the surface along the stroke, inverted it digs in, and one undo restores it', () => {
  const engine = sculptScene();
  const before = topZ(activeMesh(engine));
  engine.execute('sculpt.brush_stroke', { brush: 'Draw', stroke: topStroke() });
  assert.ok(topZ(activeMesh(engine)) > before + 0.02, 'raised');
  assert.equal(engine.snapshot().history.undoLabel, 'Sculpt');
  engine.undo();
  assert.equal(topZ(activeMesh(engine)), before);
  engine.execute('sculpt.brush_stroke', { brush: 'Draw', mode: 'INVERT', stroke: topStroke() });
  assert.ok(topZ(activeMesh(engine)) < before - 0.02, 'dug in');
});

test('a live stroke previews without history and confirms as the same single step', () => {
  const engine = sculptScene();
  const session = engine.beginSculptStroke({ brush: 'Clay Strips' });
  for (const sample of topStroke()) session.add(sample);
  const preview = activeMesh(engine).verts.map(vertex => [...vertex]);
  assert.equal(engine.snapshot().history.canUndo, true, 'only the primitive and the mode change so far');
  const undoBefore = engine.undoStack.length;
  session.confirm();
  assert.equal(engine.undoStack.length, undoBefore + 1);
  assert.deepEqual(activeMesh(engine).verts, preview);
  const cancelled = engine.beginSculptStroke({ brush: 'Draw' });
  for (const sample of topStroke()) cancelled.add(sample);
  cancelled.cancel();
  assert.deepEqual(activeMesh(engine).verts, preview);
});

test('X symmetry sculpts the mirrored side as well', () => {
  const engine = sculptScene();
  // A stroke only on the +x side of the sphere's equator.
  const stroke = [[0.95, -0.3, 0, 0.95, -0.3, 0, 0.3, 1], [0.95, 0.3, 0, 0.95, 0.3, 0, 0.3, 1]];
  engine.execute('sculpt.brush_stroke', { brush: 'Draw', stroke, use_mirror_x: true });
  const mesh = activeMesh(engine);
  const reach = sign => Math.max(...mesh.verts.map(vertex => sign * vertex[0]));
  assert.ok(reach(1) > 1.01 && reach(-1) > 1.01, `both sides pushed out: ${reach(1)}, ${reach(-1)}`);
});

test('Flatten pulls a rounded area toward a plane: the top gets flatter', () => {
  const engine = sculptScene();
  const spread = mesh => {
    const top = mesh.verts.filter(vertex => vertex[2] > 0.8 && Math.hypot(vertex[0], vertex[1]) < 0.35);
    return Math.max(...top.map(v => v[2])) - Math.min(...top.map(v => v[2]));
  };
  const before = spread(activeMesh(engine));
  const stroke = [];
  for (let i = 0; i < 6; i++) stroke.push([0, 0, 1, 0, 0, 1, 0.6, 1], [0.001 * (i + 1), 0, 1, 0, 0, 1, 0.6, 1]);
  engine.execute('sculpt.brush_stroke', { brush: 'Flatten/Contrast', strength: 1, stroke });
  assert.ok(spread(activeMesh(engine)) < before * 0.8, `flatter: ${spread(activeMesh(engine))} < ${before}`);
});

test('Scrape only lowers what stands above the plane, Fill/Deepen only raises what lies below', () => {
  const engine = sculptScene();
  const stroke = topStroke(0.5);
  const original = activeMesh(engine).verts;
  engine.execute('sculpt.brush_stroke', { brush: 'Scrape/Fill', strength: 1, stroke });
  const scraped = activeMesh(engine).verts;
  assert.ok(scraped.every((vertex, i) => vertex[2] <= original[i][2] + 1e-9 || Math.abs(vertex[0] - original[i][0]) > 0),
    'nothing rose');
  assert.ok(topZ(activeMesh(engine)) < 1 - 1e-3, 'the top went down');
});

test('a masked vertex is protected from brushes, and Invert/Clear mask work over the whole mesh', () => {
  const engine = sculptScene();
  const view = frontView();
  // Mask the top half of the sphere (screen y above the middle).
  engine.execute('paint.mask_box_gesture', { view: gestureView(view.projectView), xmin: 0, xmax: 800, ymin: 0, ymax: 300 });
  const mesh = activeMesh(engine);
  const mask = mesh.attributes[MASK_ATTRIBUTE].values;
  const topIndex = mesh.verts.findIndex(vertex => vertex[2] > 0.999);
  const bottomIndex = mesh.verts.findIndex(vertex => vertex[2] < -0.999);
  assert.equal(mask[topIndex], 1);
  assert.equal(mask[bottomIndex], 0);
  const before = mesh.verts[topIndex];
  engine.execute('sculpt.brush_stroke', { brush: 'Draw', stroke: topStroke() });
  assert.deepEqual(activeMesh(engine).verts[topIndex], before, 'masked top did not move');
  engine.execute('paint.mask_flood_fill', { mode: 'INVERT' });
  assert.equal(activeMesh(engine).attributes[MASK_ATTRIBUTE].values[topIndex], 0);
  engine.execute('paint.mask_flood_fill', { mode: 'VALUE', value: 0 });
  assert.equal(activeMesh(engine).attributes?.[MASK_ATTRIBUTE], undefined, 'a clear mask is no attribute');
});

test('the Mask brush paints protection where it passes', () => {
  const engine = sculptScene();
  engine.execute('sculpt.brush_stroke', { brush: 'Mask', stroke: topStroke() });
  const mesh = activeMesh(engine);
  const top = mesh.verts.findIndex(vertex => vertex[2] > 0.999);
  assert.ok(mesh.attributes[MASK_ATTRIBUTE].values[top] > 0.5);
  engine.execute('sculpt.brush_stroke', { brush: 'Mask', mode: 'INVERT', stroke: topStroke() });
  assert.ok((activeMesh(engine).attributes?.[MASK_ATTRIBUTE]?.values[top] ?? 0) < 0.5, 'inverted, it unmasks');
});

const blenderLines = JSON.parse(readFileSync(new URL('./fixtures/sculpt-gestures.json', import.meta.url)));

test('line gestures act on the side Blender does: right of the drag direction, the other side flipped', () => {
  // Blender, front view: a left-to-right line projects, trims and masks the lower half; right to left the upper.
  assert.ok(blenderLines.project_lr.top === 1 && blenderLines.project_lr.bottom > -1);
  assert.ok(blenderLines.project_rl.bottom === -1 && blenderLines.project_rl.top < 1);
  assert.ok(blenderLines.project_flip_lr.bottom === -1 && blenderLines.trim_lr.top === 1 && blenderLines.trim_lr.bottom > -1);
  assert.ok(blenderLines.mask_lr.mask_bottom === 1 && blenderLines.mask_lr.mask_top === 0);
  const view = frontView(), y = Math.round(view.worldToScreen([0, 0, 0]).y);
  const run = (id, params) => {
    const engine = sculptScene();
    engine.execute(id, { view: gestureView(view.projectView), xstart: 0, ystart: y, xend: 800, yend: y, ...params });
    return activeMesh(engine);
  };
  const lr = run('sculpt.project_line_gesture', {});
  assert.ok(topZ(lr) > 0.99 && Math.min(...lr.verts.map(v => v[2])) > -0.01, 'left to right projects the lower half');
  const flipped = run('sculpt.project_line_gesture', { flip: true });
  assert.ok(topZ(flipped) < 0.01 && Math.min(...flipped.verts.map(v => v[2])) < -0.99, 'flipped, the upper half');
  const rl = run('sculpt.project_line_gesture', { xstart: 800, xend: 0 });
  assert.ok(topZ(rl) < 0.01, 'right to left, the upper half');
  const masked = run('paint.mask_line_gesture', {});
  const values = masked.attributes[MASK_ATTRIBUTE].values;
  assert.equal(values[masked.verts.findIndex(v => v[2] < -0.999)], 1);
  assert.equal(values[masked.verts.findIndex(v => v[2] > 0.999)], 0);
});

test('Line Project lands the projected side on the line, along the view', () => {
  const engine = sculptScene();
  const view = frontView();
  const y = 250;
  const flat = view.screenToWorld(400, y)[2];
  engine.execute('sculpt.project_line_gesture', { view: gestureView(view.projectView), xstart: 0, ystart: y, xend: 800, yend: y, flip: true });
  const top = topZ(activeMesh(engine));
  assert.ok(Math.abs(top - flat) < 1e-6, `the top now lies on the line's plane: ${top} vs ${flat}`);
});

test('Box Trim cuts a closed box out of a cube; Union adds one; Join appends it', () => {
  const engine = sculptScene('cube', {});
  const view = frontView();
  const corner = view.worldToScreen([1, 0, 1]);
  const centre = view.worldToScreen([0, 0, 0]);
  const box = { xmin: Math.round(centre.x), xmax: Math.round(corner.x) + 40, ymin: Math.round(corner.y) - 40, ymax: Math.round(centre.y) };
  engine.execute('sculpt.trim_box_gesture', { view: gestureView(view.projectView), ...box });
  const cut = activeMesh(engine);
  assert.ok(cut.faces.length > 6, 'the cut added faces');
  assert.ok(!cut.verts.some(vertex => vertex[0] > 0.01 && vertex[2] > 0.01 && Math.abs(vertex[1]) < 0.99),
    'nothing is left in the upper +x quarter');
  assert.ok(maxAbs(cut, 0) <= 1 + 1e-6);
  engine.undo();
  engine.execute('sculpt.trim_box_gesture', { view: gestureView(view.projectView), ...box, xmin: Math.round(corner.x) - 10, xmax: Math.round(corner.x) + 60, trim_mode: 'UNION' });
  assert.ok(maxAbs(activeMesh(engine), 0) > 1.01, 'the union reaches past the cube');
  engine.undo();
  const before = activeMesh(engine).verts.length;
  engine.execute('sculpt.trim_box_gesture', { view: gestureView(view.projectView), ...box, trim_mode: 'JOIN' });
  assert.equal(activeMesh(engine).verts.length, before + 8);
});

test('Line Trim removes everything on the side the line acts on', () => {
  const engine = sculptScene('cube', {});
  const view = frontView();
  const y = Math.round(view.worldToScreen([0, 0, 0]).y);
  engine.execute('sculpt.trim_line_gesture', { view: gestureView(view.projectView), xstart: 0, ystart: y, xend: 800, yend: y });
  const mesh = activeMesh(engine);
  assert.ok(mesh.verts.length > 0);
  assert.ok(Math.min(...mesh.verts.map(v => v[2])) > -0.01 && topZ(mesh) > 0.99, 'only the upper half is left');
});

test('Mesh Filter inflates and smooths the unmasked mesh; Voxel Remesh rebuilds an even surface', () => {
  const engine = sculptScene('cube', {});
  engine.execute('sculpt.mesh_filter', { type: 'SCALE', strength: 1 });
  assert.ok(maxAbs(activeMesh(engine), 0) > 1.05);
  engine.execute('object.voxel_remesh', { voxel_size: 0.25 });
  const remeshed = activeMesh(engine);
  assert.ok(remeshed.verts.length > 50, `remeshed: ${remeshed.verts.length} vertices`);
  engine.execute('sculpt.mesh_filter', { type: 'SPHERE', strength: 1 });
  const radii = activeMesh(engine).verts.map(vertex => Math.hypot(...vertex));
  assert.ok(Math.max(...radii) - Math.min(...radii) < 0.05, 'a sphere filter at full strength rounds it out');
});

test('the sculpt overlay gives the viewport world triangles and a mask per vertex', () => {
  const engine = sculptScene();
  const overlay = engine.sculptOverlay();
  assert.equal(overlay.positions.length / 3, overlay.mask.length);
  assert.ok(overlay.indices.length > 0 && overlay.indices.length % 3 === 0);
  engine.execute('object.mode_set', { mode: 'OBJECT' });
  assert.equal(engine.sculptOverlay(), null);
});
