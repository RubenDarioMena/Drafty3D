import test from 'node:test';
import assert from 'node:assert/strict';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { cube, grid } from '../learn/src/primitives.js';
import { fromEdit, Mesh } from '../learn/src/mesh.js';
import { makeView, project, ray } from '../learn/src/view/project.js';
import { boxSelect, circleSelect, lassoSelect } from '../learn/src/view/region-select.js';
import { pick, snapIncrement, snapToElement } from '../learn/src/view/snap.js';

const WIDTH = 400, HEIGHT = 400;

function threePoint([x, y, z]) { return new Vector3(x, z, -y); }

function orthoView() {
  const camera = new OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 100);
  camera.position.copy(threePoint([0, -6, 0]));
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return makeView({ camera, width: WIDTH, height: HEIGHT });
}

function perspectiveView() {
  const camera = new PerspectiveCamera(50, WIDTH / HEIGHT, 0.1, 100);
  camera.position.copy(threePoint([4, -6, 4]));
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return makeView({ camera, width: WIDTH, height: HEIGHT });
}

const views = [['orthographic front', orthoView()], ['perspective 3/4', perspectiveView()]];

function gridMesh() {
  const edit = grid({ x_subdivisions: 4, y_subdivisions: 4, size: 4 });
  edit.verts = edit.verts.map(([x, y]) => [x, 0, y]);
  return fromEdit(edit);
}

function cubeMesh() { return fromEdit(cube()); }

const asSorted = set => [...set].sort((a, b) => a - b);
const gridCenter = 12;
const gridNeighbors = [7, 11, 13, 17];

function around(point, radius = 4) {
  return { x: point.x - radius, y: point.y - radius, width: radius * 2, height: radius * 2 };
}

function select(mesh, view, selector, region, selectMode, xray) {
  const options = { mode: 'SET', selectMode, xray };
  if (selector === 'box') return boxSelect(mesh, view, region, options);
  if (selector === 'lasso') return lassoSelect(mesh, view, region, options);
  return circleSelect(mesh, view, region.center, region.radius, options);
}

test('project and ray use top-left pixels and Blender-coordinate points', () => {
  const view = orthoView();
  assert.deepEqual(project(view, [0, 0, 0]), { x: 200, y: 200, depth: 6, visible: true });
  assert.deepEqual(project(view, [1, 0, 1]), { x: 280, y: 120, depth: 6, visible: true });
  const centerRay = ray(view, 200, 200);
  assert.ok(centerRay.direction.distanceTo(new Vector3(0, 1, 0)) < 1e-12);
  assert.ok(centerRay.at(5.9, new Vector3()).distanceTo(new Vector3(0, 0, 0)) < 1e-9);
  const perspective = perspectiveView();
  const origin = project(perspective, [0, 0, 0]);
  const hit = ray(perspective, origin.x, origin.y).at(origin.depth, new Vector3());
  assert.ok(hit.distanceTo(new Vector3(0, 0, 0)) < 1e-9);

  const camera = new OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 100);
  camera.position.copy(threePoint([0, -6, 0]));
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const matrices = makeView({
    camera: { projectionMatrix: camera.projectionMatrix.toArray(), viewMatrix: camera.matrixWorldInverse.toArray() },
    width: WIDTH, height: HEIGHT,
  });
  assert.deepEqual(project(matrices, [1, 0, 1]), project(view, [1, 0, 1]));
  const topLevelMatrices = makeView({
    projectionMatrix: camera.projectionMatrix, matrixWorld: camera.matrixWorld, width: WIDTH, height: HEIGHT,
  });
  assert.deepEqual(project(topLevelMatrices, [1, 0, 1]), project(view, [1, 0, 1]));
});

