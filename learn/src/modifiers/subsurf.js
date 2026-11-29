import { Mesh } from '../mesh.js';
import { faceCenter } from '../ops/geometry.js';

export const subsurfDefaults = Object.freeze({ levels: 1, use_limit_surface: true, boundary_smooth: 'ALL' });

function faceCenters(mesh) {
  return new Map(Array.from(mesh.faces.keys(), id => [id, faceCenter(mesh, id)]));
}

function* cornerPositions(mesh, centers, preserveCorners, project) {
  for (const [id, p] of mesh.verts) {
    const neighbors = [], boundary = [], incident = new Set();
    for (const edge of mesh.vertexEdges.get(id)) {
      const other = mesh.verts.get(mesh.edges.get(edge).find(v => v !== id));
      neighbors.push(other);
      const adjacent = mesh.facesOfEdge(edge);
      if (adjacent.size < 2) boundary.push(other);
      for (const f of adjacent) incident.add(f);
    }
    const n = neighbors.length;
    const sum = (points, axis) => points.reduce((total, point) => total + point[axis], 0);
    let point = p;
    if (boundary.length === 2 && incident.size && !(preserveCorners && incident.size === 1)) {
      const divisor = project ? 6 : 8;
      point = p.map((x, i) => ((divisor - 2) * x + sum(boundary, i)) / divisor);
    } else if (!boundary.length && n) {
      const facePoints = Array.from(incident, f => centers.get(f));
      // On an all-quad refined cage, four times the face-center sum
      // contains every diagonal neighbor once and each edge neighbor twice.
      point = p.map((x, i) => project
        ? ((n * n - n) * x + 2 * sum(neighbors, i) + 4 * sum(facePoints, i)) / (n * (n + 5))
        : (n * (n - 2) * x + sum(neighbors, i) + sum(facePoints, i)) / (n * n));
    }
    yield [id, point];
  }
}

function refine(mesh, preserveCorners) {
  const result = new Mesh();
  const centers = faceCenters(mesh);
  const corners = new Map(), midpoints = new Map();
  for (const [id, point] of cornerPositions(mesh, centers, preserveCorners, false)) {
    corners.set(id, result.addVert(point));
  }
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
      return result.addFace([...quad.slice(start), ...quad.slice(0, start)]);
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

export function evaluateSubsurf(mesh, { levels, use_limit_surface, boundary_smooth }) {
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
  const positions = use_limit_surface
    ? new Map(cornerPositions(refined, faceCenters(refined), preserveCorners, true)) : refined.verts;
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const ids = new Map();
  function vertex(id) {
    ids.set(id, result.addVert(positions.get(id)));
  }
  function edge(a, b) {
    result.addEdge(ids.get(a), ids.get(b));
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
      const child = result.addFace(vertices.map(v => ids.get(v)), mesh.materialIndices.get(id) ?? 0);
      if (mesh.smoothFaces.has(id)) result.smoothFaces.add(child);
    }
  }
  return result;
}
