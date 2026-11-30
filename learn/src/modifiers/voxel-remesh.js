import { Mesh } from '../mesh.js';
import { evaluateTriangulate } from './triangulate.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const length = a => Math.hypot(...a);
const f32 = Math.fround;

function triangleDistanceSquared(point, triangle) {
  const closest = closestPointTriangle(point, triangle.a, triangle.b, triangle.c);
  const delta = sub(point, closest);
  return dot(delta, delta);
}

function triangleDistanceSquaredFloat(point, triangle) {
  return f32(triangleDistanceSquared(point, triangle));
}

function triangleIntersectsVoxel(triangle, x, y, z) {
  const vertices = [triangle.a, triangle.b, triangle.c].map(point => [
    point[0] - x, point[1] - y, point[2] - z,
  ]);
  const edges = [
    sub(vertices[1], vertices[0]),
    sub(vertices[2], vertices[1]),
    sub(vertices[0], vertices[2]),
  ];
  const overlapsAxis = axis => {
    const magnitude = length(axis);
    if (magnitude < 1e-14) return true;
    const projections = vertices.map(vertex => dot(vertex, axis));
    const radius = 0.5 * (Math.abs(axis[0]) + Math.abs(axis[1]) + Math.abs(axis[2]));
    return Math.min(...projections) <= radius && Math.max(...projections) >= -radius;
  };
  for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    if (!overlapsAxis(axis)) return false;
  }
  if (!overlapsAxis(cross(edges[0], edges[1]))) return false;
  for (const edge of edges) {
    if (!overlapsAxis([0, edge[2], -edge[1]])) return false;
    if (!overlapsAxis([-edge[2], 0, edge[0]])) return false;
    if (!overlapsAxis([edge[1], -edge[0], 0])) return false;
  }
  return true;
}

function evalZeroCrossing(p0, p1, value0, value1, isovalue) {
  const unsigned0 = Math.abs(value0 - isovalue);
  const unsigned1 = Math.abs(value1 - isovalue);
  const fraction = unsigned0 / (unsigned0 + unsigned1);
  return p0.map((value, axis) => f32(value + (p1[axis] - value) * fraction));
}

function closestPointTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, mul(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, mul(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, mul(sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6)));
  const inverse = 1 / (va + vb + vc);
  return add(a, add(mul(ab, vb * inverse), mul(ac, vc * inverse)));
}

function windingInside(point, triangles) {
  let angle = 0;
  for (const { a, b, c } of triangles) {
    const u = sub(a, point), v = sub(b, point), w = sub(c, point);
    const lu = length(u), lv = length(v), lw = length(w);
    if (Math.min(lu, lv, lw) < 1e-13) return true;
    const nearest = closestPointTriangle(point, a, b, c);
    if (dot(sub(nearest, point), sub(nearest, point)) < 1e-12) return true;
    const numerator = dot(u, cross(v, w));
    const denominator = lu * lv * lw + dot(u, v) * lw + dot(v, w) * lu + dot(w, u) * lv;
    angle += 2 * Math.atan2(numerator, denominator);
  }
  return Math.abs(angle) > Math.PI * 2;
}

function trianglesFrom(mesh) {
  const triangulated = evaluateTriangulate(mesh, { quad_method: 'FIXED', ngon_method: 'BEAUTY', min_vertices: 3 });
  const triangles = [];
  for (const face of triangulated.faces.values()) {
    const [a, b, c] = face.map(vertex => Array.from(triangulated.verts.get(vertex), f32));
    if (length(cross(sub(b, a), sub(c, a))) > 1e-14) triangles.push({ a, b, c });
  }
  return { triangulated, triangles };
}