test('box, lasso, and circle pick exact grid elements in all modes and both camera projections', () => {
  for (const [viewName, view] of views) {
    const mesh = gridMesh();
    const vertexScreen = project(view, mesh.verts.get(gridCenter));
    const faceId = 5;
    const face = mesh.faces.get(faceId);
    const faceCenter = [0, 1, 2].map(axis => face.reduce((sum, id) => sum + mesh.verts.get(id)[axis], 0) / face.length);
    const faceScreen = project(view, faceCenter);

    for (const selector of ['box', 'lasso', 'circle']) {
      for (const selectMode of ['VERT', 'EDGE', 'FACE']) {
        for (const xray of [true, false]) {
          for (const target of [
            { mode: 'VERT', point: vertexScreen, ids: [gridCenter] },
            { mode: 'EDGE', point: vertexScreen, ids: gridNeighbors.map(id => mesh.edgeBetween(gridCenter, id)) },
            { mode: 'FACE', point: faceScreen, ids: [faceId] },
          ]) {
            if (selectMode !== target.mode) continue;
            const fresh = gridMesh();
            let region;
            if (selector === 'box') region = around(target.point, 4);
            else if (selector === 'lasso') {
              const r = 4, { x, y } = target.point;
              region = [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];
            } else region = { center: target.point, radius: 4 };
            const selection = select(fresh, view, selector, region, selectMode, xray);
            const domain = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' }[selectMode];
            assert.deepEqual(asSorted(selection[domain]), asSorted(target.ids),
              `${viewName} ${selector} ${selectMode} xray=${xray}`);
            if (selectMode === 'EDGE') {
              assert.deepEqual(asSorted(selection.verts), asSorted([gridCenter, ...gridNeighbors]));
            }
            if (selectMode === 'FACE') {
              const cycle = fresh.faces.get(faceId);
              const edgeIds = cycle.map((a, i) => fresh.edgeBetween(a, cycle[(i + 1) % cycle.length]));
              assert.deepEqual(asSorted(selection.verts), asSorted(cycle));
              assert.deepEqual(asSorted(selection.edges), asSorted(edgeIds));
            }
          }
        }
      }
    }
  }
});

test('concave lasso uses point-in-polygon rather than its bounding box', () => {
  const mesh = gridMesh(), view = orthoView();
  const polygon = [[30, 30], [370, 30], [370, 110], [110, 110], [110, 370], [30, 370]];
  const lasso = lassoSelect(mesh, view, polygon, { selectMode: 'VERT', xray: true });
  assert.deepEqual(asSorted(lasso.verts), [0, 5, 10, 15, 20, 21, 22, 23, 24]);
  assert.ok(!lasso.verts.has(12), 'the center of the concave notch stays out');
});

test('edge box selection falls back to crossing edges only when no complete edge is inside', () => {
  const mesh = gridMesh(), view = orthoView();
  const point = project(view, mesh.verts.get(gridCenter));
  const selected = boxSelect(mesh, view, around(point, 4), { selectMode: 'EDGE', xray: true });
  assert.deepEqual(asSorted(selected.edges), asSorted(gridNeighbors.map(id => mesh.edgeBetween(gridCenter, id))));

  const full = boxSelect(mesh, view, { x: 115, y: 115, width: 170, height: 170 }, {
    mode: 'SET', selectMode: 'EDGE', xray: true,
  });
  assert.ok(full.edges.size > 4, 'the first pass selects fully-contained edges before trying crossings');
});

test('xray toggles hidden cube elements for box, lasso, and circle in both views', () => {
  const allRect = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
  const allPolygon = [[0, 0], [WIDTH, 0], [WIDTH, HEIGHT], [0, HEIGHT]];
  const selectors = [
    ['box', allRect], ['lasso', allPolygon], ['circle', { center: { x: 200, y: 200 }, radius: 400 }],
  ];

  for (const [viewName, view] of views) {
    const fullMesh = cubeMesh();
    const faceVisible = new Set(), edgeVisible = new Set(), vertVisible = new Set();
    for (const [faceId, cycle] of fullMesh.faces) {
      const a = fullMesh.verts.get(cycle[0]), b = fullMesh.verts.get(cycle[1]), c = fullMesh.verts.get(cycle[2]);
      const ab = b.map((value, i) => value - a[i]), ac = c.map((value, i) => value - a[i]);
      const normal = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      const center = [0, 1, 2].map(axis => cycle.reduce((sum, id) => sum + fullMesh.verts.get(id)[axis], 0) / cycle.length);
      const towardCamera = view.cameraPosition.toArray().map((value, i) => value - center[i]);
      if (normal.reduce((sum, value, i) => sum + value * towardCamera[i], 0) > 0) {
        faceVisible.add(faceId);
        cycle.forEach(id => vertVisible.add(id));
        cycle.forEach((id, i) => edgeVisible.add(fullMesh.edgeBetween(id, cycle[(i + 1) % cycle.length])));
      }
    }

    for (const [selector, region] of selectors) {
      for (const selectMode of ['VERT', 'EDGE', 'FACE']) {
        for (const xray of [true, false]) {
          const mesh = cubeMesh();
          const selection = select(mesh, view, selector, region, selectMode, xray);
          const domain = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' }[selectMode];
          const all = { VERT: new Set(mesh.verts.keys()), EDGE: new Set(mesh.edges.keys()), FACE: new Set(mesh.faces.keys()) }[selectMode];
          const visible = { VERT: vertVisible, EDGE: edgeVisible, FACE: faceVisible }[selectMode];
          assert.deepEqual(asSorted(selection[domain]), asSorted(xray ? all : visible),
            `${viewName} ${selector} ${selectMode} xray=${xray}`);
        }
      }
    }
  }
});

