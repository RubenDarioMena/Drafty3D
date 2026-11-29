import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FormaEngine } from '../learn/src/forma/engine.js';
import { fromEdit } from '../learn/src/mesh.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/forma-transform-blender.json', import.meta.url), 'utf8'));
const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon,
  `${actual} != ${expected} (tol ${epsilon})`);
const nearPoint = (actual, expected, epsilon = 1e-6) => {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => near(value, expected[index], epsilon));
};
const nearVerts = (actual, expected, epsilon = 1e-6) => {
  assert.equal(actual.length, expected.length);
  actual.forEach((point, index) => nearPoint(point, expected[index], epsilon));
};

function engineFor({ verts, edges = [], faces = [], selection = { verts: [], edges: [], faces: [] },
  mode = 'EDIT', selectMode = 'VERT', objects, cursor = [0, 0, 0], active = 'Mesh', selected = [active] }) {
  return new FormaEngine({ objects: objects ?? [{ name: active, mesh: { verts, edges, faces, selection } }],
    active, selected, mode, selectMode, cursor });
}

function topView(engine, { width = 200, height = 200, orthoScale = 10, pixelRatio = 1 } = {}) {
  const view = engine.createView({ width, height, pixelRatio, projection: 'ORTHO', orthoScale });
  view.setView('TOP');
  return view;
}

test('FormaView builds Blender-Z-up matrices, pixel-aware rays, presets and framing', () => {
  const engine = new FormaEngine();
  const view = topView(engine, { width: 200, height: 100, orthoScale: 10, pixelRatio: 2 });
  assert.equal(view.physicalWidth, 400);
  assert.equal(view.physicalHeight, 200);
  assert.deepEqual(view.worldToScreen([0, 0, 0]).x, 100);
  near(view.worldToScreen([0, 0, 0]).y, 50);
  near(view.worldToScreen([1, 0, 0]).x, 110);
  near(view.worldToScreen([0, 1, 0]).y, 40);
  nearPoint(view.right.toArray(), [1, 0, 0]);
  nearPoint(view.up.toArray(), [0, 1, 0]);
  nearPoint(view.forward.toArray(), [0, 0, -1]);
  const matrix = view.getViewMatrix().elements;
  nearPoint(matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1], 1e-9);
  const projection = view.getProjectionMatrix().elements;
  near(projection[0], 0.1);
  near(projection[5], 0.2);
  const centerRay = view.screenToWorldRay(100, 50);
  nearPoint(centerRay.direction.toArray(), [0, 0, -1]);
  nearPoint(centerRay.origin.toArray(), [0, 0, 9.99], 1e-6);
  const perspective = engine.createView({ width: 100, height: 100, projection: 'PERSP', fov: 90, distance: 10 });
  perspective.setView('FRONT');
  near(perspective.projectionMatrix.elements[0], 1);
  near(perspective.projectionMatrix.elements[5], 1);
  nearPoint(perspective.screenToWorldRay(50, 50).direction.toArray(), [0, 1, 0]);

  const expected = {
    FRONT: [[1, 0, 0], [0, 0, 1]], RIGHT: [[0, 1, 0], [0, 0, 1]],
    TOP: [[1, 0, 0], [0, 1, 0]], BACK: [[-1, 0, 0], [0, 0, 1]],
    LEFT: [[0, -1, 0], [0, 0, 1]], BOTTOM: [[1, 0, 0], [0, -1, 0]],
  };
  for (const [preset, [right, up]] of Object.entries(expected)) {
    view.setView(preset);
    nearPoint(view.right.toArray(), right, 1e-8);
    nearPoint(view.up.toArray(), up, 1e-8);
  }
  view.setView('USER');
  const beforeOrbit = view.state.azimuth;
  view.orbit(10, 4);
  assert.notEqual(view.state.azimuth, beforeOrbit);
  view.pan(10, -5);
  assert.notDeepEqual(view.state.pivot, [0, 0, 0]);
  view.dolly(0.1);
  assert.ok(view.state.orthoScale < 10);
  view.setProjection('PERSP');
  assert.equal(view.perspective, true);
  nearPoint(view.screenToWorld(100, 50), view.state.pivot, 1e-6);
  view.setProjection('ORTHO');
  assert.equal(view.perspective, false);

  const framing = engineFor({ verts: [[-2, -1, 0], [2, 1, 0]], mode: 'OBJECT',
    objects: [{ name: 'Mesh', location: [3, 0, 0], mesh: { verts: [[-2, -1, 0], [2, 1, 0]], faces: [] } }] });
  const frameView = topView(framing);
  assert.equal(framing.viewSelected(frameView), true);
  nearPoint(frameView.state.pivot, [3, 0, 0]);
  assert.equal(framing.viewAll(frameView), true);
  nearPoint(frameView.state.pivot, [3, 0, 0]);
});

