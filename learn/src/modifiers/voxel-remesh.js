import { Mesh } from '../mesh.js';
import { evaluateTriangulate } from './triangulate.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const length = a => Math.hypot(...a);
const f32 = Math.fround;

function triangleDistanceSquaredFloat(point, triangle) {
  const closest = closestPointTriangle(point, triangle.a, triangle.b, triangle.c);
  const delta = sub(point, closest);
  return f32(dot(delta, delta));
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
