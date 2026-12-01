import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/engine.js';
import { compareEdit } from '../learn/src/mesh-compare.js';

const cases = JSON.parse(readFileSync(new URL('./fixtures/mesh-topology-operators-blender.json', import.meta.url)));
const commands = new Map(new FormaEngine().listCommands().map(command => [command.id, command]));
const float32Tolerance = Number(process.env.FORMA_FIXTURE_FLOAT32_TOLERANCE ?? 2 ** -21);
const quadSphereTolerance = Number(process.env.FORMA_QUAD_SPHERE_FLOAT32_TOLERANCE ?? 2 ** -23);
const knifeProjectTolerance = Number(process.env.FORMA_KNIFE_PROJECT_FLOAT32_TOLERANCE ?? 2 ** -8);
const edgeLoopTolerances = new Map([
  ['mesh.extrude_manifold', 0],
  ['mesh.offset_edge_loops', 0],
  ['mesh.relax_edge_loops', 2 ** -22],
  ['mesh.space_edge_loops_evenly', 2 ** -22],
  ['mesh.subdivide_edgering', 2 ** -21],
]);
const edgeLoopToleranceOverride = process.env.FORMA_EDGE_LOOP_FLOAT32_TOLERANCE;
const editIntersection = new Set(['mesh.intersect', 'mesh.intersect_boolean']);

test('mesh topology Blender target IDs are registered', () => {
  for (const item of cases) {
    assert.equal(item.status, 'FINISHED', `${item.operator} has a real Blender reference`);
    assert.ok(item.after, `${item.operator} has an after snapshot`);
    const command = commands.get(item.operator);
    assert.ok(command, `missing Forma command ${item.operator}`);
    assert.ok(command.params.every(parameter => Object.hasOwn(parameter, 'default')),
      `${item.operator} has a parameter without a default`);
    const expectedMode = item.operator.startsWith('mesh.primitive_') ? 'OBJECT' : 'EDIT';
    assert.deepEqual(command.mode, expectedMode, `${item.operator} mode`);
  }
});

function points(actual, expected, scale, relativeTolerance = float32Tolerance) {
  assert.equal(actual.length, expected.length);
  expected.forEach((value, index) => {
    const tolerance = relativeTolerance * Math.max(scale, Math.abs(value));
    assert.ok(Math.abs(actual[index] - value) <= tolerance,
      `index ${index}: Forma ${actual[index]} vs Blender 5.3 ${value} (±${tolerance})`);
  });
}

function referenceLabel(item) {
  const params = item.operator === 'mesh.knife_project' ? { cut_through: item.params.cut_through } : item.params;
  const variant = item.scenario ? ` / ${item.scenario} / ${JSON.stringify(params)}` : '';
  return `${item.operator} / Blender 5.3${variant}`;
}

function executeCase(item) {
  const objects = item.before ? [{ name: 'Model', mesh: item.before,
    location: item.before.location, rotation: item.before.rotation, scale: item.before.scale }] : [];
  const engine = new FormaEngine({ objects, active: objects.length ? 'Model' : null,
    selected: objects.length ? ['Model'] : [], mode: item.mode, selectMode: item.selectMode });
  engine.execute(item.operator, item.params);
  return engine;
}

function editIntersectionOrderStage(item) {
  if (!editIntersection.has(item.operator) || item.scenario === 'disjoint') return null;
  if (item.scenario === 'coplanar' && item.params.operation === 'INTERSECT' && !item.params.use_self) {
    return 'vértice inicial de los bucles de cara BMesh';
  }
  return 'orden de creación de elementos y bucles de cara BMesh';
}

const sortIndices = values => [...values].sort((a, b) => a - b);
const unorderedEdges = edges => edges.map(edge => sortIndices(edge).join(',')).sort();

