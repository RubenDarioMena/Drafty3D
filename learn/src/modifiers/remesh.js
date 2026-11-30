import { Mesh } from '../mesh.js';
import { closestPointTriangle, evaluateDual, insideByWinding, inputTriangles } from './dualcon.js';
import { evaluateTriangulate } from './triangulate.js';
import { evaluateVoxelRemesh } from './voxel-remesh.js';

export const remeshDefaults = Object.freeze({
  mode: 'VOXEL',
  octree_depth: 4,
  scale: 0.9,
  sharpness: 1,
  use_remove_disconnected: true,
  threshold: 1,
  use_smooth_shade: false,
  voxel_size: 0.1,
  adaptivity: 0,
});

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const length = a => Math.hypot(...a);

function meshBounds(mesh) {
  return [0, 1, 2].map(axis => {
    const values = [...mesh.verts.values()].map(point => point[axis]);
    return values.length ? [Math.min(...values), Math.max(...values)] : [0, 0];
  });
}

function buildVoxel(input, settings) {
  const { mesh: source, triangles } = inputTriangles(input);
  if (!triangles.length) return emptyMesh(input);
  if (!Number.isFinite(settings.voxel_size) || settings.voxel_size <= 0) throw new RangeError('Remesh voxel_size must be positive');
  const voxel = settings.voxel_size, bounds = meshBounds(source), pad = voxel * 2;
  // OpenVDB's linear transform is anchored to the object-space voxel grid.
  const origin = bounds.map(([min]) => Math.floor((min - pad) / voxel) * voxel);
  const dims = bounds.map(([min, max], axis) => Math.ceil((max + pad - origin[axis]) / voxel));
  const total = dims.reduce((a, b) => a * b, 1);
  if (total > 2_000_000) throw new RangeError('Remesh voxel grid exceeds two million samples');
  const sampleCount = (dims[0] + 1) * (dims[1] + 1) * (dims[2] + 1);
  const field = new Float32Array(sampleCount), id = (x, y, z) => (x * (dims[1] + 1) + y) * (dims[2] + 1) + z;
  for (let x = 0; x <= dims[0]; x++) for (let y = 0; y <= dims[1]; y++) for (let z = 0; z <= dims[2]; z++) {
    const point = [origin[0] + x * voxel, origin[1] + y * voxel, origin[2] + z * voxel];
    let distance = Infinity;
    for (const triangle of triangles) {
      const closest = closestPointTriangle(point, triangle.a, triangle.b, triangle.c);
      distance = Math.min(distance, length(sub(point, closest)));
    }
    field[id(x, y, z)] = (insideByWinding(point, triangles) ? -distance : distance);
  }
  const result = new Mesh();
  result.object = input.object;
  result.transform = input.transform;
  const vertexMap = new Map();
  const vertexAt = point => {
    const key = point.map(value => Math.round(value * 1e8)).join(',');
    if (!vertexMap.has(key)) vertexMap.set(key, result.addVert(point));
    return vertexMap.get(key);
  };
  const tetrahedra = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];
  const corners = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  for (let x = 0; x < dims[0]; x++) for (let y = 0; y < dims[1]; y++) for (let z = 0; z < dims[2]; z++) {
    const points = corners.map(([dx, dy, dz]) => [origin[0] + (x + dx) * voxel, origin[1] + (y + dy) * voxel, origin[2] + (z + dz) * voxel]);
    const values = corners.map(([dx, dy, dz]) => field[id(x + dx, y + dy, z + dz)]);
    for (const tet of tetrahedra) {
      const inside = tet.filter(index => values[index] < 0), outside = tet.filter(index => values[index] >= 0);
      if (!inside.length || !outside.length) continue;
      const intersections = [];
      for (const a of inside) for (const b of outside) {
        const t = values[a] / (values[a] - values[b]);
        intersections.push(vertexAt(add(points[a], mul(sub(points[b], points[a]), t))));
      }
      const unique = [...new Set(intersections)];
      if (unique.length === 3) result.addFace(unique);
      else if (unique.length === 4) {
        result.addFace([unique[0], unique[1], unique[2]]);
        result.addFace([unique[0], unique[2], unique[3]]);
      }
    }
  }
  if (settings.use_smooth_shade) for (const face of result.faces.keys()) result.setFaceSmooth(face, true);
  return result;
}

function emptyMesh(input) {
  const result = new Mesh();
  result.object = input.object;
  result.transform = input.transform;
  return result;
}

export function evaluateRemesh(input, settings = {}) {
  const options = { ...remeshDefaults, ...settings };
  if (!['BLOCKS', 'SMOOTH', 'SHARP', 'VOXEL'].includes(options.mode)) throw new RangeError('Invalid Remesh mode');
  if (!Number.isFinite(options.threshold) || options.threshold < 0 || options.threshold > 1) throw new RangeError('Remesh threshold must be between 0 and 1');
  if (options.mode === 'VOXEL') return evaluateVoxelRemesh(input, options);
  return evaluateDual(input, options);
}