test('Forma pick applies radius, occlusion and repeat-pick cycling with undoable selection', () => {
  const engine = engineFor({ verts: [
    [-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
  ], edges: [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4]],
  faces: [[0, 1, 2, 3], [4, 5, 6, 7]] });
  const view = topView(engine);
  const before = engine.undoStack.length;
  const visible = engine.pick(view, [80, 120], { radius: 2 });
  assert.equal(visible.index, 4);
  assert.equal(engine.undoStack.length, before + 1);
  const xrayFront = engine.pick(view, [80, 120], { radius: 2, xray: true });
  const xrayBack = engine.pick(view, [80, 120], { radius: 2, xray: true });
  assert.equal(xrayFront.index, 4);
  assert.equal(xrayBack.index, 0);
  assert.equal(xrayBack.cycleIndex, 1);
  engine.execute('mesh.select_mode', { type: 'EDGE' });
  const visibleEdge = engine.pick(view, [100, 120], { radius: 2 });
  assert.equal(visibleEdge.index, 4);
  const firstEdge = engine.pick(view, [100, 120], { radius: 2, xray: true });
  const secondEdge = engine.pick(view, [100, 120], { radius: 2, xray: true });
  assert.deepEqual([firstEdge.index, secondEdge.index], [4, 0]);
  engine.execute('mesh.select_mode', { type: 'FACE' });
  assert.equal(engine.pick(view, [100, 100], { radius: 2 }).index, 1);
  assert.deepEqual([engine.pick(view, [100, 100], { xray: true }).index,
    engine.pick(view, [100, 100], { xray: true }).index], [1, 0]);
  assert.equal(engine.undo(), true);
});

test('object picking cycles through occluded objects and region selection supports box, circle and lasso', () => {
  const square = z => ({ verts: [[-1, -1, z], [1, -1, z], [1, 1, z], [-1, 1, z]],
    edges: [], faces: [[0, 1, 2, 3]] });
  const objects = [
    { name: 'Back', mesh: square(0) },
    { name: 'Front', mesh: square(1) },
  ];
  const engine = engineFor({ objects, mode: 'OBJECT', active: 'Front', selected: ['Front'] });
  const view = topView(engine);
  assert.equal(engine.pick(view, [100, 100]).object, 'Front');
  assert.deepEqual([engine.pick(view, [100, 100], { xray: true }).object,
    engine.pick(view, [100, 100], { xray: true }).object], ['Front', 'Back']);
  const translated = engineFor({ objects: [{ name: 'Moved', location: [3, 0, 0], mesh: square(0) }],
    mode: 'OBJECT', active: 'Moved', selected: ['Moved'] });
  const movedView = topView(translated);
  assert.equal(translated.pick(movedView, [160, 100]).object, 'Moved');

  const regions = engineFor({ verts: [[-2, -1, 0], [-1, 1, 0], [1, -1, 0], [2, 1, 0]],
    mode: 'EDIT' });
  const regionView = topView(regions);
  regions.selectBox(regionView, [55, 70, 85, 130]);
  assert.deepEqual(fromEdit(regions.state.objects[0].mesh).selection.verts, new Set([0, 1]));
  regions.selectCircle([60, 120], 8, { operation: 'SET' });
  assert.deepEqual(fromEdit(regions.state.objects[0].mesh).selection.verts, new Set([0]));
  regions.selectLasso(regionView, [[110, 60], [150, 60], [150, 140], [110, 140]]);
  assert.deepEqual(fromEdit(regions.state.objects[0].mesh).selection.verts, new Set([2, 3]));
  regions.selectBox(regionView, [55, 70, 85, 130], { operation: 'EXTEND' });
  assert.deepEqual(fromEdit(regions.state.objects[0].mesh).selection.verts, new Set([0, 1, 2, 3]));
  regions.selectAll('INVERT');
  assert.deepEqual(fromEdit(regions.state.objects[0].mesh).selection.verts, new Set());

  const layered = engineFor({ verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    faces: [[0, 1, 2, 3], [4, 5, 6, 7]] });
  const layeredView = topView(layered);
  layered.selectBox(layeredView, [79, 119, 81, 121]);
  assert.deepEqual(fromEdit(layered.state.objects[0].mesh).selection.verts, new Set([4]));
  layered.selectBox(layeredView, [79, 119, 81, 121], { xray: true });
  assert.deepEqual(fromEdit(layered.state.objects[0].mesh).selection.verts, new Set([0, 4]));
});

