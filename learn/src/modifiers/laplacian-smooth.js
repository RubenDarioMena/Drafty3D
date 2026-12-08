import { vertexGroupInfluence } from './influence.js';

export const laplacianSmoothDefaults = Object.freeze({
  iterations: 1,
  lambda_factor: 0.01,
  lambda_border: 0.01,
  use_volume_preserve: true,
  use_normalized: true,
  use_x: true,
  use_y: true,
  use_z: true,
  vertex_group: '',
  invert_vertex_group: false,
});

const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value*b[axis], 0);
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];

function laplacianSystem(mesh, ids, indices, lambdaFactor, lambdaBorder, normalized, vertexGroup, invertVertexGroup) {
  const areas = ids.map(() => 0);
  const faceCounts = ids.map(() => 0);
  const weights = ids.map(() => new Map());
  const fixed = new Set();
  const minimumSize = 1e-5;
  function addWeight(i, j, weight) {
    weights[i].set(j, (weights[i].get(j) ?? 0) + weight);
  }

  // Each polygon corner supplies one triangle, including three copies for a triangular face.
  for (const face of mesh.faces.values()) {
    for (let i = 0; i < face.length; i++) {
      const corners = [face[(i + face.length - 1) % face.length], face[i], face[(i + 1) % face.length]];
      const rows = corners.map(id => indices.get(id));
      const points = corners.map(id => mesh.verts.get(id));
      const twiceArea = Math.hypot(...cross(sub(points[1], points[0]), sub(points[2], points[0])));
      faceCounts[rows[1]]++;
      if (twiceArea / 2 < minimumSize) fixed.add(rows[1]);
      for (let k = 0; k < 3; k++) {
        const a = (k + 1) % 3, b = (k + 2) % 3;
        areas[rows[k]] += twiceArea / 2;
        // Blender's cotangent helper returns zero below float epsilon.
        if (twiceArea <= 2 ** -23) continue;
        const cot = dot(sub(points[a], points[k]), sub(points[b], points[k])) / twiceArea;
        addWeight(rows[a], rows[b], cot);
        addWeight(rows[b], rows[a], cot);
      }
    }
  }

  const border = ids.map((id, i) => mesh.vertexEdges.get(id).size !== faceCounts[i]);
  border.forEach((isBorder, i) => { if (isBorder) weights[i].clear(); });
  for (const [a, b] of mesh.edges.values()) {
    const i = indices.get(a), j = indices.get(b);
    const length = Math.hypot(...sub(mesh.verts.get(a), mesh.verts.get(b)));
    if (length < minimumSize) {
      fixed.add(i);
      fixed.add(j);
    } else if (border[i] && border[j]) {
      addWeight(i, j, 1 / length);
      addWeight(j, i, 1 / length);
    }
  }

  const lambdas = border.map(isBorder => isBorder ? lambdaBorder : lambdaFactor);
  const matrix = weights.map((neighbors, i) => {
    const row = new Map([[i, 1]]);
    if (fixed.has(i) || !neighbors.size) return row;
    // Blender normalizes the neighbor proportions in both modes. Only the
    // interior row strength changes with area. Border rows use twice lambda.
    const scale = border[i] ? 2 : normalized ? 1 : 1 / (4 * areas[i]);
    const strength = Math.abs(lambdas[i]) * scale * vertexGroupInfluence(mesh, ids[i], vertexGroup, invertVertexGroup);
    const sum = [...neighbors.values()].reduce((total, value) => total + value, 0);
    row.set(i, 1 + strength);
    for (const [j, weight] of neighbors) {
      if (sum && !(border[i] && fixed.has(j))) row.set(j, -strength * weight / sum);
    }
    return row;
  });
  return { matrix, lambdas };
}

function volume(mesh, positions, indices, center) {
  let sum = 0;
  for (const face of mesh.faces.values()) {
    const points = face.map(id => sub(positions[indices.get(id)], center));
    for (let i = 1; i + 1 < points.length; i++) sum += dot(points[0], cross(points[i], points[i + 1]));
  }
  return Math.abs(sum / 6);
}

function multiply(rows, vector) {
  return rows.map(row => {
    let value = 0;
    for (const [column, coefficient] of row) value += coefficient * vector[column];
    return value;
  });
}

function vectorDot(a, b) {
  let result = 0;
  for (let i = 0; i < a.length; i++) result += a[i] * b[i];
  return result;
}

function vectorNorm(vector) {
  return Math.sqrt(vectorDot(vector, vector));
}

