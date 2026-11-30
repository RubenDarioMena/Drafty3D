import { vertexGroupInfluence } from './influence.js';

export const meshDeformDefaults = Object.freeze({
  object: null,
  precision: 4,
  use_dynamic_bind: false,
  vertex_group: '',
  invert_vertex_group: false,
  is_bound: false,
  bind_data: null,
});

const f32 = Math.fround;
const MESHDEFORM_MIN_INFLUENCE = 0.0005;
const add = (a, b) => [f32(a[0] + b[0]), f32(a[1] + b[1]), f32(a[2] + b[2])];
const sub = (a, b) => [f32(a[0] - b[0]), f32(a[1] - b[1]), f32(a[2] - b[2])];
const mul = (a, amount) => [f32(a[0] * amount), f32(a[1] * amount), f32(a[2] * amount)];
const dot = (a, b) => f32(f32(f32(a[0] * b[0]) + f32(a[1] * b[1])) + f32(a[2] * b[2]));
const length = a => f32(Math.sqrt(dot(a, a)));
const cloneMesh = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));

function transformPoint(point, transform = {}, inverse = false) {
  const location = transform.location ?? [0, 0, 0];
  const rotation = (transform.rotation ?? [0, 0, 0]).map(value => value * Math.PI / 180 * (inverse ? -1 : 1));
  const scale = transform.scale ?? [1, 1, 1];
  if (inverse && scale.some(value => !value)) throw new RangeError('Cannot invert zero scale');
  const result = inverse ? point.map((value, axis) => f32(value - location[axis])) : point.map((value, axis) => f32(value * scale[axis]));
  const axes = inverse ? [2, 1, 0] : [0, 1, 2];
  for (const axis of axes) {
    const a = (axis + 1) % 3, b = (axis + 2) % 3;
    const cosine = Math.cos(rotation[axis]), sine = Math.sin(rotation[axis]);
    [result[a], result[b]] = [f32(cosine * result[a] - sine * result[b]), f32(sine * result[a] + cosine * result[b])];
  }
  return inverse ? result.map((value, axis) => f32(value / scale[axis])) : result.map((value, axis) => f32(value + location[axis]));
}

function trianglesFor(mesh, index) {
  const triangles = [];
  for (const faceIds of mesh.faces.values()) {
    const face = faceIds.map(id => index.get(id));
    if (face.some(value => value === undefined)) continue;
    if (face.length === 3) triangles.push({ faceIds, rows: face.slice(), triangleIds: faceIds.slice() });
    else if (face.length === 4) {
      // Blender's BVH corner triangles use the 0-2 diagonal for these planar cages.
      triangles.push({ faceIds, rows: [face[0], face[1], face[2]], triangleIds: [faceIds[0], faceIds[1], faceIds[2]] });
      triangles.push({ faceIds, rows: [face[0], face[2], face[3]], triangleIds: [faceIds[0], faceIds[2], faceIds[3]] });
    } else {
      for (let corner = 1; corner + 1 < face.length; corner++) {
        triangles.push({ faceIds, rows: [face[0], face[corner], face[corner + 1]], triangleIds: [faceIds[0], faceIds[corner], faceIds[corner + 1]] });
      }
    }
  }
  return triangles;
}

function rayTriangle(origin, direction, a, b, c, maximum) {
  const edge1 = sub(b, a), edge2 = sub(c, a);
  const p = [direction[1] * edge2[2] - direction[2] * edge2[1],
    direction[2] * edge2[0] - direction[0] * edge2[2], direction[0] * edge2[1] - direction[1] * edge2[0]];
  const determinant = dot(edge1, p);
  if (Math.abs(determinant) < 1e-8) return null;
  const inverse = 1 / determinant;
  const tvec = sub(origin, a);
  const u = dot(tvec, p) * inverse;
  if (u < -1e-7 || u > 1 + 1e-7) return null;
  const q = [tvec[1] * edge1[2] - tvec[2] * edge1[1],
    tvec[2] * edge1[0] - tvec[0] * edge1[2], tvec[0] * edge1[1] - tvec[1] * edge1[0]];
  const v = dot(direction, q) * inverse;
  if (v < -1e-7 || u + v > 1 + 1e-7) return null;
  const t = dot(edge2, q) * inverse;
  if (t < 1e-7 || t > maximum + 1e-7) return null;
  return { t, bary: [1 - u - v, u, v] };
}

