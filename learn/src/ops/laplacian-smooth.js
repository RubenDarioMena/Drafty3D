const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function solveBMeshLeastSquares(rows, rhs, freeMask) {
  const freeIds = freeMask.flatMap((isFree, i) => isFree ? [i] : []);
  const freeIndices = new Map(freeIds.map((id, index) => [id, index]));
  if (!freeIds.length) return rhs.slice();
  const reducedRows = [];
  const reducedRhs = [];
  for (let row = 0; row < rows.length; row++) {
    const coefficients = new Map();
    let value = rhs[row];
    for (const [column, coefficient] of rows[row]) {
      const reduced = freeIndices.get(column);
      if (reduced === undefined) value -= coefficient * rhs[column];
      else coefficients.set(reduced, coefficient);
    }
    if (coefficients.size) {
      reducedRows.push(coefficients);
      reducedRhs.push(value);
    }
  }
  const size = freeIds.length;
  const normalRows = Array.from({ length: size }, () => new Map());
  const normalRhs = Array(size).fill(0);
  for (let row = 0; row < reducedRows.length; row++) {
    const entries = [...reducedRows[row]];
    for (const [i, a] of entries) {
      normalRhs[i] += a * reducedRhs[row];
      for (const [j, b] of entries) normalRows[i].set(j, (normalRows[i].get(j) ?? 0) + a * b);
    }
  }

  // Blender's EIG least-squares solver factorizes AᵀA with SparseLU. A dense
  // pivoted solve gives the same double-precision solution for normal edit meshes.
  if (size <= 512) {
    const dense = normalRows.map((row, i) => {
      const values = new Array(size + 1).fill(0);
      for (const [column, value] of row) values[column] = value;
      values[size] = normalRhs[i];
      return values;
    });
    for (let column = 0; column < size; column++) {
      let pivot = column;
      for (let row = column + 1; row < size; row++) {
        if (Math.abs(dense[row][column]) > Math.abs(dense[pivot][column])) pivot = row;
      }
      if (Math.abs(dense[pivot][column]) < 1e-15) return rhs.slice();
      [dense[column], dense[pivot]] = [dense[pivot], dense[column]];
      const divisor = dense[column][column];
      for (let j = column; j <= size; j++) dense[column][j] /= divisor;
      for (let row = 0; row < size; row++) {
        if (row === column) continue;
        const factor = dense[row][column];
        for (let j = column; j <= size; j++) dense[row][j] -= factor * dense[column][j];
      }
    }
    const result = rhs.slice();
    freeIds.forEach((id, i) => { result[id] = dense[i][size]; });
    return result;
  }

  const multiply = vector => normalRows.map(row => {
    let value = 0;
    for (const [column, coefficient] of row) value += coefficient * vector[column];
    return value;
  });
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const diagonal = normalRows.map((row, i) => row.get(i) ?? 1);
  const precondition = values => values.map((value, i) => value / (diagonal[i] || 1));
  let solution = freeIds.map(id => rhs[id]);
  const initialProduct = multiply(solution);
  let residual = normalRhs.map((value, i) => value - initialProduct[i]);
  let z = precondition(residual), direction = z.slice();
  let rz = dot(residual, z);
  const tolerance = 1e-12 * Math.max(1, Math.sqrt(dot(normalRhs, normalRhs)));
  for (let iteration = 0; iteration < Math.min(8192, size * 8); iteration++) {
    const product = multiply(direction), denom = dot(direction, product);
    if (Math.abs(denom) < 1e-30) break;
    const alpha = rz / denom;
    solution = solution.map((value, i) => value + alpha * direction[i]);
    residual = residual.map((value, i) => value - alpha * product[i]);
    if (Math.sqrt(dot(residual, residual)) <= tolerance) {
      const result = rhs.slice();
      freeIds.forEach((id, i) => { result[id] = solution[i]; });
      return result;
    }
    z = precondition(residual);
    const nextRz = dot(residual, z), beta = nextRz / rz;
    direction = z.map((value, i) => value + beta * direction[i]);
    rz = nextRz;
  }
  const result = rhs.slice();
  freeIds.forEach((id, i) => { result[id] = solution[i]; });
  return result;
}