function solveSparse(rows, rightHandSide) {
  const size = rightHandSide.length;
  const solution = rightHandSide.slice();
  const diagonal = rows.map((row, i) => row.get(i));
  const precondition = vector => vector.map((value, i) => Math.abs(diagonal[i]) > 1e-15 ? value / diagonal[i] : value);
  const initialProduct = multiply(rows, solution);
  const residual = rightHandSide.map((value, i) => value - initialProduct[i]);
  const shadow = residual.slice();
  const direction = new Array(size).fill(0);
  const product = new Array(size).fill(0);
  const tolerance = 1e-12 * Math.max(1, vectorNorm(rightHandSide));
  let rhoPrevious = 1, alpha = 1, omega = 1;
  const maximumIterations = Math.max(64, Math.min(4096, size * 8));

  if (vectorNorm(residual) <= tolerance) return solution;
  for (let iteration = 0; iteration < maximumIterations; iteration++) {
    const rho = vectorDot(shadow, residual);
    if (Math.abs(rho) < 1e-30) break;
    const beta = (rho / rhoPrevious) * (alpha / omega);
    for (let i = 0; i < size; i++) direction[i] = residual[i] + beta * (direction[i] - omega * product[i]);
    const preconditionedDirection = precondition(direction);
    const nextProduct = multiply(rows, preconditionedDirection);
    const denominator = vectorDot(shadow, nextProduct);
    if (Math.abs(denominator) < 1e-30) break;
    for (let i = 0; i < size; i++) product[i] = nextProduct[i];
    alpha = rho / denominator;
    const intermediate = residual.map((value, i) => value - alpha * nextProduct[i]);
    if (vectorNorm(intermediate) <= tolerance) {
      for (let i = 0; i < size; i++) solution[i] += alpha * preconditionedDirection[i];
      return solution;
    }
    const preconditionedIntermediate = precondition(intermediate);
    const nextIntermediate = multiply(rows, preconditionedIntermediate);
    const square = vectorDot(nextIntermediate, nextIntermediate);
    if (square < 1e-30) break;
    omega = vectorDot(nextIntermediate, intermediate) / square;
    for (let i = 0; i < size; i++) {
      solution[i] += alpha * preconditionedDirection[i] + omega * preconditionedIntermediate[i];
      residual[i] = intermediate[i] - omega * nextIntermediate[i];
    }
    if (vectorNorm(residual) <= tolerance) return solution;
    if (Math.abs(omega) < 1e-30) break;
    rhoPrevious = rho;
  }

  if (size > 128) return solution;
  const dense = rows.map((row, i) => {
    const values = new Array(size + 1).fill(0);
    for (const [column, coefficient] of row) values[column] = coefficient;
    values[size] = rightHandSide[i];
    return values;
  });
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) if (Math.abs(dense[row][column]) > Math.abs(dense[pivot][column])) pivot = row;
    if (Math.abs(dense[pivot][column]) < 1e-15) return solution;
    [dense[column], dense[pivot]] = [dense[pivot], dense[column]];
    const divisor = dense[column][column];
    for (let j = column; j <= size; j++) dense[column][j] /= divisor;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const factor = dense[row][column];
      for (let j = column; j <= size; j++) dense[row][j] -= factor * dense[column][j];
    }
  }
  return dense.map(row => row[size]);
}

function clone(mesh) {
  return Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
}

export function evaluateLaplacianSmooth(mesh, { iterations, lambda_factor, lambda_border, use_volume_preserve,
  use_normalized, use_x, use_y, use_z, vertex_group = '', invert_vertex_group = false }) {
  if (!Number.isInteger(iterations) || iterations < 0 || !Number.isFinite(lambda_factor) ||
      !Number.isFinite(lambda_border) || [use_volume_preserve, use_normalized, use_x, use_y, use_z]
        .some(value => typeof value !== 'boolean') || typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Laplacian Smooth settings');
  if (!iterations || !mesh.verts.size || (!lambda_factor && !lambda_border)) return mesh;

  const ids = [...mesh.verts.keys()];
  const indices = new Map(ids.map((id, index) => [id, index]));
  const enabled = [use_x, use_y, use_z];
  const positions = ids.map(id => Array.from(mesh.verts.get(id)));
  const center = [0, 1, 2].map(axis => positions.reduce((sum, point) => sum + point[axis], 0) / ids.length);
  const { matrix, lambdas } = laplacianSystem(mesh, ids, indices, lambda_factor, lambda_border, use_normalized,
    vertex_group, invert_vertex_group);
  for (let iteration = 0; iteration < iterations; iteration++) {
    const before = use_volume_preserve && volume(mesh, positions, indices, center);
    for (let axis = 0; axis < 3; axis++) {
      if (!enabled[axis]) continue;
      const solved = solveSparse(matrix, positions.map(point => point[axis]));
      for (let i = 0; i < positions.length; i++) {
        const delta = solved[i] - positions[i][axis];
        positions[i][axis] += lambdas[i] < 0 ? -delta : delta;
      }
    }
    if (before) {
      const after = volume(mesh, positions, indices, center);
      if (!after) continue;
      const factor = Math.cbrt(before / after);
      for (const point of positions) for (let axis = 0; axis < 3; axis++) {
        if (enabled[axis]) point[axis] = center[axis] + (point[axis] - center[axis]) * factor;
      }
    }
  }

  const result = clone(mesh);
  ids.forEach((id, index) => result.verts.set(id, new Float64Array(positions[index])));
  return result;
}