test('edit picking honors VERT, EDGE and FACE modes and selection actions', () => {
  const engine = engineFor({ verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]],
    edges: [[0, 1], [1, 2], [2, 3], [3, 0]], faces: [[0, 1, 2, 3]] });
  const view = topView(engine);
  assert.equal(engine.pick([80, 120], { radius: 5 }).index, 0);
  engine.selectAll('DESELECT');
  engine.execute('mesh.select_mode', { type: 'EDGE' });
  assert.equal(engine.pick([100, 120], { radius: 5 }).index, 0);
  engine.selectAll('DESELECT');
  engine.execute('mesh.select_mode', { type: 'FACE' });
  assert.equal(engine.pick(view, [100, 100], { radius: 1 }).index, 0);
  engine.pick(view, [100, 100], { operation: 'TOGGLE' });
  assert.deepEqual(fromEdit(engine.state.objects[0].mesh).selection.faces, new Set());
  engine.pick(view, [100, 100], { operation: 'EXTEND' });
  assert.deepEqual(fromEdit(engine.state.objects[0].mesh).selection.faces, new Set([0]));
});

test('modal translation handles XYZ, shift-plane and GLOBAL, LOCAL and NORMAL orientations', () => {
  for (const [axis, pointer, viewName, expected] of [
    ['X', [120, 100], 'TOP', [1, 0, 0]],
    ['Y', [100, 80], 'TOP', [0, 1, 0]],
    ['Z', [100, 80], 'FRONT', [0, 0, 1]],
  ]) {
    const engine = engineFor({ verts: [[0, 0, 0]], selection: { verts: [0], edges: [], faces: [] } });
    const view = topView(engine); view.setView(viewName);
    const session = engine.beginTransform('G', [100, 100], { axis });
    session.update(pointer, { axis });
    session.confirm();
    nearPoint(engine.state.objects[0].mesh.verts[0], expected);
  }
  const plane = engineFor({ verts: [[0, 0, 0]], selection: { verts: [0], edges: [], faces: [] } });
  const view = topView(plane);
  const planeSession = plane.beginTransform('G', [100, 100], { axis: 'X', shift: true });
  planeSession.update([100, 120], { axis: 'X', shift: true });
  planeSession.confirm();
  nearPoint(plane.state.objects[0].mesh.verts[0], [0, -1, 0]);

  const local = engineFor({ verts: [[0, 0, 0]], selection: { verts: [0], edges: [], faces: [] },
    objects: [{ name: 'Mesh', rotation: [0, 0, 90], mesh: { verts: [[0, 0, 0]], faces: [], selection: { verts: [0], edges: [], faces: [] } } }] });
  const localView = topView(local);
  const localSession = local.beginTransform('G', [100, 100], { axis: 'X', orient_type: 'LOCAL' });
  localSession.update([100, 80], { axis: 'X', orient_type: 'LOCAL' });
  localSession.confirm();
  nearPoint(local.state.objects[0].mesh.verts[0], [1, 0, 0]);

  const normal = engineFor({ verts: [[0, 0, 0], [1, 0, 0]], edges: [[0, 1]], faces: [],
    selection: { verts: [0, 1], edges: [], faces: [] } });
  const normalView = topView(normal);
  const normalSession = normal.beginTransform('R', [120, 100], { axis: 'Z', orient_type: 'NORMAL' });
  normalSession.inputNumber('90');
  normalSession.confirm();
  nearPoint(normal.state.objects[0].mesh.verts[0], [0.5, -0.5, 0]);
  nearPoint(normal.state.objects[0].mesh.verts[1], [0.5, 0.5, 0]);
  assert.ok(view && localView && normalView);
});