function editModeLaplacianSystem(mesh, ids, indices, lambdaFactor, lambdaBorder) {
  const areas = ids.map(() => 0);
  const faceCounts = ids.map(() => 0);
  const weights = ids.map(() => new Map());
  const fixed = new Set();
  const minSize = 1e-5;
  const addWeight = (a, b, weight) => weights[a].set(b, (weights[a].get(b) ?? 0) + weight);

  // BMO_smooth_laplacian_vert builds one triangle from each BMesh face loop.
  for (const face of mesh.faces.values()) {
    for (let corner = 0; corner < face.length; corner++) {
      const triangle = [face[(corner + face.length - 1) % face.length], face[corner], face[(corner + 1) % face.length]];
      const rows = triangle.map(id => indices.get(id));
      const points = triangle.map(id => mesh.verts.get(id));
      const twiceArea = Math.hypot(...cross(sub(points[1], points[0]), sub(points[2], points[0])));
      faceCounts[rows[1]]++;
      if (twiceArea * 0.5 < minSize) fixed.add(rows[1]);
      for (let cornerIndex = 0; cornerIndex < 3; cornerIndex++) {
        const a = (cornerIndex + 1) % 3, b = (cornerIndex + 2) % 3;
        areas[rows[cornerIndex]] += twiceArea * 0.5;
        if (twiceArea <= 2 ** -23) continue;
        const cotangent = dot(sub(points[a], points[cornerIndex]), sub(points[b], points[cornerIndex])) / twiceArea;
        addWeight(rows[a], rows[b], cotangent);
        addWeight(rows[b], rows[a], cotangent);
      }
    }
  }

  const border = ids.map((id, index) => mesh.vertexEdges.get(id).size !== faceCounts[index]);
  border.forEach((isBorder, index) => { if (isBorder) weights[index].clear(); });
  for (const [a, b] of mesh.edges.values()) {
    const i = indices.get(a), j = indices.get(b);
    const length = Math.hypot(...sub(mesh.verts.get(a), mesh.verts.get(b)));
    if (length < minSize) {
      fixed.add(i);
      fixed.add(j);
    }
  }

  const lambdas = border.map(isBorder => isBorder ? lambdaBorder : lambdaFactor);
  const matrix = weights.map((neighbors, i) => {
    const row = new Map([[i, 1]]);
    if (fixed.has(i)) return row;
    if (border[i]) {
      row.set(i, 1 + 2 * Math.abs(lambdaBorder));
      return row;
    }
    if (!neighbors.size) return row;
    const sum = [...neighbors.values()].reduce((total, value) => total + value, 0);
    const strength = Math.abs(lambdas[i]) / (4 * areas[i]);
    row.set(i, 1 + strength);
    for (const [j, weight] of neighbors) {
      if (sum && !(border[i] && fixed.has(j))) row.set(j, -strength * weight / sum);
    }
    return row;
  });
  return { matrix, lambdas };
}

function signedVolume(mesh, positions, indices) {
  let total = 0;
  for (const face of mesh.faces.values()) {
    const points = face.map(id => positions[indices.get(id)]);
    for (let i = 1; i + 1 < points.length; i++) total += dot(points[0], cross(points[i], points[i + 1]));
  }
  return Math.abs(total / 6);
}

/** Edit-mode BMesh Laplacian smoothing (bmo_smooth_laplacian_vert.cc). */
export function smoothLaplacianEditMode(mesh, { repeat, lambda_factor, lambda_border, preserve_volume,
  use_x, use_y, use_z, selected }) {
  if (!repeat || !mesh.verts.size || (!lambda_factor && !lambda_border)) return mesh;
  const ids = [...mesh.verts.keys()], indices = new Map(ids.map((id, i) => [id, i]));
  const enabled = [use_x, use_y, use_z];
  const positions = ids.map(id => Array.from(mesh.verts.get(id)));
  const freeMask = ids.map(id => selected.has(id));
  const work = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));

  for (let iteration = 0; iteration < repeat; iteration++) {
    const { matrix, lambdas } = editModeLaplacianSystem(work, ids, indices, lambda_factor, lambda_border);
    const volumeBefore = preserve_volume && signedVolume(mesh, positions, indices);
    for (let axis = 0; axis < 3; axis++) {
      if (!enabled[axis]) continue;
      const solved = solveBMeshLeastSquares(matrix, positions.map(point => point[axis]), freeMask);
      for (let i = 0; i < positions.length; i++) {
        const delta = solved[i] - positions[i][axis];
        positions[i][axis] += lambdas[i] < 0 ? -delta : delta;
      }
    }
    if (volumeBefore) {
      const volumeAfter = signedVolume(mesh, positions, indices);
      if (volumeAfter) {
        const factor = Math.cbrt(volumeBefore / volumeAfter);
        // The edit BMesh operator preserves volume by scaling from the origin.
        for (const point of positions) for (let axis = 0; axis < 3; axis++) {
          if (enabled[axis]) point[axis] *= factor;
        }
      }
    }
    ids.forEach((id, index) => work.verts.set(id, new Float64Array(positions[index])));
  }

  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  ids.forEach((id, index) => {
    if (selected.has(id)) result.verts.set(id, new Float64Array(positions[index]));
  });
  return result;
}