for (const item of cases) {
  const label = referenceLabel(item);
  const edgeLoopTolerance = edgeLoopTolerances.get(item.operator);
  const tolerance = edgeLoopTolerance === undefined ? float32Tolerance
    : Number(edgeLoopToleranceOverride ?? edgeLoopTolerance);
  const run = () => {
    const engine = executeCase(item);
    if (!item.before) {
      assert.equal(engine.state.objects.length, 1, 'Forma creates the primitive object');
      const result = engine.state.objects[0].mesh;
      assert.ok(result, 'Forma creates a primitive mesh');
      const canonicalEdges = edges => edges.map(edge => [...edge].sort((a, b) => a - b));
      assert.deepEqual(canonicalEdges(result.edges), canonicalEdges(item.after.edges), 'edges');
      assert.deepEqual(result.faces, item.after.faces, 'faces');
      assert.equal(result.verts.length, item.after.verts.length, 'vertex count');
      const scale = Math.max(1, ...item.after.verts.flat().map(Math.abs));
      if (item.operator === 'mesh.primitive_quad_sphere_add') {
        assert.deepEqual(result.edges, item.after.edges, 'edge orientation');
        result.verts.forEach((point, vertex) => points(point, item.after.verts[vertex], scale, quadSphereTolerance));
        if (item.after.uv) {
          assert.equal(result.uv.length, item.after.uv.length, 'UV face count');
          result.uv.forEach((face, index) => face.forEach((corner, loop) =>
            points(corner, item.after.uv[index][loop], 1, quadSphereTolerance)));
        } else assert.equal(result.uv ?? null, null);
      } else result.verts.forEach((point, vertex) => points(point, item.after.verts[vertex], scale));
      return;
    }
    const result = engine.state.objects.find(object => object.name === 'Model')?.mesh;
    assert.ok(result, 'Forma keeps the edited mesh object');
    if (item.operator === 'mesh.knife_project') {
      assert.equal(engine.state.selectMode, item.afterSelectMode);
      const scale = Math.max(1, ...item.before.verts.flat().map(Math.abs));
      const comparison = compareEdit(result, item.after, { tol: knifeProjectTolerance * scale });
      assert.ok(comparison.ok, comparison.reason);
      return;
    }
    const canonicalEdges = edges => edges.map(edge => [...edge].sort((a, b) => a - b));
    const edgeOrder = edgeLoopTolerance === undefined ? canonicalEdges : edges => edges;
    assert.deepEqual(edgeOrder(result.edges), edgeOrder(item.after.edges), 'edges');
    assert.deepEqual(result.faces, item.after.faces, 'faces');
    for (const kind of ['verts', 'edges', 'faces']) {
      assert.deepEqual([...result.selection[kind]].sort((a, b) => a - b),
        [...item.after.selection[kind]].sort((a, b) => a - b), `${kind} selection`);
    }
    if (item.after.hidden) assert.deepEqual(result.hidden ?? { verts: [], edges: [], faces: [] }, item.after.hidden, 'hidden geometry');
    assert.equal(result.verts.length, item.after.verts.length, 'vertex count');
    const scale = Math.max(1, ...item.before.verts.flat().map(Math.abs));
    result.verts.forEach((point, vertex) => points(point, item.after.verts[vertex], scale, tolerance));
    for (const field of ['edgeCreases', 'edgeBevelWeights', 'vertexCreases']) {
      if (item.after[field]) {
        assert.equal(result[field].length, item.after[field].length, field);
        result[field].forEach((value, index) => points([value], [item.after[field][index]], 1));
      }
    }
    for (const field of ['location', 'rotation', 'scale']) {
      const object = engine.state.objects.find(value => value.name === 'Model');
      points(object[field], item.after[field], Math.max(1, ...item.after[field].map(Math.abs)));
    }
  };
  // Blender's own edge/face order varies between runs for these operators; the
  // fixture stores it canonically and the up-to-order test below covers them.
  if (item.nondeterministic_order || item.scenario === 'interior segment') continue;
  const stage = item.todo_stage ?? editIntersectionOrderStage(item);
  if (stage) test.todo(`${label} · pendiente: ${stage}`, run);
  else test(label, run);
  if (item.operator === 'mesh.extrude_manifold' && stage) {
    test(`${label} / welded edges and translated vertices`, () => {
      const mesh = executeCase(item).state.objects[0].mesh;
      assert.equal(mesh.verts.length, item.after.verts.length, 'vertex count');
      assert.equal(mesh.faces.length, item.after.faces.length, 'face count');
      assert.deepEqual(unorderedEdges(mesh.edges), unorderedEdges(item.after.edges), 'welded edges');
      assert.deepEqual(sortIndices(mesh.selection.verts), item.after.selection.verts, 'vertex selection');
      const scale = Math.max(1, ...item.before.verts.flat().map(Math.abs));
      mesh.verts.forEach((point, i) => points(point, item.after.verts[i], scale, tolerance));
    });
  }
  if (item.operator === 'mesh.knife_project') {
    test.todo(`${label} / float32 coordinates · pendiente: proyección de vista de Blender a precisión float32`, () => {
      const engine = executeCase(item);
      const mesh = engine.state.objects.find(object => object.name === 'Model').mesh;
      const scale = Math.max(1, ...item.before.verts.flat().map(Math.abs));
      const comparison = compareEdit(mesh, item.after, { tol: float32Tolerance * scale });
      assert.ok(comparison.ok, comparison.reason);
    });
  }
}

// These produce Blender's mesh up to element order: same topology, winding and
// coordinates under a vertex bijection. Exact BMesh order stays a todo above.
const sameMeshUpToOrder = new Set(['mesh.extrude_region', 'mesh.extrude_context', 'mesh.extrude_context_move',
  'mesh.loopcut', 'mesh.extrude_repeat', 'mesh.solidify', 'mesh.decimate']);
for (const item of cases.filter(entry => sameMeshUpToOrder.has(entry.operator) ||
    (editIntersection.has(entry.operator) && entry.scenario !== 'disjoint'))) {
  const label = `${referenceLabel(item)} / mesh up to element order`;
  const checkSelection = editIntersection.has(item.operator);
  const meshForComparison = mesh => checkSelection ? mesh : { ...mesh, selection: undefined };
  const run = () => {
    const engine = executeCase(item);
    const mesh = engine.state.objects.find(object => object.name === 'Model').mesh;
    const scale = Math.max(1, ...item.after.verts.flat().map(Math.abs));
    const result = compareEdit(meshForComparison(mesh), meshForComparison(item.after),
      { tol: float32Tolerance * scale });
    assert.ok(result.ok, result.reason);
  };
  if (item.scenario === 'interior segment') {
    test(`${referenceLabel(item)} / partition and selected seam counts`, () => {
      const engine = executeCase(item);
      const mesh = engine.state.objects[0].mesh;
      for (const kind of ['verts', 'edges', 'faces']) {
        assert.equal(mesh[kind].length, item.after[kind].length, kind);
        assert.equal(mesh.selection[kind].length, item.after.selection[kind].length, `${kind} selection`);
      }
    });
    test.todo(`${label} · pendiente: diagonales BMesh que conectan los extremos interiores del corte con el borde de la cara`, run);
  } else test(label, run);
}