function voxelizedNarrowband(triangles, voxelSize, ranges, halfWidth) {
  const surface = new Map();
  const key = (x, y, z) => `${x},${y},${z}`;
  const indexedTriangles = triangles.map(triangle => ({
    a: triangle.a.map(value => value / voxelSize),
    b: triangle.b.map(value => value / voxelSize),
    c: triangle.c.map(value => value / voxelSize),
  }));
  for (let triangleIndex = 0; triangleIndex < indexedTriangles.length; triangleIndex++) {
    const triangle = indexedTriangles[triangleIndex];
    const bounds = [0, 1, 2].map(axis => {
      const values = [triangle.a[axis], triangle.b[axis], triangle.c[axis]];
      return [
        Math.max(ranges[axis][0], Math.ceil(Math.min(...values) - 0.5)),
        Math.min(ranges[axis][1], Math.floor(Math.max(...values) + 0.5)),
      ];
    });
    for (let x = bounds[0][0]; x <= bounds[0][1]; x++)
      for (let y = bounds[1][0]; y <= bounds[1][1]; y++)
        for (let z = bounds[2][0]; z <= bounds[2][1]; z++) {
          if (!triangleIntersectsVoxel(triangle, x, y, z)) continue;
          const point = [x, y, z];
          const id = key(...point);
          const distanceSquared = triangleDistanceSquaredFloat(point, triangle);
          const previous = surface.get(id);
          if (!previous || distanceSquared < previous.distanceSquared) {
            surface.set(id, { closest: triangleIndex, distanceSquared });
          }
        }
  }

  const candidates = new Map();
  const searchWidth = Math.ceil(halfWidth * Math.sqrt(3));
  for (const [id, voxel] of surface) {
    const [x, y, z] = id.split(',').map(Number);
    for (let dx = -searchWidth; dx <= searchWidth; dx++) {
      for (let dy = -searchWidth + Math.abs(dx); dy <= searchWidth - Math.abs(dx); dy++) {
        const remaining = searchWidth - Math.abs(dx) - Math.abs(dy);
        for (let dz = -remaining; dz <= remaining; dz++) {
          const coordinate = [x + dx, y + dy, z + dz];
          if (coordinate.some((value, axis) => value < ranges[axis][0] || value > ranges[axis][1])) continue;
          const neighbor = key(...coordinate);
          if (!candidates.has(neighbor)) candidates.set(neighbor, new Set());
          candidates.get(neighbor).add(voxel.closest);
        }
      }
    }
  }

  const values = new Map();
  for (const [id, primitiveIndices] of candidates) {
    const point = id.split(',').map(Number);
    let distanceSquared = Infinity;
    for (const triangleIndex of primitiveIndices) {
      distanceSquared = Math.min(distanceSquared, triangleDistanceSquared(point, indexedTriangles[triangleIndex]));
    }
    values.set(id, f32(Math.sqrt(distanceSquared)));
  }
  return { values, intersecting: new Set(surface.keys()) };
}