function faceWeights(point, faceIds, positions, triangleRows, hitBary) {
  if (faceIds.length === 3) return hitBary;
  // Blender interpolates on the cage polygon itself; mean-value polygon weights
  // are used only for this face hit, while the volumetric bind is solved below.
  const points = faceIds.map(id => positions.get(id));
  const center = points.reduce((sum, value) => add(sum, value), [0, 0, 0]).map(value => f32(value / points.length));
  const normalRaw = points.reduce((normal, value, index) => {
    const next = points[(index + 1) % points.length];
    return [f32(normal[0] + value[1] * next[2] - value[2] * next[1]),
      f32(normal[1] + value[2] * next[0] - value[0] * next[2]),
      f32(normal[2] + value[0] * next[1] - value[1] * next[0])];
  }, [0, 0, 0]);
  const normalLength = length(normalRaw);
  if (!(normalLength > 1e-12)) return faceIds.map((_, index) => triangleRows.includes(index) ? hitBary[triangleRows.indexOf(index)] ?? 0 : 0);
  const normal = normalRaw.map(value => value / normalLength);
  let tangent = sub(points[1], points[0]);
  tangent = sub(tangent, mul(normal, dot(tangent, normal)));
  const tangentLength = length(tangent);
  if (!(tangentLength > 1e-12)) return faceIds.map(() => 1 / faceIds.length);
  tangent = tangent.map(value => f32(value / tangentLength));
  const bitangent = [normal[1] * tangent[2] - normal[2] * tangent[1], normal[2] * tangent[0] - normal[0] * tangent[2], normal[0] * tangent[1] - normal[1] * tangent[0]];
  const to2 = value => { const delta = sub(value, points[0]); return [dot(delta, tangent), dot(delta, bitangent)]; };
  const q = to2(point), ring = points.map(to2);
  const distances = ring.map(value => Math.hypot(value[0] - q[0], value[1] - q[1]));
  for (let i = 0; i < ring.length; i++) if (distances[i] < 1e-7) return ring.map((_, j) => i === j ? 1 : 0);
  const tangents = ring.map((value, i) => {
    const next = ring[(i + 1) % ring.length];
    const a = [value[0] - q[0], value[1] - q[1]], b = [next[0] - q[0], next[1] - q[1]];
    const denominator = distances[i] * distances[(i + 1) % ring.length] + a[0] * b[0] + a[1] * b[1];
    return denominator ? (a[0] * b[1] - a[1] * b[0]) / denominator : 0;
  });
  const weights = ring.map((_, i) => (tangents[i] + tangents[(i + ring.length - 1) % ring.length]) / distances[i]);
  const total = weights.reduce((sum, value) => sum + value, 0);
  return Math.abs(total) > 1e-12 ? weights.map(value => f32(value / total)) : faceIds.map(() => 1 / faceIds.length);
}

function gridIndex(x, y, z, size) { return (x * size + y) * size + z; }

function dynamicCellIncluded(x, y, z, size) {
  // Blender's precision+2 dynamic grid keeps the one-cell inner pad away from its eight empty corners,
  // plus a single outer face pad where the other two coordinates lie in the solved core.
  const coords = [x, y, z];
  const outerAxes = coords.filter(value => value === 0 || value === size - 1).length;
  if (outerAxes === 0) {
    return coords.every(value => value >= 1 && value < size - 1) &&
      coords.some(value => value >= 2 && value < size - 2);
  }
  return outerAxes === 1 && coords.filter(value => value !== 0 && value !== size - 1)
    .every(value => value >= 2 && value < size - 2);
}