test('selection operations extend and subtract the active domain before flushing implied domains', () => {
  const mesh = gridMesh(), view = orthoView();
  const center = project(view, mesh.verts.get(gridCenter));
  const rect = around(center, 4);
  boxSelect(mesh, view, rect, { mode: 'SET', selectMode: 'VERT', xray: true });
  boxSelect(mesh, view, around(project(view, mesh.verts.get(6)), 4), { mode: 'EXTEND', selectMode: 'VERT', xray: true });
  assert.deepEqual(asSorted(mesh.selection.verts), [6, 12]);
  boxSelect(mesh, view, rect, { mode: 'SUBTRACT', selectMode: 'VERT', xray: true });
  assert.deepEqual(asSorted(mesh.selection.verts), [6]);
});

test('object transforms are applied before projecting edit vertices', () => {
  const mesh = gridMesh(), view = orthoView();
  mesh.transform = { location: [0, 0, 1], rotation: [0, 0, 0], scale: [1, 1, 1] };
  const moved = project(view, [0, 0, 1]);
  assert.deepEqual(moved, { x: 200, y: 120, depth: 6, visible: true });
  const selected = boxSelect(mesh, view, around(moved), { selectMode: 'VERT', xray: true });
  assert.deepEqual(asSorted(selected.verts), [gridCenter]);
});

test('tap picking resolves vertices, projected edges, and the nearest face hit', () => {
  const mesh = cubeMesh(), view = orthoView();
  const front = project(view, mesh.verts.get(0));
  assert.equal(pick(mesh, view, front.x, front.y, 'VERT').elementId, 0);
  const edge = mesh.edgeBetween(0, 1);
  const edgeA = project(view, mesh.verts.get(0)), edgeB = project(view, mesh.verts.get(1));
  const edgePoint = { x: (edgeA.x + edgeB.x) / 2, y: (edgeA.y + edgeB.y) / 2 };
  assert.equal(pick(mesh, view, edgePoint.x, edgePoint.y, 'EDGE').elementId, edge);
  const faceHit = pick(mesh, view, 200, 200, 'FACE');
  assert.equal(faceHit.elementId, 3);
  assert.ok(Math.abs(faceHit.point[1] + 1) < 1e-9);
  assert.equal(pick(mesh, view, 20, 20, { mode: 'VERT', radius: 4 }), null);
});

test('snapping returns exact vertex/face locations and perspective-correct points on edges', () => {
  const ortho = orthoView(), cube = cubeMesh();
  const faceSnap = snapToElement(cube, ortho, [200, 200], { target: 'FACE' });
  assert.equal(faceSnap.elementId, 3);
  assert.ok(new Vector3(...faceSnap.point).distanceTo(new Vector3(0, -1, 0)) < 1e-9);
  const vertex = project(ortho, cube.verts.get(0));
  const vertexSnap = snapToElement(cube, ortho, vertex, { target: 'VERTEX', radius: 1 });
  assert.equal(vertexSnap.elementId, 0);
  assert.deepEqual(vertexSnap.point, [-1, -1, -1]);

  const edgeMesh = new Mesh();
  const a = edgeMesh.addVert([-1, 0, 0]), b = edgeMesh.addVert([1, 0, 1]);
  const edgeId = edgeMesh.addEdge(a, b);
  const view = perspectiveView(), pa = project(view, edgeMesh.verts.get(a)), pb = project(view, edgeMesh.verts.get(b));
  const t = 0.3, screen = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
  const u = t * pa.depth / ((1 - t) * pb.depth + t * pa.depth);
  const expected = [-1 + 2 * u, 0, u];
  const snapped = snapToElement(edgeMesh, view, screen, { target: 'EDGE', radius: 1 });
  assert.equal(snapped.elementId, edgeId);
  snapped.point.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-6));
  const midpoint = snapToElement(edgeMesh, view, project(view, [0, 0, 0.5]), { target: 'EDGE_MIDPOINT', radius: 1 });
  assert.deepEqual(midpoint.point, [0, 0, 0.5]);
});

test('snap excludes selected IDs and snapIncrement rounds grab/rotate/scale values', () => {
  const mesh = gridMesh(), view = orthoView(), center = project(view, mesh.verts.get(gridCenter));
  mesh.selection.verts.add(gridCenter);
  assert.equal(snapToElement(mesh, view, center, { target: 'VERTEX', radius: 1, excludeSelected: true }), null);
  assert.equal(snapToElement(mesh, view, center, { target: 'VERTEX', radius: 1 }).elementId, gridCenter);
  assert.equal(snapIncrement(0.37, 0.1), 0.4);
  assert.equal(snapIncrement(-1.26, 0.25, { precision: 3 }), -1.25);
  assert.equal(snapIncrement(30.04, 15, { precision: 2 }), 30);
  assert.throws(() => snapIncrement(1, 0), RangeError);
});
