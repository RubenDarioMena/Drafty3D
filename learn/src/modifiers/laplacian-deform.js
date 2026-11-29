import { vertexGroupInfluence } from './influence.js';

export const laplacianDeformDefaults = Object.freeze({
  vertex_group: '',
  iterations: 1,
  is_bind: false,
  bind_data: null,
});

const FLT_EPSILON = 1.1920928955078125e-7;
const f32 = Math.fround;
const vec = value => [f32(value[0]), f32(value[1]), f32(value[2])];
const add = (a, b) => [f32(a[0] + b[0]), f32(a[1] + b[1]), f32(a[2] + b[2])];
const sub = (a, b) => [f32(a[0] - b[0]), f32(a[1] - b[1]), f32(a[2] - b[2])];
const scale = (a, value) => [f32(a[0] * value), f32(a[1] * value), f32(a[2] * value)];
const dot = (a, b) => f32(f32(f32(a[0] * b[0]) + f32(a[1] * b[1])) + f32(a[2] * b[2]));
const cross = (a, b) => [
  f32(f32(a[1] * b[2]) - f32(a[2] * b[1])),
  f32(f32(a[2] * b[0]) - f32(a[0] * b[2])),
  f32(f32(a[0] * b[1]) - f32(a[1] * b[0])),
];

function normalize(a) {
  const lengthSquared = dot(a, a);
  if (!(lengthSquared > 0)) return [0, 0, 0];
  const length = f32(Math.sqrt(lengthSquared));
  if (!(length > 0)) return [0, 0, 0];
  return [f32(a[0] / length), f32(a[1] / length), f32(a[2] / length)];
}

const cloneMesh = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));

function indexedTopology(mesh) {
  const ids = [...mesh.verts.keys()];
  const index = new Map(ids.map((id, row) => [id, row]));
  const neighbors = ids.map(() => []);
  for (const [a, b] of mesh.edges.values()) {
    const i = index.get(a), j = index.get(b);
    if (i !== undefined && j !== undefined) {
      neighbors[i].push(j);
      neighbors[j].push(i);
    }
  }
  return { ids, index, neighbors };
}

function triangulateFace(face) {
  if (face.length === 3) return [[face[0], face[1], face[2]]];
  if (face.length === 4) return [[face[0], face[1], face[2]], [face[0], face[2], face[3]]];
  return [];
}

function meshTriangles(mesh, index, rest) {
  const triangles = [];
  for (const face of mesh.faces.values()) {
    const rows = face.map(id => index.get(id));
    if (rows.some(row => row === undefined)) continue;
    const localTriangles = rows.length <= 4 ? triangulateFace(rows) : triangulateNgonFace(rows, rest);
    triangles.push(...localTriangles);
  }
  return triangles;
}

function ngonProjection(face, positions) {
  let normal = [0, 0, 0];
  for (let i = 0; i < face.length; i++) {
    const a = positions[face[i]], b = positions[face[(i + 1) % face.length]];
    normal = add(normal, [
      f32((a[1] - b[1]) * (a[2] + b[2])),
      f32((a[2] - b[2]) * (a[0] + b[0])),
      f32((a[0] - b[0]) * (a[1] + b[1])),
    ]);
  }
  const absolute = normal.map(Math.abs);
  const drop = absolute.indexOf(Math.max(...absolute));
  return face.map(row => {
    const point = positions[row];
    return drop === 0 ? [point[1], point[2]] : drop === 1 ? [point[0], point[2]] : [point[0], point[1]];
  });
}