function solveLinearSystem(diagonal, links, right) {
  // EIG assembles the row-normalized matrix with Float32 coefficients, then solves it in double precision.
  // BiCGSTAB keeps the same system and double solve precision without materializing SparseLU's fill-in.
  const count = right.length;
  const multiply = input => {
    const output = new Float64Array(count);
    for (let row = 0; row < count; row++) {
      let value = diagonal[row] * input[row];
      for (const [column, coefficient] of links[row]) value += coefficient * input[column];
      output[row] = value;
    }
    return output;
  };
  const solution = new Float64Array(count);
  const residual = Float64Array.from(right);
  const shadow = Float64Array.from(right);
  const direction = new Float64Array(count), product = new Float64Array(count);
  const intermediate = new Float64Array(count), secondProduct = new Float64Array(count);
  let rhoPrevious = 1, alpha = 1, omega = 1;
  let residualSquared = residual.reduce((sum, value) => sum + value * value, 0);
  const target = Math.max(1e-28, residualSquared * 1e-24);
  if (residualSquared === 0) return solution;
  for (let iteration = 0; iteration < Math.min(12000, Math.max(128, count * 2)); iteration++) {
    const rho = shadow.reduce((sum, value, row) => sum + value * residual[row], 0);
    if (!rho || !Number.isFinite(rho)) break;
    const beta = iteration === 0 ? 0 : (rho / rhoPrevious) * (alpha / omega);
    for (let row = 0; row < count; row++) direction[row] = residual[row] + beta * (direction[row] - omega * product[row]);
    product.set(multiply(direction));
    const denominator = shadow.reduce((sum, value, row) => sum + value * product[row], 0);
    if (!denominator || !Number.isFinite(denominator)) break;
    alpha = rho / denominator;
    for (let row = 0; row < count; row++) intermediate[row] = residual[row] - alpha * product[row];
    const intermediateSquared = intermediate.reduce((sum, value) => sum + value * value, 0);
    if (intermediateSquared <= target) {
      for (let row = 0; row < count; row++) solution[row] += alpha * direction[row];
      break;
    }
    secondProduct.set(multiply(intermediate));
    const productSquared = secondProduct.reduce((sum, value) => sum + value * value, 0);
    if (!(productSquared > 0)) break;
    omega = secondProduct.reduce((sum, value, row) => sum + value * intermediate[row], 0) / productSquared;
    if (!omega || !Number.isFinite(omega)) break;
    for (let row = 0; row < count; row++) {
      solution[row] += alpha * direction[row] + omega * intermediate[row];
      residual[row] = intermediate[row] - omega * secondProduct[row];
    }
    residualSquared = residual.reduce((sum, value) => sum + value * value, 0);
    if (residualSquared <= target) break;
    rhoPrevious = rho;
  }
  return solution;
}

function meshInside(point, triangles, cagePositions, axis = 0) {
  const high = Math.max(...[...cagePositions.values()].map(value => value[axis])) + 10;
  const direction = [0, 0, 0]; direction[axis] = 1;
  const hits = [];
  for (const triangle of triangles) {
    const [a, b, c] = triangle.triangleIds.map(id => cagePositions.get(id));
    const hit = rayTriangle(point, direction, a, b, c, high - point[axis]);
    if (hit && !hits.some(value => Math.abs(value - hit.t) < 1e-6)) hits.push(hit.t);
  }
  return hits.length % 2 === 1;
}

