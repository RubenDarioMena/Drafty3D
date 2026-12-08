import { vertexGroupInfluence } from './influence.js';

const smoothEvaluationData = new WeakMap();

function snapshotPositions(mesh) {
  let maximumId = -1;
  let dense = true;
  for (const id of mesh.verts.keys()) {
    if (!Number.isSafeInteger(id) || id < 0) dense = false;
    else if (id > maximumId) maximumId = id;
  }
  dense &&= maximumId + 1 === mesh.verts.size;
  if (!dense) return { dense: false,
    positions: new Map(Array.from(mesh.verts, ([id, point]) => [id, new Float64Array(point)])) };
  const positions = new Float64Array(mesh.verts.size * 3);
  for (const [id, point] of mesh.verts) positions.set(point, id * 3);
  return { dense: true, positions };
}

function getSnapshotPosition(snapshot, id) {
  if (snapshot.dense) {
    const offset = id * 3;
    return offset >= 0 && offset + 2 < snapshot.positions.length
      ? snapshot.positions.subarray(offset, offset + 3) : null;
  }
  return snapshot.positions.get(id) ?? null;
}

function setSnapshotPosition(snapshot, id, point) {
  if (snapshot.dense) snapshot.positions.set(point, id * 3);
  else snapshot.positions.set(id, new Float64Array(point));
}

export function transferSmoothEvaluationData(from, to) {
  const evaluationData = smoothEvaluationData.get(from);
  if (!evaluationData) return false;
  smoothEvaluationData.set(to, evaluationData);
  return true;
}

export function smoothEvaluationBytes(mesh) {
  const evaluationData = smoothEvaluationData.get(mesh);
  if (!evaluationData) return 0;
  const snapshotBytes = snapshot => snapshot.dense
    ? snapshot.positions.byteLength
    : snapshot.positions.size * 40;
  return snapshotBytes(evaluationData.input) +
    evaluationData.stages.reduce((bytes, stage) => bytes + snapshotBytes(stage), 0);
}

export function clearSmoothEvaluationData(mesh) {
  const bytes = smoothEvaluationBytes(mesh);
  smoothEvaluationData.delete(mesh);
  return bytes;
}

export const smoothDefaults = Object.freeze({
  factor: 0.5,
  iterations: 1,
  use_x: true,
  use_y: true,
  use_z: true,
  vertex_group: '',
  invert_vertex_group: false,
});

export function evaluateSmooth(mesh, settings, _frame, { consumeBase = false,
  retainIncrementalState = false } = {}) {
  const { factor, iterations, use_x, use_y, use_z, vertex_group, invert_vertex_group } = { ...smoothDefaults, ...settings };
  if (!Number.isFinite(factor) || !Number.isInteger(iterations) || iterations < 0 ||
      [use_x, use_y, use_z, invert_vertex_group].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Smooth settings');
  }
  const input = retainIncrementalState ? snapshotPositions(mesh) : null;
  if (!iterations || !mesh.verts.size || !factor) {
    if (retainIncrementalState) smoothEvaluationData.set(mesh, { input, stages: [] });
    return mesh;
  }

  const enabled = [use_x, use_y, use_z];
  const stepFactor = factor / iterations;
  let maximumId = -1;
  let dense = true;
  for (const id of mesh.verts.keys()) {
    if (!Number.isSafeInteger(id) || id < 0) dense = false;
    else if (id > maximumId) maximumId = id;
  }
  dense &&= maximumId + 1 === mesh.verts.size;
  if (!dense) {
    let positions = new Map(Array.from(mesh.verts, ([id, point]) => [id, Array.from(point)]));
    const stages = retainIncrementalState ? [] : null;
    for (let iteration = 0; iteration < iterations; iteration++) {
      const next = new Map();
      for (const [id, point] of positions) {
        const edges = mesh.vertexEdges.get(id);
        if (!edges?.size) { next.set(id, point); continue; }
        let x = 0, y = 0, z = 0;
        for (const edge of edges) {
          const [a, b] = mesh.edges.get(edge), other = positions.get(a === id ? b : a);
          x += other[0]; y += other[1]; z += other[2];
        }
        const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
        const count = edges.size;
        next.set(id, [
          use_x ? point[0] + stepFactor * influence * (x / count - point[0]) : point[0],
          use_y ? point[1] + stepFactor * influence * (y / count - point[1]) : point[1],
          use_z ? point[2] + stepFactor * influence * (z / count - point[2]) : point[2],
        ]);
      }
      positions = next;
      if (stages) stages.push({ dense: false, positions });
    }
    const result = consumeBase ? mesh : Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
    for (const [id, point] of positions) result.verts.set(id, new Float64Array(point));
    if (retainIncrementalState) smoothEvaluationData.set(result, { input, stages });
    return result;
  }
  let positions = new Float64Array((maximumId + 1) * 3);
  for (const [id, point] of mesh.verts) {
    const offset = id * 3;
    positions[offset] = point[0]; positions[offset + 1] = point[1]; positions[offset + 2] = point[2];
  }
  const stages = retainIncrementalState ? [] : null;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const next = new Float64Array(positions.length);
    for (const [id] of mesh.verts) {
      const offset = id * 3;
      const edges = mesh.vertexEdges.get(id);
      if (!edges?.size) {
        next[offset] = positions[offset]; next[offset + 1] = positions[offset + 1]; next[offset + 2] = positions[offset + 2];
        continue;
      }
      let x = 0, y = 0, z = 0;
      for (const edge of edges) {
        const [a, b] = mesh.edges.get(edge);
        const neighbor = (a === id ? b : a) * 3;
        x += positions[neighbor]; y += positions[neighbor + 1]; z += positions[neighbor + 2];
      }
      const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
      const count = edges.size;
      next[offset] = enabled[0]
        ? positions[offset] + stepFactor * influence * (x / count - positions[offset]) : positions[offset];
      next[offset + 1] = enabled[1]
        ? positions[offset + 1] + stepFactor * influence * (y / count - positions[offset + 1]) : positions[offset + 1];
      next[offset + 2] = enabled[2]
        ? positions[offset + 2] + stepFactor * influence * (z / count - positions[offset + 2]) : positions[offset + 2];
    }
    positions = next;
    if (stages) stages.push({ dense: true, positions });
  }
  const result = consumeBase ? mesh : Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id] of mesh.verts) {
    const offset = id * 3;
    result.verts.set(id, new Float64Array([positions[offset], positions[offset + 1], positions[offset + 2]]));
  }
  if (retainIncrementalState) smoothEvaluationData.set(result, { input, stages });
  return result;
}

