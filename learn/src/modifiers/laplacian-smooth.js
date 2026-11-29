export const laplacianSmoothDefaults = Object.freeze({
  iterations: 1,
  lambda_factor: 0.01,
  lambda_border: 0.01,
  use_volume_preserve: true,
  use_normalized: true,
  use_x: true,
  use_y: true,
  use_z: true,
});

const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value*b[axis], 0);
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];

function edgeKey(a, b) {
  return a < b ? `${a},${b}` : `${b},${a}`;
}

function cotangentWeights(mesh) {
  const weights = new Map();
  const addWeight = (a, b, weight) => {
    const key = edgeKey(a, b);
    const entry = weights.get(key) ?? { a: Math.min(a, b), b: Math.max(a, b), weight: 0 };
    entry.weight += weight;
    weights.set(key, entry);
  };

  for (const face of mesh.faces.values()) {
    // Blender's polygon Laplacian accumulates cotangents from every vertex
    // triple in a face, including both diagonals of a quad.
    for (let i = 0; i + 2 < face.length; i++) {
      for (let j = i + 1; j + 1 < face.length; j++) {
        for (let k = j + 1; k < face.length; k++) {
          const ids = [face[i], face[j], face[k]];
          const points = ids.map(id => mesh.verts.get(id));
          for (let corner = 0; corner < 3; corner++) {
            const a = points[(corner + 1) % 3], b = points[(corner + 2) % 3], c = points[corner];
            const va = sub(a, c), vb = sub(b, c);
            const crossLength = Math.hypot(...cross(va, vb));
            if (crossLength > 0) addWeight(ids[(corner + 1) % 3], ids[(corner + 2) % 3], dot(va, vb) / crossLength);
          }
        }
      }
    }
  }
  return [...weights.values()];
}

function signedVolume(mesh, positions) {
  let volume = 0;
  for (const face of mesh.faces.values()) {
    const a = positions.get(face[0]);
    for (let i = 1; i + 1 < face.length; i++) {
      const b = positions.get(face[i]), c = positions.get(face[i + 1]);
      volume += a[0]*(b[1]*c[2] - b[2]*c[1]) + a[1]*(b[2]*c[0] - b[0]*c[2]) + a[2]*(b[0]*c[1] - b[1]*c[0]);
    }
  }
  return volume / 6;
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
  use_normalized, use_x, use_y, use_z }) {
  if (!Number.isInteger(iterations) || iterations < 0 || !Number.isFinite(lambda_factor) ||
      !Number.isFinite(lambda_border) || [use_volume_preserve, use_normalized, use_x, use_y, use_z]
        .some(value => typeof value !== 'boolean')) throw new RangeError('Invalid Laplacian Smooth settings');
  if (!iterations || !mesh.verts.size || (!lambda_factor && !lambda_border)) return mesh;

  const ids = [...mesh.verts.keys()];
  const indices = new Map(ids.map((id, index) => [id, index]));
  const enabled = [use_x, use_y, use_z];
  const original = new Map([...mesh.verts].map(([id, point]) => [id, Array.from(point)]));
  const originalCentroid = [0, 1, 2].map(axis => [...original.values()].reduce((sum, point) => sum + point[axis], 0) / ids.length);
  const originalVolume = signedVolume(mesh, original);
  const adjacency = Array.from({ length: ids.length }, () => []);
  const weightSums = new Array(ids.length).fill(0);
  for (const { a, b, weight } of cotangentWeights(mesh)) {
    const ia = indices.get(a), ib = indices.get(b);
    if (ia == null || ib == null) continue;
    adjacency[ia].push([ib, weight]);
    adjacency[ib].push([ia, weight]);
    weightSums[ia] += weight;
    weightSums[ib] += weight;
  }

  const boundary = new Set();
  for (const [edgeId, edge] of mesh.edges) if (mesh.edgeFaces.get(edgeId)?.size === 1) edge.forEach(id => boundary.add(id));
  const lambdas = ids.map(id => boundary.has(id) ? lambda_border : lambda_factor);
  const positions = ids.map(id => original.get(id).slice());
  for (let iteration = 0; iteration < iterations; iteration++) {
    const matrix = adjacency.map((neighbors, row) => {
      const coefficients = new Map();
      const lambda = lambdas[row];
      const sum = weightSums[row];
      const denominator = use_normalized && Math.abs(sum) > 1e-15 ? sum : 1;
      coefficients.set(row, 1 + lambda * sum / denominator);
      for (const [column, weight] of neighbors) coefficients.set(column, -lambda * weight / denominator);
      return coefficients;
    });
    const next = positions.map(point => point.slice());
    for (let axis = 0; axis < 3; axis++) {
      if (!enabled[axis]) continue;
      const solved = solveSparse(matrix, positions.map(point => point[axis]));
      for (let index = 0; index < ids.length; index++) next[index][axis] = solved[index];
    }
    for (let index = 0; index < ids.length; index++) positions[index] = next[index];
  }

  if (use_volume_preserve && originalVolume) {
    const candidate = new Map(ids.map((id, index) => [id, positions[index]]));
    const volume = signedVolume(mesh, candidate);
    if (volume && Math.sign(volume) === Math.sign(originalVolume)) {
      const factor = Math.cbrt(Math.abs(originalVolume / volume));
      for (const point of positions) for (let axis = 0; axis < 3; axis++) {
        point[axis] = originalCentroid[axis] + (point[axis] - originalCentroid[axis]) * factor;
      }
    }
  }

  const result = clone(mesh);
  ids.forEach((id, index) => result.verts.set(id, new Float64Array(positions[index])));
  return result;
}