function harmonicGrid(cage, cagePositions, precision, { includeExterior = false } = {}) {
  const resolution = 2 ** precision;
  const size = resolution + 2;
  const ids = [...cage.verts.keys()];
  const idToRow = new Map(ids.map((id, row) => [id, row]));
  const faces = [...cage.faces.values()];
  const triangles = trianglesFor(cage, idToRow);
  const low = [0, 1, 2].map(axis => Math.min(...[...cagePositions.values()].map(point => point[axis])));
  const high = [0, 1, 2].map(axis => Math.max(...[...cagePositions.values()].map(point => point[axis])));
  const extent = Math.max(...high.map((value, axis) => value - low[axis]));
  if (!(extent > 0)) throw new RangeError('Mesh Deform cage has no volume');
  const padding = extent * 0.5;
  const overscan = 2.1 * extent / (resolution - 2);
  const center = high.map((value, axis) => f32((value + low[axis]) * 0.5));
  const gridMin = center.map(value => f32(value - padding - overscan));
  const step = [0, 1, 2].map(axis => f32((2 * padding + 2 * overscan) / size));
  const pointAt = (x, y, z) => [0, 1, 2].map(axis => f32(gridMin[axis] + [x, y, z][axis] * step[axis] + step[axis] * 0.5));
  const total = size ** 3;
  const isects = Array.from({ length: total }, () => Array(6).fill(null));
  const directions = [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0]];
  const opposite = [1, 0, 3, 2, 5, 4];

  for (let x = 0; x < size; x++) for (let y = 0; y < size; y++) for (let z = 0; z < size; z++) {
    const index = gridIndex(x, y, z, size), origin = pointAt(x, y, z);
    for (let directionIndex = 0; directionIndex < 6; directionIndex++) {
      const direction = directions[directionIndex];
      const axis = direction.findIndex(value => value !== 0), sign = direction[axis];
      const ray = [0, 0, 0]; ray[axis] = sign * step[axis];
      let nearest = null;
      for (const triangle of triangles) {
        const [a, b, c] = triangle.rows.map(row => cagePositions.get(ids[row]));
        const hit = rayTriangle(origin, ray, a, b, c, 1);
        if (!hit || (nearest && hit.t >= nearest.t)) continue;
        const face = faces.find(row => row.length === triangle.faceIds.length && row.every((id, i) => id === triangle.faceIds[i]));
        if (!face) continue;
        const hitPoint = add(origin, mul(ray, hit.t));
        const weights = faceWeights(hitPoint, triangle.faceIds, cagePositions, triangle.rows.map(row => triangle.faceIds.indexOf(ids[row])), hit.bary);
        nearest = { t: hit.t, distance: f32(Math.max(1e-7, hit.t * Math.abs(step[axis]))), faceIds: triangle.faceIds, weights };
      }
      isects[index][directionIndex] = nearest;
    }
  }

  const exterior = new Uint8Array(total);
  const queue = [0]; exterior[0] = 1;
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head], z = index % size, y = Math.floor(index / size) % size, x = Math.floor(index / (size * size));
    for (let directionIndex = 0; directionIndex < 6; directionIndex++) {
      const [dx, dy, dz] = directions[directionIndex], nx = x + dx, ny = y + dy, nz = z + dz;
      if (nx < 0 || nx >= size || ny < 0 || ny >= size || nz < 0 || nz >= size) continue;
      const next = gridIndex(nx, ny, nz, size);
      if (exterior[next] || isects[index][directionIndex] || isects[next][opposite[directionIndex]]) continue;
      exterior[next] = 1; queue.push(next);
    }
  }

  const nodes = [], gridToNode = new Int32Array(total); gridToNode.fill(-1);
  for (let index = 0; index < total; index++) {
    if (!exterior[index]) {
      gridToNode[index] = nodes.length;
      nodes.push(index);
    }
  }
  const values = Array.from({ length: ids.length }, () => new Float32Array(total));
  const links = Array.from({ length: nodes.length }, () => []);
  const diagonal = new Float64Array(nodes.length);
  const boundaryRows = Array.from({ length: nodes.length }, () => []);
  const edgeWeights = [2, 2, 1, 1, 0, 0].map(axis => f32(1 / step[axis]));
  for (let row = 0; row < nodes.length; row++) {
    const index = nodes[row], z = index % size, y = Math.floor(index / size) % size, x = Math.floor(index / (size * size));
    const coords = [x, y, z];
    const records = [];
    let weightSum = 0;
    for (let directionIndex = 0; directionIndex < 6; directionIndex++) {
      const hit = isects[index][directionIndex];
      const [dx, dy, dz] = directions[directionIndex];
      const nx = coords[0] + dx, ny = coords[1] + dy, nz = coords[2] + dz;
      const hasNeighbor = nx >= 0 && nx < size && ny >= 0 && ny < size && nz >= 0 && nz < size;
      if (includeExterior && !hit && !hasNeighbor) continue;
      const weight = hit ? f32(1 / hit.distance) : edgeWeights[directionIndex];
      records.push({ directionIndex, hit, weight, nx, ny, nz }); weightSum = f32(weightSum + weight);
    }
    if (!(weightSum > 0)) continue;
    diagonal[row] = 1;
    for (const record of records) {
      const weight = record.weight;
      if (record.hit) {
        for (let corner = 0; corner < record.hit.faceIds.length; corner++) {
          const cageRow = idToRow.get(record.hit.faceIds[corner]);
          const value = record.hit.weights[corner] ?? 0;
          if (value) boundaryRows[row].push([cageRow, f32(f32(weight / weightSum) * value)]);
        }
        continue;
      }
      if (record.nx < 0 || record.nx >= size || record.ny < 0 || record.ny >= size || record.nz < 0 || record.nz >= size) continue;
      const neighborIndex = gridIndex(record.nx, record.ny, record.nz, size);
      const neighbor = gridToNode[neighborIndex];
      if (neighbor >= 0) links[row].push([neighbor, f32(-weight / weightSum)]);
    }
  }

  for (let cageRow = 0; cageRow < ids.length; cageRow++) {
    const right = new Float64Array(nodes.length);
    for (let row = 0; row < nodes.length; row++) {
      let value = 0;
      for (const [column, coefficient] of boundaryRows[row]) if (column === cageRow) value += coefficient;
      right[row] = value;
    }
    const solution = solveLinearSystem(diagonal, links, right);
    for (let row = 0; row < nodes.length; row++) values[cageRow][nodes[row]] = f32(solution[row]);
  }
  if (includeExterior) {
    const hasWeights = index => values.some(row => row[index] !== 0);
    for (let nativeIndex = 0; nativeIndex < total; nativeIndex++) {
      const x = nativeIndex % size, y = Math.floor(nativeIndex / size) % size, z = Math.floor(nativeIndex / (size * size));
      if (!dynamicCellIncluded(x, y, z, size)) continue;
      const index = gridIndex(x, y, z, size);
      if (!exterior[index]) continue;
      const hits = isects[index].filter(Boolean);
      if (!hits.length) continue;
      for (const hit of hits) {
        for (let corner = 0; corner < hit.faceIds.length; corner++) {
          const row = idToRow.get(hit.faceIds[corner]);
          values[row][index] = f32(values[row][index] + (hit.weights[corner] ?? 0) / hits.length);
        }
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let nativeIndex = 0; nativeIndex < total; nativeIndex++) {
        const x = nativeIndex % size, y = Math.floor(nativeIndex / size) % size, z = Math.floor(nativeIndex / (size * size));
        if (!dynamicCellIncluded(x, y, z, size) || [x, y, z].some(value => value === 0 || value === size - 1)) continue;
        const index = gridIndex(x, y, z, size);
        if (!exterior[index] || hasWeights(index)) continue;
        const coords = [x, y, z], candidates = [];
        for (let axis = 0; axis < 3; axis++) {
          if (coords[axis] !== 1 && coords[axis] !== size - 2) continue;
          const sourceCoords = coords.slice();
          sourceCoords[axis] = coords[axis] === 1 ? 2 : size - 3;
          const source = gridIndex(...sourceCoords, size);
          if (hasWeights(source)) candidates.push(source);
        }
        if (!candidates.length) continue;
        for (let cageRow = 0; cageRow < ids.length; cageRow++) {
          let sum = 0;
          for (const source of candidates) sum += values[cageRow][source];
          values[cageRow][index] = f32(sum / candidates.length);
        }
      }
    }
    for (let nativeIndex = 0; nativeIndex < total; nativeIndex++) {
      const x = nativeIndex % size, y = Math.floor(nativeIndex / size) % size, z = Math.floor(nativeIndex / (size * size));
      const coords = [x, y, z], outerAxis = coords.findIndex(value => value === 0 || value === size - 1);
      if (outerAxis < 0 || !dynamicCellIncluded(x, y, z, size)) continue;
      const sourceCoords = coords.slice();
      sourceCoords[outerAxis] = sourceCoords[outerAxis] === 0 ? 1 : size - 2;
      const source = gridIndex(...sourceCoords, size), index = gridIndex(x, y, z, size);
      if (hasWeights(source)) for (let cageRow = 0; cageRow < ids.length; cageRow++) values[cageRow][index] = values[cageRow][source];
    }
  }
  const totals = new Float32Array(total);
  for (let index = 0; index < total; index++) {
    let sum = 0;
    for (const row of values) sum = f32(sum + row[index]);
    totals[index] = sum;
  }
  return { size, ids, idToRow, gridMin, step, triangles, cagePositions, values, totals };
}