function signedFloodFill(intersecting, ranges) {
  const dims = ranges.map(([min, max]) => max - min + 1);
  const nodeId = (x, y, z) => (x * dims[1] + y) * dims[2] + z;
  const surface = new Uint8Array(dims[0] * dims[1] * dims[2]);
  const exterior = new Uint8Array(surface.length);
  const sweepVotes = new Uint8Array(surface.length);
  const offset = [0, 1, 2].map(axis => ranges[axis][0]);
  for (const id of intersecting) {
    const point = id.split(',').map((value, axis) => Number(value) - offset[axis]);
    if (point.some((value, axis) => value < 0 || value >= dims[axis])) continue;
    surface[nodeId(...point)] = 1;
  }
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    for (let a = 0; a < dims[u]; a++) for (let b = 0; b < dims[v]; b++) {
      let inside = false, inSurfaceRun = false;
      for (let along = 0; along < dims[axis]; along++) {
        const point = [0, 0, 0];
        point[axis] = along;
        point[u] = a;
        point[v] = b;
        const id = nodeId(...point);
        if (surface[id]) {
          if (!inSurfaceRun) inside = !inside;
          inSurfaceRun = true;
        } else {
          inSurfaceRun = false;
          if (inside) sweepVotes[id]++;
        }
      }
    }
  }
  const queue = new Uint32Array(surface.length);
  let head = 0, tail = 0;
  for (let x = 0; x < dims[0]; x++) for (let y = 0; y < dims[1]; y++) for (let z = 0; z < dims[2]; z++) {
    if (x !== 0 && y !== 0 && z !== 0 && x !== dims[0] - 1 && y !== dims[1] - 1 && z !== dims[2] - 1) continue;
    const id = nodeId(x, y, z);
    if (surface[id] || exterior[id]) continue;
    exterior[id] = 1;
    queue[tail++] = id;
  }
  while (head < tail) {
    const id = queue[head++];
    const z = id % dims[2], y = Math.floor(id / dims[2]) % dims[1], x = Math.floor(id / (dims[1] * dims[2]));
    for (const [dx, dy, dz] of [[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]]) {
      const point = [x + dx, y + dy, z + dz];
      if (point.some((value, axis) => value < 0 || value >= dims[axis])) continue;
      const neighbor = nodeId(...point);
      if (surface[neighbor] || exterior[neighbor]) continue;
      exterior[neighbor] = 1;
      queue[tail++] = neighbor;
    }
  }
  return (x, y, z) => {
    const point = [x - offset[0], y - offset[1], z - offset[2]];
    if (point.some((value, axis) => value < 0 || value >= dims[axis])) return false;
    const id = nodeId(...point);
    if (surface[id]) return sweepVotes[id] >= 2;
    return !exterior[id];
  };
}

export function evaluateVoxelLevelSetProbe(input, settings = {}, coordinates = []) {
  const { triangulated, triangles } = trianglesFrom(input);
  const voxelSize = f32(settings.voxel_size);
  if (!Number.isFinite(voxelSize) || voxelSize <= 0) throw new RangeError('Remesh voxel_size must be positive');
  const bounds = [0, 1, 2].map(axis => {
    const values = [...triangulated.verts.values()].map(point => point[axis]);
    return [Math.min(...values), Math.max(...values)];
  });
  const halfWidth = 3;
  const ranges = bounds.map(([min, max]) => [
    Math.floor(min / voxelSize) - halfWidth - 1,
    Math.ceil(max / voxelSize) + halfWidth + 1,
  ]);
  const dims = ranges.map(([min, max]) => max - min + 1);
  if (dims.reduce((total, size) => total * size, 1) > 2_000_000) throw new RangeError('Remesh voxel grid exceeds two million samples');
  const { values, intersecting } = voxelizedNarrowband(triangles, voxelSize, ranges, halfWidth);
  const band = f32(halfWidth * voxelSize);
  const sweptInside = signedFloodFill(intersecting, ranges);
  const inside = (x, y, z) => windingInside([f32(x * voxelSize), f32(y * voxelSize), f32(z * voxelSize)], triangles)
    || sweptInside(x, y, z);
  return coordinates.map(([ix, iy, iz]) => {
    const id = `${ix},${iy},${iz}`;
    const distance = Math.min(band, f32((values.get(id) ?? halfWidth) * voxelSize));
    return inside(ix, iy, iz) ? f32(-distance) : distance;
  });
}

