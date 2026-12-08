import { Mesh } from '../mesh.js';
import { faceCenter } from '../ops/geometry.js';

export const subsurfDefaults = Object.freeze({ levels: 1, use_limit_surface: true, boundary_smooth: 'ALL' });

function faceCenters(mesh) {
  const centers = new Map();
  for (const id of mesh.faces.keys()) centers.set(id, faceCenter(mesh, id));
  return centers;
}

function forEachCornerPosition(mesh, centers, preserveCorners, project, emit) {
  const incident = new Set();
  const point = [0, 0, 0];
  const faceSum = [0, 0, 0];
  for (const [id, p] of mesh.verts) {
    incident.clear();
    const edges = mesh.vertexEdges.get(id);
    let nx = 0, ny = 0, nz = 0, bx = 0, by = 0, bz = 0, boundaryCount = 0;
    for (const edge of edges) {
      const [a, b] = mesh.edges.get(edge);
      const other = mesh.verts.get(a === id ? b : a);
      nx += other[0]; ny += other[1]; nz += other[2];
      const adjacent = mesh.facesOfEdge(edge);
      if (adjacent.size < 2) {
        boundaryCount++;
        bx += other[0]; by += other[1]; bz += other[2];
      }
      for (const f of adjacent) incident.add(f);
    }
    const n = edges.size;
    if (boundaryCount === 2 && incident.size && !(preserveCorners && incident.size === 1)) {
      const divisor = project ? 6 : 8;
      point[0] = ((divisor - 2) * p[0] + bx) / divisor;
      point[1] = ((divisor - 2) * p[1] + by) / divisor;
      point[2] = ((divisor - 2) * p[2] + bz) / divisor;
      emit(id, point);
    } else if (!boundaryCount && n) {
      faceSum.fill(0);
      for (const id of incident) {
        const center = centers.get(id);
        faceSum[0] += center[0]; faceSum[1] += center[1]; faceSum[2] += center[2];
      }
      const neighborSum = [nx, ny, nz];
      // On an all-quad refined cage, four times the face-center sum
      // contains every diagonal neighbor once and each edge neighbor twice.
      for (let axis = 0; axis < 3; axis++) {
        point[axis] = project
          ? ((n * n - n) * p[axis] + 2 * neighborSum[axis] + 4 * faceSum[axis]) / (n * (n + 5))
          : (n * (n - 2) * p[axis] + neighborSum[axis] + faceSum[axis]) / (n * n);
      }
      emit(id, point);
    } else emit(id, p);
  }
}

function vertexCountAfterRefine(mesh) {
  return mesh.verts.size + mesh.edges.size + mesh.faces.size;
}

function refine(mesh, preserveCorners) {
  const result = new Mesh({ vertexCapacity: vertexCountAfterRefine(mesh) });
  const centers = faceCenters(mesh);
  const corners = new Map(), midpoints = new Map();
  forEachCornerPosition(mesh, centers, preserveCorners, false, (id, point) => {
    corners.set(id, result.addVert(point));
  });
  for (const [id, [a, b]] of mesh.edges) {
    const points = [mesh.verts.get(a), mesh.verts.get(b)];
    const adjacent = mesh.facesOfEdge(id);
    if (adjacent.size === 2) for (const f of adjacent) points.push(centers.get(f));
    midpoints.set(id, result.addVert([0, 1, 2].map(i =>
      points.reduce((s, p) => s + p[i], 0) / points.length)));
    if (!adjacent.size) {
      result.addEdge(corners.get(a), midpoints.get(id));
      result.addEdge(midpoints.get(id), corners.get(b));
    }
  }
  const children = new Map();
  for (const [id, cycle] of mesh.faces) {
    const center = result.addVert(centers.get(id));
    const edges = cycle.map((v, i) => midpoints.get(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length])));
    children.set(id, cycle.map((v, i) => {
      const quad = [corners.get(v), edges[i], center, edges.at(i - 1)];
      // Preserve the parent quad's grid orientation and tessellation diagonal.
      const start = cycle.length === 4 ? (4 - i) % 4 : 0;
      return result.addFaceGenerated([quad[start], quad[(start + 1) % 4], quad[(start + 2) % 4], quad[(start + 3) % 4]]);
    }));
  }
  return { mesh: result, corners, midpoints, children };
}

// The refinement tree supplies positions and oriented leaf quads. Blender indexes
// that same surface in grids rooted at the original faces, independently of the
// order in which the children were created.
function faceGrid(face, depth, steps) {
  const size = 2 ** (steps.length - depth);
  const rows = Array.from({ length: size + 1 }, () => new Array(size + 1));
  function fill(id, level, x, y, span) {
    if (span === 1) {
      const [a, b, c, d] = steps.at(-1).mesh.faces.get(id);
      rows[y][x] = a;
      rows[y][x + 1] = b;
      rows[y + 1][x + 1] = c;
      rows[y + 1][x] = d;
      return;
    }
    const half = span / 2;
    const [a, b, c, d] = steps[level].children.get(id);
    fill(a, level + 1, x, y, half);
    fill(b, level + 1, x + half, y, half);
    fill(c, level + 1, x + half, y + half, half);
    fill(d, level + 1, x, y + half, half);
  }
  fill(face, depth, 0, 0, size);
  return rows;
}