function getPosition(mesh, positions, id) {
  return positions ? getSnapshotPosition(positions, id) : mesh.verts.get(id);
}

function smoothPoint(mesh, positions, id, settings, stepFactor, enabled) {
  const point = getPosition(mesh, positions, id);
  const edges = mesh.vertexEdges.get(id);
  if (!edges?.size) return [point[0], point[1], point[2]];
  let x = 0, y = 0, z = 0;
  for (const edge of edges) {
    const [a, b] = mesh.edges.get(edge);
    const neighbor = getPosition(mesh, positions, a === id ? b : a);
    x += neighbor[0]; y += neighbor[1]; z += neighbor[2];
  }
  const influence = vertexGroupInfluence(mesh, id, settings.vertex_group, settings.invert_vertex_group);
  const count = edges.size;
  return [
    enabled[0] ? point[0] + stepFactor * influence * (x / count - point[0]) : point[0],
    enabled[1] ? point[1] + stepFactor * influence * (y / count - point[1]) : point[1],
    enabled[2] ? point[2] + stepFactor * influence * (z / count - point[2]) : point[2],
  ];
}

// Replay the same Jacobi passes as evaluateSmooth over only the edge rings
// whose values can change. Retaining each baseline pass preserves the exact
// prior-pass coordinates and summation order used by the full evaluator.
export function updateSmoothPositions(input, output, settings, dirtyVertices) {
  const resolved = { ...smoothDefaults, ...settings };
  const { factor, iterations, use_x, use_y, use_z } = resolved;
  const evaluationData = smoothEvaluationData.get(output);
  if (!evaluationData) return null;
  if (!iterations || !factor) return { mesh: output, dirtyVertices: new Set(dirtyVertices) };
  if (evaluationData.stages.length !== iterations || input.verts.size !== output.verts.size) return null;

  let affected = new Set();
  for (const id of dirtyVertices) {
    const current = input.verts.get(id), previous = getSnapshotPosition(evaluationData.input, id);
    if (!current || !previous || !output.verts.has(id)) return null;
    if (current.some((value, axis) => !Object.is(value, previous[axis]))) affected.add(id);
  }
  const enabled = [use_x, use_y, use_z];
  const stepFactor = factor / iterations;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const nextAffected = new Set(affected);
    for (const id of affected) for (const edge of input.vertexEdges.get(id) ?? []) {
      const cycle = input.edges.get(edge);
      if (!cycle) return null;
      nextAffected.add(cycle[0] === id ? cycle[1] : cycle[0]);
    }
    const priorStage = iteration ? evaluationData.stages[iteration - 1] : null;
    const currentStage = evaluationData.stages[iteration];
    for (const [id] of input.verts) {
      if (!nextAffected.has(id)) continue;
      setSnapshotPosition(currentStage, id,
        smoothPoint(input, priorStage, id, resolved, stepFactor, enabled));
    }
    affected = nextAffected;
  }

  for (const id of dirtyVertices) setSnapshotPosition(evaluationData.input, id, input.verts.get(id));
  const finalStage = evaluationData.stages.at(-1);
  for (const id of affected) output.verts.get(id).set(getSnapshotPosition(finalStage, id));
  return { mesh: output, dirtyVertices: affected };
}