function orient2(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointInTriangle(point, a, b, c, winding) {
  const epsilon = 1e-12;
  return orient2(a, b, point) * winding >= -epsilon &&
    orient2(b, c, point) * winding >= -epsilon &&
    orient2(c, a, point) * winding >= -epsilon;
}

function triangulateNgonFace(face, positions) {
  const projected = ngonProjection(face, positions);
  const area = projected.reduce((sum, point, i) => {
    const next = projected[(i + 1) % projected.length];
    return sum + point[0] * next[1] - next[0] * point[1];
  }, 0);
  const winding = area < 0 ? -1 : 1;

  const remaining = face.slice();
  const triangles = [];
  let start = 0;
  // Match Blender's polyfill scan: after clipping an ear, resume two corners
  // ahead so symmetric convex ngons peel alternating ears into the interior.
  while (remaining.length > 3) {
    let ear = null;
    for (let offset = 0; offset < remaining.length; offset++) {
      const i = (start + offset) % remaining.length;
      const previous = (i + remaining.length - 1) % remaining.length;
      const next = (i + 1) % remaining.length;
      const a = projected[face.indexOf(remaining[previous])];
      const b = projected[face.indexOf(remaining[i])];
      const c = projected[face.indexOf(remaining[next])];
      if (orient2(a, b, c) * winding <= 1e-12) continue;
      if (remaining.some((row, j) => j !== previous && j !== i && j !== next &&
          pointInTriangle(projected[face.indexOf(row)], a, b, c, winding))) continue;
      ear = { i, triangle: [remaining[previous], remaining[i], remaining[next]] };
      break;
    }
    if (!ear) {
      const i = start;
      ear = { i, triangle: [remaining[(i + remaining.length - 1) % remaining.length], remaining[i], remaining[(i + 1) % remaining.length]] };
    }
    triangles.push(ear.triangle);
    const nextAfterSkipped = (ear.i + 2) % remaining.length;
    remaining.splice(ear.i, 1);
    start = nextAfterSkipped > ear.i ? nextAfterSkipped - 1 : nextAfterSkipped;
  }
  triangles.push(remaining);
  return triangles;
}

function triangleNormal(a, b, c) {
  return normalize(cross(sub(b, a), sub(c, a)));
}

function cotangentAt(a, b, c) {
  const ab = sub(b, a), ac = sub(c, a);
  const area2 = Math.fround(Math.sqrt(dot(cross(ab, ac), cross(ab, ac))));
  if (area2 <= FLT_EPSILON) return 0;
  return f32(dot(ab, ac) / area2);
}

function addMapValue(row, column, value) {
  row.set(column, f32((row.get(column) ?? 0) + value));
}

function buildLaplacian(rest, triangles) {
  const normals = rest.map(() => [0, 0, 0]);
  const differentials = rest.map(() => [0, 0, 0]);
  const rows = rest.map(() => new Map());
  const ringFaces = rest.map(() => []);

  for (const triangle of triangles) {
    const [i0, i1, i2] = triangle;
    const normal = triangleNormal(rest[i0], rest[i1], rest[i2]);
    for (const vertex of triangle) {
      normals[vertex] = add(normals[vertex], normal);
      ringFaces[vertex].push(triangle);
    }
    for (let j = 0; j < 3; j++) {
      const idv1 = triangle[j], idv2 = triangle[(j + 1) % 3], idv3 = triangle[(j + 2) % 3];
      const w2 = cotangentAt(rest[idv3], rest[idv1], rest[idv2]);
      const w3 = cotangentAt(rest[idv2], rest[idv3], rest[idv1]);
      const diagonal = f32(w2 + w3);
      const row = rows[idv1];
      addMapValue(row, idv1, diagonal);
      addMapValue(row, idv2, f32(-w2));
      addMapValue(row, idv3, f32(-w3));
      differentials[idv1] = add(differentials[idv1], scale(rest[idv1], diagonal));
      differentials[idv1] = add(differentials[idv1], scale(rest[idv2], f32(-w2)));
      differentials[idv1] = add(differentials[idv1], scale(rest[idv3], f32(-w3)));
    }
  }
  return { normals: normals.map(normalize), differentials, rows, ringFaces };
}

function makeRestFrames(rest, normals, neighbors, differentials) {
  const unitVerts = rest.map((point, i) => {
    let chosen = -1, minimum = 1e6;
    for (const neighbor of neighbors[i]) {
      const direction = normalize(sub(rest[neighbor], point));
      const alignment = Math.abs(dot(direction, normals[i]));
      if (alignment < minimum) { minimum = alignment; chosen = neighbor; }
    }
    return chosen;
  });
  const frames = rest.map((point, i) => {
    const normal = normals[i];
    const neighbor = unitVerts[i];
    const direction = neighbor < 0 ? [0, 0, 0] : sub(rest[neighbor], point);
    const tangent = normalize(sub(direction, scale(normal, dot(direction, normal))));
    const bitangent = cross(normal, tangent);
    return {
      alpha: dot(normal, differentials[i]),
      beta: dot(tangent, differentials[i]),
      gamma: dot(bitangent, differentials[i]),
    };
  });
  return { unitVerts, frames };
}

function currentNormal(vertex, positions, ringFaces) {
  let normal = [0, 0, 0];
  for (const triangle of ringFaces[vertex]) {
    normal = add(normal, triangleNormal(positions[triangle[0]], positions[triangle[1]], positions[triangle[2]]));
  }
  return normalize(normal);
}

function rotateDifferentialCoordinates(bindData, positions) {
  const { normals, differentials, ringFaces, unitVerts, frames } = bindData;
  return normals.map((_, i) => {
    const currentPoint = positions[i];
    const normal = currentNormal(i, positions, ringFaces);
    const neighbor = unitVerts[i];
    const direction = neighbor < 0 ? [0, 0, 0] : sub(positions[neighbor], currentPoint);
    const tangent = normalize(sub(direction, scale(normal, dot(direction, normal))));
    const bitangent = cross(normal, tangent);
    const { alpha, beta, gamma } = frames[i];
    let rotated = add(add(scale(normal, alpha), scale(tangent, beta)), scale(bitangent, gamma));
    if (!(dot(rotated, rotated) > FLT_EPSILON)) rotated = differentials[i];
    return rotated.slice();
  });
}

function normalEquations(rows, count) {
  const matrix = Array.from({ length: count }, () => new Float64Array(count));
  for (const row of rows) {
    const entries = [...row.entries()];
    for (const [i, a] of entries) {
      for (const [j, b] of entries) matrix[i][j] += a * b;
    }
  }
  return matrix;
}

function factorLU(matrix) {
  const size = matrix.length;
  const lu = matrix.map(row => Float64Array.from(row));
  const permutation = Array.from({ length: size }, (_, i) => i);
  let scaleValue = 0;
  for (let i = 0; i < size; i++) scaleValue = Math.max(scaleValue, Math.abs(lu[i][i]));
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(lu[row][column]) > Math.abs(lu[pivot][column])) pivot = row;
    }
    if (!(Math.abs(lu[pivot][column]) > Math.max(Number.MIN_VALUE, scaleValue * 1e-14))) return null;
    if (pivot !== column) {
      [lu[pivot], lu[column]] = [lu[column], lu[pivot]];
      [permutation[pivot], permutation[column]] = [permutation[column], permutation[pivot]];
    }
    for (let row = column + 1; row < size; row++) {
      lu[row][column] /= lu[column][column];
      for (let j = column + 1; j < size; j++) lu[row][j] -= lu[row][column] * lu[column][j];
    }
  }
  return { lu, permutation };
}