function compactDynamicGrid(grid) {
  const { size, values, totals } = grid;
  const compactValues = values.map(() => new Float32Array(size ** 3));
  const cells = [], influences = [];
  for (let nativeIndex = 0; nativeIndex < size ** 3; nativeIndex++) {
    const x = nativeIndex % size, y = Math.floor(nativeIndex / size) % size, z = Math.floor(nativeIndex / (size * size));
    if (!dynamicCellIncluded(x, y, z, size)) continue;
    const index = gridIndex(x, y, z, size);
    const retained = [];
    let sum = 0;
    for (let cageRow = values.length - 1; cageRow >= 0; cageRow--) {
      const value = values[cageRow][index];
      if (value < MESHDEFORM_MIN_INFLUENCE) continue;
      retained.push([cageRow, value]);
      sum += value;
    }
    if (!(sum > 0)) continue;
    const offset = influences.length;
    for (const [cageRow, value] of retained) {
      const normalized = f32(value / sum);
      influences.push([cageRow, normalized]);
      compactValues[cageRow][index] = normalized;
    }
    cells.push([nativeIndex, offset, retained.length]);
  }
  const compactTotals = new Float32Array(size ** 3);
  for (let index = 0; index < compactTotals.length; index++) {
    let sum = 0;
    for (const row of compactValues) sum = f32(sum + row[index]);
    compactTotals[index] = sum;
  }
  return { ...grid, values: compactValues, totals: compactTotals, cells, influences };
}