test('modal transform numeric entry, proportional falloffs and connected-only influence work', () => {
  const falloffs = { SMOOTH: 0.5, SPHERE: Math.sqrt(0.75), ROOT: Math.sqrt(0.5),
    SHARP: 0.25, LINEAR: 0.5, CONSTANT: 1 };
  for (const [falloff, expected] of Object.entries(falloffs)) {
    const engine = engineFor({ verts: [[0, 0, 0], [1, 0, 0], [0, 0.5, 0]], edges: [[0, 1]],
      selection: { verts: [0], edges: [], faces: [] } });
    const view = topView(engine);
    const session = engine.beginTransform('G', [100, 100], { axis: 'X', use_proportional_edit: true,
      proportional_size: 2, proportional_edit_falloff: falloff });
    session.update([120, 100], { axis: 'X' });
    session.confirm();
    near(engine.state.objects[0].mesh.verts[1][0], 1 + expected);
  }

  const connected = engineFor({ verts: [[0, 0, 0], [1, 0, 0], [0, 0.5, 0]], edges: [[0, 1]],
    selection: { verts: [0], edges: [], faces: [] } });
  const connectedView = topView(connected);
  const connectedSession = connected.beginTransform('G', [100, 100], { axis: 'X', use_proportional_edit: true,
    proportional_size: 2, proportional_edit_falloff: 'LINEAR', use_proportional_connected: true });
  connectedSession.update([120, 100], { axis: 'X' });
  connectedSession.confirm();
  near(connected.state.objects[0].mesh.verts[1][0], 1.5);
  nearPoint(connected.state.objects[0].mesh.verts[2], [0, 0.5, 0]);

  const numeric = engineFor({ verts: [[0, 0, 0]], selection: { verts: [0], edges: [], faces: [] } });
  topView(numeric);
  const numericSession = numeric.beginTransform('G', [100, 100], { axis: 'X' });
  numericSession.update([105, 100], { axis: 'X' });
  assert.ok(numericSession.inputNumber('-0.5'));
  numericSession.confirm();
  nearPoint(numeric.state.objects[0].mesh.verts[0], [-0.5, 0, 0]);
});