function voxelToMesh(input, settings, source, triangles) {
  const voxelSize = f32(settings.voxel_size);
  if (!Number.isFinite(voxelSize) || voxelSize <= 0) throw new RangeError('Remesh voxel_size must be positive');
  const bounds = [0, 1, 2].map(axis => {
    const values = [...source.verts.values()].map(point => point[axis]);
    return [Math.min(...values), Math.max(...values)];
  });
  const isClosed = [...source.edgeFaces.values()].every(adjacent => adjacent.size === 2);
  const inside = isClosed ? windingInside : () => false;
  const halfWidth = 3;
  const ranges = bounds.map(([min, max]) => [
    Math.floor(min / voxelSize) - halfWidth - 1,
    Math.ceil(max / voxelSize) + halfWidth + 1,
  ]);
  const dims = ranges.map(([min, max]) => max - min + 1);
  if (dims.reduce((total, size) => total * size, 1) > 2_000_000) throw new RangeError('Remesh voxel grid exceeds two million samples');
  const nodeId = (x, y, z) => (x * dims[1] + y) * dims[2] + z;
  const nodes = new Float32Array(dims[0] * dims[1] * dims[2]);
  const band = f32(halfWidth * voxelSize);
  const bandSquared = f32(band * band);
  const distanceSquared = new Float32Array(nodes.length);
  distanceSquared.fill(bandSquared);
  const world = (x, y, z) => [x, y, z].map((index, axis) => f32((index + ranges[axis][0]) * voxelSize));
  for (let triangleIndex = 0; triangleIndex < triangles.length; triangleIndex++) {
    const triangle = triangles[triangleIndex];
    const points = [triangle.a, triangle.b, triangle.c];
    const voxelBounds = [0, 1, 2].map(axis => {
      const min = Math.min(...points.map(point => point[axis])) / voxelSize - halfWidth - ranges[axis][0];
      const max = Math.max(...points.map(point => point[axis])) / voxelSize + halfWidth - ranges[axis][0];
      return [Math.max(0, Math.ceil(min)), Math.min(dims[axis] - 1, Math.floor(max))];
    });
    for (let x = voxelBounds[0][0]; x <= voxelBounds[0][1]; x++)
      for (let y = voxelBounds[1][0]; y <= voxelBounds[1][1]; y++)
        for (let z = voxelBounds[2][0]; z <= voxelBounds[2][1]; z++) {
          const id = nodeId(x, y, z);
          const candidate = triangleDistanceSquaredFloat(world(x, y, z), triangle);
          if (candidate < distanceSquared[id]) distanceSquared[id] = candidate;
        }
  }
  for (let x = 0; x < dims[0]; x++) for (let y = 0; y < dims[1]; y++) for (let z = 0; z < dims[2]; z++) {
    const point = world(x, y, z);
    const id = nodeId(x, y, z), distance = f32(Math.sqrt(distanceSquared[id]));
    nodes[id] = inside(point, triangles) ? f32(-distance) : distance;
  }

  const cells = new Map();
  const cellId = (x, y, z) => (x * (dims[1] - 1) + y) * (dims[2] - 1) + z;
  const cornerOffsets = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  const edgeCorners = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  for (let x = 0; x < dims[0] - 1; x++) for (let y = 0; y < dims[1] - 1; y++) for (let z = 0; z < dims[2] - 1; z++) {
    const cornerNodes = cornerOffsets.map(([dx, dy, dz]) => nodeId(x + dx, y + dy, z + dz));
    const values = cornerNodes.map(id => nodes[id]);
    if (!values.some(value => value <= 0) || !values.some(value => value > 0)) continue;
    const intersections = [];
    for (const [a, b] of edgeCorners) {
      const va = values[a], vb = values[b];
      if ((va <= 0) === (vb <= 0)) continue;
      const pa = world(x + cornerOffsets[a][0], y + cornerOffsets[a][1], z + cornerOffsets[a][2]);
      const pb = world(x + cornerOffsets[b][0], y + cornerOffsets[b][1], z + cornerOffsets[b][2]);
      intersections.push(evalZeroCrossing(pa, pb, va, vb, 0));
    }
    const center = [0, 0, 0];
    for (const point of intersections) for (let axis = 0; axis < 3; axis++) center[axis] += point[axis] / intersections.length;
    for (let axis = 0; axis < 3; axis++) center[axis] = f32(center[axis]);
    cells.set(cellId(x, y, z), { x, y, z, point: center });
  }

  // OpenVDB traverses leaf nodes first (8^3 voxels), then each leaf's voxel order.
  const orderedCells = [...cells].sort(([, a], [, b]) => {
    const aCoord = [a.x, a.y, a.z].map((value, axis) => value + ranges[axis][0]);
    const bCoord = [b.x, b.y, b.z].map((value, axis) => value + ranges[axis][0]);
    const aLeaf = aCoord.map(value => Math.floor(value / 8));
    const bLeaf = bCoord.map(value => Math.floor(value / 8));
    for (let axis = 0; axis < 3; axis++) if (aLeaf[axis] !== bLeaf[axis]) return aLeaf[axis] - bLeaf[axis];
    for (let axis = 0; axis < 3; axis++) if (aCoord[axis] !== bCoord[axis]) return aCoord[axis] - bCoord[axis];
    return 0;
  });

  const result = new Mesh();
  result.object = input.object;
  result.transform = input.transform;
  const vertexIds = new Map();
  for (const [id, cell] of orderedCells) vertexIds.set(id, result.addVert(cell.point));
  const nodeValue = (x, y, z) => nodes[nodeId(x, y, z)];
  const faceEdges = [
    { axis: 0, corners: [[0,-1,-1],[0,0,-1],[0,0,0],[0,-1,0]] },
    { axis: 1, corners: [[-1,0,-1],[-1,0,0],[0,0,0],[0,0,-1]] },
    { axis: 2, corners: [[-1,-1,0],[0,-1,0],[0,0,0],[-1,0,0]] },
  ];
  const faceCandidates = [];
  for (let x = 1; x < dims[0] - 1; x++) for (let y = 1; y < dims[1] - 1; y++) for (let z = 1; z < dims[2] - 1; z++) {
    const p = [x, y, z];
    for (let axis = 0; axis < 3; axis++) {
      const q = [...p]; q[axis]++;
      const a = nodeValue(...p), b = nodeValue(...q);
      if ((a <= 0) === (b <= 0)) continue;
      const incident = faceEdges[axis].corners.map(([dx, dy, dz]) => [x + dx, y + dy, z + dz]);
      const ids = incident.map(([cx, cy, cz]) => vertexIds.get(cellId(cx, cy, cz)));
      if (ids.some(id => id === undefined)) continue;
      faceCandidates.push({ x, y, z, axis, a, ids });
    }
  }
  faceCandidates.sort((a, b) => {
    const aCoord = [a.x, a.y, a.z].map((value, axis) => value + ranges[axis][0]);
    const bCoord = [b.x, b.y, b.z].map((value, axis) => value + ranges[axis][0]);
    const aLeaf = aCoord.map(value => Math.floor(value / 8));
    const bLeaf = bCoord.map(value => Math.floor(value / 8));
    for (let axis = 0; axis < 3; axis++) if (aLeaf[axis] !== bLeaf[axis]) return aLeaf[axis] - bLeaf[axis];
    for (let axis = 0; axis < 3; axis++) if (aCoord[axis] !== bCoord[axis]) return aCoord[axis] - bCoord[axis];
    return a.axis - b.axis;
  });
  for (const { ids, axis, a } of faceCandidates) {
    // Preserve VolumeToMesh's axis-specific quad start and non-positive zero rule.
    if (a > 0) {
      ids.reverse();
      if (axis < 2) ids.push(ids.shift());
    } else if (axis < 2) {
      ids.push(ids.shift());
    } else {
      ids.push(ids.shift(), ids.shift());
    }
    const face = result.addFace(ids);
    if (settings.use_smooth_shade) result.setFaceSmooth(face, true);
  }
  return result;
}

export function evaluateVoxelRemesh(input, settings = {}) {
  const { triangulated, triangles } = trianglesFrom(input);
  if (!triangles.length) {
    const empty = new Mesh();
    empty.object = input.object;
    empty.transform = input.transform;
    return empty;
  }
  return voxelToMesh(input, settings, triangulated, triangles);
}