function sampleGrid(grid, point) {
  const { size, gridMin, step, values, totals } = grid;
  const coords = point.map((value, axis) => f32(f32(f32(value - gridMin[axis]) - f32(step[axis] * 0.5)) / step[axis]));
  const lower = coords.map(value => Math.max(0, Math.min(size - 1, Math.trunc(value))));
  const fraction = coords.map(value => f32(value - Math.trunc(value)));
  const upper = lower.map((value, axis) => Math.max(0, Math.min(size - 1, value + 1)));
  const result = new Float32Array(grid.ids.length);
  let total = 0;
  for (let mask = 0; mask < 8; mask++) {
    const x = mask & 1 ? upper[0] : lower[0], y = mask & 2 ? upper[1] : lower[1], z = mask & 4 ? upper[2] : lower[2];
    const weight = f32(f32(mask & 1 ? fraction[0] : f32(1 - fraction[0])) *
      f32(mask & 2 ? fraction[1] : f32(1 - fraction[1])) * f32(mask & 4 ? fraction[2] : f32(1 - fraction[2])));
    const index = gridIndex(x, y, z, size);
    for (let cageRow = 0; cageRow < result.length; cageRow++) result[cageRow] = f32(result[cageRow] + f32(values[cageRow][index] * weight));
    total = f32(total + f32(totals[index] * weight));
  }
  if (total > 1e-20) for (let row = 0; row < result.length; row++) result[row] = f32(result[row] / total);
  return Array.from(result);
}