test('modal transform snaps to increments, vertices, edges and faces with all snap-source pivots', () => {
  const incremental = engineFor({ verts: [[0, 0, 0]], selection: { verts: [0], edges: [], faces: [] } });
  topView(incremental);
  const inc = incremental.beginTransform('G', [100, 100], { axis: 'X', snap: { mode: 'INCREMENT', step: 0.5 } });
  inc.update([115, 100], { axis: 'X' });
  inc.confirm();
  nearPoint(incremental.state.objects[0].mesh.verts[0], [0.5, 0, 0]);

  const makeSnap = ({ verts, edges = [], faces = [], selected = [0], activeElement } = {}) => {
    const engine = engineFor({ verts, edges, faces, selection: { verts: selected, edges: [], faces: [] } });
    if (activeElement) engine.state.objects[0].mesh.activeElement = activeElement;
    const view = topView(engine, { width: 400, height: 400, orthoScale: 20 });
    return { engine, view };
  };
  for (const [mode, verts, edges, faces, pointer, expected] of [
    ['VERTEX', [[0, 0, 0], [2, 0, 0]], [], [], [240, 200], [2, 0, 0]],
    ['EDGE', [[0, 0, 0], [2, 0, 0], [4, 0, 0]], [[1, 2]], [], [260, 200], [3, 0, 0]],
    ['FACE', [[0, 0, 0], [2, -1, 0], [4, -1, 0], [4, 1, 0], [2, 1, 0]],
      [[1, 2], [2, 3], [3, 4], [4, 1]], [[1, 2, 3, 4]], [260, 200], [3, 0, 0]],
  ]) {
    const { engine, view } = makeSnap({ verts, edges, faces });
    const session = engine.beginTransform('G', [200, 200], { axis: 'X', view,
      snap: { mode, radius: 8, target: 'CLOSEST' } });
    session.update(pointer, { axis: 'X' });
    session.confirm();
    nearPoint(engine.state.objects[0].mesh.verts[0], expected);
  }

  for (const [target, expected] of [
    ['CLOSEST', [4, 2, 0]], ['CENTER', [6, 1, 0]], ['MEDIAN', [20 / 3, 4 / 3, 0]],
    ['ACTIVE', [8, 0, 0]],
  ]) {
    const { engine, view } = makeSnap({ verts: [[0, 0, 0], [0, 2, 0], [4, 0, 0], [8, 2, 0]],
      selected: [0, 1, 2], activeElement: { domain: 'verts', index: 1 } });
    const session = engine.beginTransform('G', [360, 160], { view, snap: { mode: 'VERTEX', radius: 8, target } });
    session.update([360, 160]);
    nearPoint(session.lastParams.value, expected);
    session.cancel();
  }

  const rotationSnap = makeSnap({ verts: [[1, 0, 0], [0, 0, 0], [3, 1, 0]], edges: [[0, 1]],
    selected: [0, 1], activeElement: { domain: 'verts', index: 1 } });
  const rotate = rotationSnap.engine.beginTransform('R', [220, 200], { view: rotationSnap.view,
    snap: { mode: 'VERTEX', radius: 8, target: 'ACTIVE' } });
  rotate.update([260, 180]);
  rotate.inputNumber('90');
  rotate.confirm();
  nearPoint(rotationSnap.engine.state.objects[0].mesh.verts[1], [3, 1, 0]);

  const scaleSnap = makeSnap({ verts: [[0, 0, 0], [1, 0, 0], [4, 0, 0]], edges: [[0, 1]],
    selected: [0, 1], activeElement: { domain: 'verts', index: 1 } });
  const scale = scaleSnap.engine.beginTransform('S', [220, 200], { view: scaleSnap.view,
    snap: { mode: 'VERTEX', radius: 8, target: 'ACTIVE' } });
  scale.update([280, 200]);
  scale.inputNumber('2');
  scale.confirm();
  nearPoint(scaleSnap.engine.state.objects[0].mesh.verts[1], [4, 0, 0]);
});