function solveLU(factor, rhs) {
  const { lu, permutation } = factor;
  const size = lu.length;
  const solution = new Float64Array(size);
  for (let row = 0; row < size; row++) solution[row] = rhs[permutation[row]];
  for (let row = 0; row < size; row++) {
    for (let j = 0; j < row; j++) solution[row] -= lu[row][j] * solution[j];
  }
  for (let row = size - 1; row >= 0; row--) {
    for (let j = row + 1; j < size; j++) solution[row] -= lu[row][j] * solution[j];
    solution[row] /= lu[row][row];
  }
  return Array.from(solution);
}

function solveLeastSquares(factor, rows, rhs, count) {
  const right = Array.from({ length: count }, () => new Float64Array(3));
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    for (const [column, coefficient] of rows[rowIndex]) {
      for (let axis = 0; axis < 3; axis++) right[column][axis] += coefficient * rhs[rowIndex][axis];
    }
  }
  const axes = [0, 1, 2].map(axis => solveLU(factor, right.map(row => row[axis])));
  return Array.from({ length: count }, (_, row) => [axes[0][row], axes[1][row], axes[2][row]]);
}

function systemRows(laplacianRows, anchors, count) {
  return laplacianRows.concat(anchors.map(row => new Map([[row, 1]])));
}

function solvePositions(bindData, anchorPositions, laplacianRows = bindData.laplacianRows, initialDifferentials = bindData.differentials) {
  const { rest, anchors } = bindData;
  const rows = systemRows(laplacianRows, anchors, rest.length);
  const factor = factorLU(normalEquations(rows, rest.length));
  if (!factor) return null;
  const initialRhs = initialDifferentials.map(vec).concat(anchorPositions.map(vec));
  let solution = solveLeastSquares(factor, rows, initialRhs, rest.length).map(vec);

  for (let iteration = 0; iteration < bindData.iterations; iteration++) {
    const rhs = rotateDifferentialCoordinates(bindData, solution).concat(anchorPositions.map(vec));
    solution = solveLeastSquares(factor, rows, rhs, rest.length).map(vec);
  }
  return solution;
}

/** Bind Blender's cotangent differential coordinates and rest normal frames. */
export function bindLaplacianDeform(mesh, settings = {}) {
  const { vertex_group = '' } = { ...laplacianDeformDefaults, ...settings };
  const { ids, index, neighbors } = indexedTopology(mesh);
  const rest = ids.map(id => vec(mesh.verts.get(id)));
  const triangles = meshTriangles(mesh, index, rest);
  const laplacian = buildLaplacian(rest, triangles);
  const frames = makeRestFrames(rest, laplacian.normals, neighbors, laplacian.differentials);
  const anchors = ids.map((id, i) => vertexGroupInfluence(mesh, id, vertex_group) > 0 ? i : -1).filter(i => i >= 0);
  return {
    version: 2,
    ids,
    neighbors,
    rest,
    triangles,
    ...laplacian,
    laplacianRows: laplacian.rows,
    ...frames,
    anchors,
    iterations: settings.iterations ?? laplacianDeformDefaults.iterations,
  };
}

export function evaluateLaplacianDeform(mesh, settings = {}) {
  const { iterations, is_bind, bind_data } = { ...laplacianDeformDefaults, ...settings };
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100 || typeof is_bind !== 'boolean') {
    throw new RangeError('Invalid Laplacian Deform settings');
  }
  if (!is_bind || !bind_data || !mesh.verts.size) return mesh;
  const ids = [...mesh.verts.keys()];
  if (!Array.isArray(bind_data.ids) || bind_data.ids.length !== ids.length || ids.some((id, i) => id !== bind_data.ids[i])) return mesh;
  if (!Array.isArray(bind_data.anchors) || bind_data.anchors.length === 0 || !Array.isArray(bind_data.laplacianRows)) return mesh;

  const anchorPositions = bind_data.anchors.map(row => vec(mesh.verts.get(ids[row])));
  const solution = solvePositions({ ...bind_data, iterations }, anchorPositions);
  if (!solution) return mesh;
  const result = cloneMesh(mesh);
  ids.forEach((id, i) => result.verts.set(id, new Float64Array(solution[i])));
  return result;
}