export function bindMeshDeform(mesh, cage, settings = {}) {
  const { precision, use_dynamic_bind } = { ...meshDeformDefaults, ...settings };
  if (!Number.isInteger(precision) || precision < 3 || precision > 6 || typeof use_dynamic_bind !== 'boolean') {
    throw new RangeError('Invalid Mesh Deform bind settings');
  }
  const cageIds = [...cage.verts.keys()];
  const cagePositions = new Map(cageIds.map(id => [id, Array.from(cage.verts.get(id), f32)]));
  const grid = harmonicGrid(cage, cagePositions, precision, { includeExterior: use_dynamic_bind });
  const sourceIds = [...mesh.verts.keys()];
  const bindCageWorld = cageIds.map(id => transformPoint(Array.from(cage.verts.get(id)), cage.transform));
  const sourceToCage = point => transformPoint(transformPoint(point, mesh.transform), cage.transform, true);
  const weights = sourceIds.map(id => {
    const point = sourceToCage(Array.from(mesh.verts.get(id)));
    return meshInside(point, grid.triangles, cagePositions) ? sampleGrid(grid, point) : Array(cageIds.length).fill(0);
  });
  const dynamicGrid = use_dynamic_bind ? compactDynamicGrid(grid) : null;
  const dynamicVerts = use_dynamic_bind ? sourceIds.map(id => {
    const point = sourceToCage(Array.from(mesh.verts.get(id)));
    return Number(meshInside(point, grid.triangles, cagePositions));
  }) : null;
  return {
    version: 1,
    precision,
    use_dynamic_bind,
    sourceIds,
    cageIds,
    bind_cage_world: bindCageWorld,
    weights,
    dynamic_data: use_dynamic_bind ? {
      grid: dynamicGrid,
      cagePositions,
      cells: dynamicGrid.cells,
      influences: dynamicGrid.influences,
      verts: dynamicVerts,
    } : null,
  };
}

export function evaluateMeshDeform(mesh, settings = {}) {
  const { object, vertex_group, invert_vertex_group, is_bound, bind_data, targets } = { ...meshDeformDefaults, ...settings };
  if (typeof invert_vertex_group !== 'boolean' || typeof is_bound !== 'boolean') throw new RangeError('Invalid Mesh Deform settings');
  if (!is_bound || !bind_data || object == null || !mesh.verts.size) return mesh;
  const cageObject = targets?.find(item => item.name === object);
  const cage = cageObject?.mesh;
  if (!cage) throw new RangeError('Missing Mesh Deform cage: ' + object);
  const result = cloneMesh(mesh);
  const sourceRows = new Map(bind_data.sourceIds.map((id, row) => [id, row]));
  const cageRows = new Map(bind_data.cageIds.map((id, row) => [id, row]));
  for (const [id, input] of mesh.verts) {
    const row = sourceRows.get(id);
    let weights = row === undefined ? null : bind_data.weights[row];
    if (bind_data.use_dynamic_bind && bind_data.dynamic_data) {
      // Blender's dynamic bind resamples the harmonic field from the input
      // coordinates arriving from deformers earlier in the stack. This also
      // permits those deformers to add source vertices without stale weights.
      const point = transformPoint(transformPoint(Array.from(input), mesh.transform), cageObject.transform ?? cage.transform, true);
      const { grid, cagePositions } = bind_data.dynamic_data;
      weights = meshInside(point, grid.triangles, cagePositions) ? sampleGrid(grid, point) : Array(bind_data.cageIds.length).fill(0);
    }
    if (!weights) continue;
    let worldDelta = [0, 0, 0];
    for (const [cageId, point] of cage.verts) {
      const cageRow = cageRows.get(cageId), influence = weights[cageRow] ?? 0;
      if (bind_data.bind_cage_world?.[cageRow]) {
        const targetWorld = transformPoint(Array.from(point), cageObject.transform ?? cage.transform);
        worldDelta = add(worldDelta, mul(sub(targetWorld, bind_data.bind_cage_world[cageRow]), influence));
      } else {
        worldDelta = add(worldDelta, mul(Array.from(point), influence));
      }
    }
    const sourceLocalDelta = bind_data.bind_cage_world?.length
      ? transformPoint(worldDelta, { ...mesh.transform, location: [0, 0, 0] }, true)
      : transformPoint(transformPoint(worldDelta, cageObject.transform ?? cage.transform), mesh.transform, true);
    const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    const original = Array.from(input);
    result.verts.set(id, new Float64Array(original.map((value, axis) => f32(value + f32(sourceLocalDelta[axis] * influence)))));
  }
  return result;
}