test('modal pivot points, cancel, confirm, undo and redoLast preserve one-operation history', () => {
  const results = new Map();
  for (const pivot_point of ['MEDIAN', 'BOUNDING_BOX_CENTER', 'CURSOR', 'INDIVIDUAL_ORIGINS', 'ACTIVE_ELEMENT']) {
    const engine = engineFor({ verts: [[0, 0, 0], [2, 0, 0]], edges: [[0, 1]],
      selection: { verts: [0, 1], edges: [], faces: [] }, cursor: [0, 0, 0] });
    engine.state.objects[0].mesh.activeElement = { domain: 'verts', index: 0 };
    const view = topView(engine);
    const session = engine.beginTransform('S', [120, 100], { pivot_point });
    session.update([120, 100]);
    session.inputNumber('2');
    session.confirm();
    results.set(pivot_point, engine.state.objects[0].mesh.verts.map(point => point.slice()));
  }
  nearVerts(results.get('MEDIAN'), [[-1, 0, 0], [3, 0, 0]]);
  nearVerts(results.get('BOUNDING_BOX_CENTER'), [[-1, 0, 0], [3, 0, 0]]);
  nearVerts(results.get('CURSOR'), [[0, 0, 0], [4, 0, 0]]);
  nearVerts(results.get('INDIVIDUAL_ORIGINS'), [[0, 0, 0], [2, 0, 0]]);
  nearVerts(results.get('ACTIVE_ELEMENT'), [[0, 0, 0], [4, 0, 0]]);

  const engine = engineFor({ verts: [[0, 0, 0]], selection: { verts: [0], edges: [], faces: [] } });
  const view = topView(engine);
  const original = engine.saveDesign(), history = engine.undoStack.length;
  const canceled = engine.beginTransform('G', [100, 100], { axis: 'X' });
  canceled.update([120, 100], { axis: 'X' });
  assert.equal(engine.undoStack.length, history);
  canceled.cancel();
  assert.equal(engine.saveDesign(), original);

  const session = engine.beginTransform('G', [100, 100], { axis: 'X', view });
  session.update([120, 100], { axis: 'X' });
  session.confirm();
  assert.equal(engine.undoStack.length, history + 1);
  assert.equal(engine.lastCommand.id, 'forma.modal_transform');
  assert.equal(engine.undo(), true);
  assert.equal(engine.saveDesign(), original);
  engine.redoLast({ value: [2, 0, 0] });
  nearPoint(engine.state.objects[0].mesh.verts[0], [2, 0, 0]);
  assert.equal(engine.lastCommand.params.kind, 'G');
});

test('object-mode modal transforms preview and commit selected object transforms', () => {
  const engine = engineFor({ mode: 'OBJECT', active: 'A', selected: ['A', 'B'], objects: [
    { name: 'A', location: [0, 0, 0], mesh: { verts: [[0, 0, 0]], faces: [] } },
    { name: 'B', location: [2, 0, 0], mesh: { verts: [[0, 0, 0]], faces: [] } },
  ] });
  const view = topView(engine);
  const session = engine.beginTransform('G', [100, 100], { view, axis: 'X' });
  session.update([120, 100], { axis: 'X' });
  nearPoint(engine.state.objects[0].location, [1, 0, 0]);
  nearPoint(engine.state.objects[1].location, [3, 0, 0]);
  session.confirm();
  assert.equal(engine.undoStack.length, 1);
  engine.undo();
  nearPoint(engine.state.objects[0].location, [0, 0, 0]);
  nearPoint(engine.state.objects[1].location, [2, 0, 0]);
});

test('Blender background transform fixtures match translate, rotate, resize and proportional results', () => {
  const cases = {
    translate_global_xz: ['transform.translate', { value: [2, 0, 4], constraint_axis: [true, false, true], orient_type: 'GLOBAL' }],
    rotate_global_z: ['transform.rotate', { value: Math.PI / 2, orient_axis: 'Z', constraint_axis: [false, false, true], orient_type: 'GLOBAL' }],
    resize_global_xz: ['transform.resize', { value: [2, 1, 1], constraint_axis: [true, false, false], orient_type: 'GLOBAL' }],
    translate_local_x: ['transform.translate', { value: [1, 0, 0], constraint_axis: [true, false, false], orient_type: 'LOCAL' }],
    translate_proportional_linear: ['transform.translate', { value: [1, 0, 0], constraint_axis: [true, false, false],
      orient_type: 'GLOBAL', use_proportional_edit: true, proportional_size: 2,
      proportional_edit_falloff: 'LINEAR', use_proportional_connected: true }],
  };
  for (const [name, [command, params]] of Object.entries(cases)) {
    const reference = fixture.cases[name];
    const engine = engineFor({ verts: fixture.base_verts, faces: fixture.base_faces,
      selection: { verts: reference.selected, edges: [], faces: [] },
      objects: [{ name: 'Mesh', rotation: reference.rotation.map(value => value * 180 / Math.PI),
        mesh: { verts: fixture.base_verts, faces: fixture.base_faces,
          selection: { verts: reference.selected, edges: [], faces: [] } } }] });
    engine.execute(command, params);
    nearVerts(engine.state.objects[0].mesh.verts, reference.verts, 1e-6);
  }
});