function emitFace(grids, vertex, edge, face) {
  const quad = grids.length === 1;
  const size = grids[0].length - 1;
  // Ptex patches own their right column. Their top row belongs to the
  // previous patch's right column, with the center shared by all patches.
  const width = quad ? size - 1 : size;
  const height = size - 1;
  function cell(g, x, y) {
    face([g[y][x], g[y][x + 1], g[y + 1][x + 1], g[y + 1][x]]);
  }
  if (!quad) vertex(grids[0][size][size]);
  for (const g of grids) {
    for (let y = 1; y <= height; y++) {
      for (let x = 1; x <= width; x++) vertex(g[y][x]);
    }
  }
  for (const g of grids) {
    for (let y = 1; y <= height; y++) {
      for (let x = 1; x < width; x++) edge(g[y][x], g[y][x + 1]);
      if (y === height) continue;
      for (let x = 1; x <= width; x++) edge(g[y][x], g[y + 1][x]);
      for (let x = 1; x < width; x++) cell(g, x, y);
    }
  }
  if (quad) {
    const g = grids[0];
    // Walk each side from its coarse corner, retaining the grid's corner
    // start even on the two sides traversed in decreasing coordinate order.
    for (let x = 1; x < size; x++) edge(g[0][x], g[1][x]);
    for (let y = 1; y < size; y++) edge(g[y][size], g[y][size - 1]);
    for (let x = size - 1; x > 0; x--) edge(g[size][x], g[size - 1][x]);
    for (let y = size - 1; y > 0; y--) edge(g[y][0], g[y][1]);
    for (let x = 0; x < size; x++) cell(g, x, 0);
    for (let y = 1; y < size; y++) cell(g, size - 1, y);
    for (let x = size - 2; x >= 0; x--) cell(g, x, size - 1);
    for (let y = size - 2; y > 0; y--) cell(g, 0, y);
    return;
  }
  // Connect successive patches, then close the fan around the center.
  for (let i = 0; i < grids.length; i++) {
    const next = grids[(i + 1) % grids.length];
    for (let x = 1; x < size; x++) edge(next[size][x], next[size - 1][x]);
    for (let x = 1; x < size - 1; x++) cell(next, x, size - 1);
  }
  for (const g of grids) {
    if (size > 1) {
      edge(g[size][size], g[size - 1][size]);
      cell(g, size - 1, size - 1);
    }
  }
  for (const g of grids) {
    for (let x = 1; x <= size; x++) edge(g[0][x], g[1][x]);
    for (let y = 1; y < size; y++) edge(g[y][0], g[y][1]);
    for (let x = 0; x < size; x++) cell(g, x, 0);
    for (let y = 1; y < size; y++) cell(g, 0, y);
  }
}

export function evaluateSubsurf(mesh, { levels, use_limit_surface, boundary_smooth }, _frame, context = {}) {
  if (!Number.isInteger(levels) || levels < 0 || levels > 6) throw new RangeError('Invalid viewport level');
  if (!levels) return mesh;
  const preserveCorners = boundary_smooth === 'PRESERVE_CORNERS';
  const steps = [];
  let refined = mesh;
  for (let i = 0; i < levels; i++) {
    const step = refine(refined, preserveCorners);
    steps.push(step);
    refined = step.mesh;
  }
  // The leaf graph is only needed to project positions. Keep the ordered
  // faces and coordinates while the separate output graph is built.
  const vertexCapacity = refined.verts.size;
  let positions = refined.verts;
  if (use_limit_surface) {
    const projected = new Float64Array(vertexCapacity * 3);
    forEachCornerPosition(refined, faceCenters(refined), preserveCorners, true, (id, point) => projected.set(point, id * 3));
    positions = projected;
  }
  steps.at(-1).mesh = { faces: refined.faces };
  refined = null;

  const connectivity = context.displayConnectivity ?? 'full';
  const result = new Mesh({ vertexCapacity, connectivity });
  result.object = mesh.object;
  result.transform = mesh.transform;
  const ids = new Map();
  function vertex(id) {
    const point = use_limit_surface ? positions.subarray(id * 3, id * 3 + 3) : positions.get(id);
    ids.set(id, result.addVert(point));
  }
  function edge(a, b) {
    if (connectivity !== 'faces') result.addEdge(ids.get(a), ids.get(b));
  }
  for (let id of mesh.verts.keys()) {
    for (const step of steps) id = step.corners.get(id);
    vertex(id);
  }
  for (const endpoints of mesh.edges.values()) {
    let path = endpoints;
    let parent = mesh;
    for (const step of steps) {
      const split = [step.corners.get(path[0])];
      for (let i = 1; i < path.length; i++) {
        split.push(step.midpoints.get(parent.edgeBetween(path[i - 1], path[i])), step.corners.get(path[i]));
      }
      path = split;
      parent = step.mesh;
    }
    for (const id of path.slice(1, -1)) vertex(id);
    for (let i = 1; i < path.length; i++) edge(path[i - 1], path[i]);
  }
  for (const [id, cycle] of mesh.faces) {
    const grids = cycle.length === 4 ? [faceGrid(id, 0, steps)]
      : steps[0].children.get(id).map(child => faceGrid(child, 1, steps));
    const faces = [];
    emitFace(grids, vertex, edge, vertices => faces.push(vertices));
    for (const vertices of faces) {
      const child = result.addFaceGenerated(vertices.map(v => ids.get(v)), mesh.materialIndices.get(id) ?? 0);
      if (mesh.smoothFaces.has(id)) result.smoothFaces.add(child);
    }
  }
  return result;
}
