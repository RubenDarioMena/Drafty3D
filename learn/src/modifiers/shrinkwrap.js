import { fromEdit, toEdit } from '../mesh.js';
import { vertexGroupInfluence } from './influence.js';

export const shrinkwrapDefaults = Object.freeze({
  target: null,
  wrap_method: 'NEAREST_SURFACEPOINT',
  wrap_mode: 'ON_SURFACE',
  cull_face: 'OFF',
  offset: 0,
  use_project_x: false,
  use_project_y: false,
  use_project_z: false,
  use_negative_direction: false,
  use_positive_direction: true,
  vertex_group: '',
  invert_vertex_group: false,
});

const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);
const scale = (a, factor) => a.map(value => value * factor);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const normalize = vector => {
  const length = Math.hypot(...vector);
  return length ? scale(vector, 1 / length) : [0, 0, 0];
};

function triangles(mesh) {
  const result = [];
  const faces = mesh.loopTriangles ?? [...mesh.faces.values()].flatMap(face =>
    Array.from({ length: Math.max(0, face.length - 2) }, (_, i) => [face[0], face[i + 1], face[i + 2]]));
  for (const ids of faces) {
    const vertices = ids.map(id => Array.from(mesh.verts.get(id)));
    const normal = normalize(cross(sub(vertices[1], vertices[0]), sub(vertices[2], vertices[0])));
    if (Math.hypot(...normal)) result.push({ ids, vertices, normal });
  }
  return result;
}

function closestOnTriangle(point, [a, b, c]) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(point, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(point, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1*d4 - d3*d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(point, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5*d2 - d1*d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3*d6 - d5*d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    return add(b, scale(sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
  }
  const denominator = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * denominator), scale(ac, vc * denominator)));
}

function nearestSurface(point, tris) {
  let nearest = null;
  for (const tri of tris) {
    const position = closestOnTriangle(point, tri.vertices);
    const distance = dot(sub(position, point), sub(position, point));
    if (!nearest || distance < nearest.distance) nearest = { position, normal: tri.normal, distance, tri };
  }
  return nearest;
}

function rayTriangle(origin, direction, tri) {
  const [a, b, c] = tri.vertices;
  const edge1 = sub(b, a), edge2 = sub(c, a);
  const h = cross(direction, edge2), determinant = dot(edge1, h);
  if (Math.abs(determinant) < 1e-12) return null;
  const inverse = 1 / determinant, s = sub(origin, a), u = inverse * dot(s, h);
  if (u < -1e-10 || u > 1 + 1e-10) return null;
  const q = cross(s, edge1), v = inverse * dot(direction, q);
  if (v < -1e-10 || u + v > 1 + 1e-10) return null;
  const distance = inverse * dot(edge2, q);
  return distance >= -1e-10 ? { position: add(origin, scale(direction, Math.max(0, distance))), normal: tri.normal, distance: Math.max(0, distance), tri } : null;
}

function insideClosed(point, tris) {
  const direction = normalize([1, 0.3713906763541037, 0.127831]);
  const hits = [];
  for (const tri of tris) {
    const hit = rayTriangle(point, direction, tri);
    if (hit && !hits.some(other => Math.hypot(...sub(hit.position, other)) < 1e-8)) hits.push(hit.position);
  }
  return hits.length % 2 === 1;
}

function targetVertexNormals(mesh) {
  const normals = new Map([...mesh.verts.keys()].map(id => [id, [0, 0, 0]]));
  for (const face of mesh.faces.values()) {
    const pts = face.map(id => mesh.verts.get(id));
    const normal = [0, 1, 2].map(axis => {
      let sum = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length], u = (axis + 1) % 3, v = (axis + 2) % 3;
        sum += a[u] * b[v] - b[u] * a[v];
      }
      return sum;
    });
    const faceNormal = normalize(normal);
    for (let corner = 0; corner < face.length; corner++) {
      const id = face[corner], point = pts[corner];
      const previous = sub(pts[(corner + face.length - 1) % face.length], point);
      const next = sub(pts[(corner + 1) % face.length], point);
      const cosine = Math.max(-1, Math.min(1, dot(previous, next) / (Math.hypot(...previous) * Math.hypot(...next))));
      normals.set(id, add(normals.get(id), scale(faceNormal, Math.acos(cosine))));
    }
  }
  for (const [id, normal] of normals) normals.set(id, normalize(normal));
  return normals;
}

function interpolatedNormal(hit, normals) {
  const [a, b, c] = hit.tri.vertices;
  const v0 = sub(b, a), v1 = sub(c, a), v2 = sub(hit.position, a);
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1);
  const d20 = dot(v2, v0), d21 = dot(v2, v1);
  const denominator = d00*d11 - d01*d01;
  if (Math.abs(denominator) < 1e-15) return hit.normal;
  const v = (d11*d20 - d01*d21) / denominator;
  const w = (d00*d21 - d01*d20) / denominator;
  const barycentric = [1 - v - w, v, w];
  return normalize(hit.tri.ids.reduce((sum, id, i) => add(sum, scale(normals.get(id) ?? hit.normal, barycentric[i])), [0, 0, 0]));
}

function project(point, directions, tris, cullFace) {
  let best = null;
  for (const direction of directions) {
    for (const tri of tris) {
      const hit = rayTriangle(point, direction, tri);
      if (!hit) continue;
      if (cullFace === 'FRONT' && dot(hit.normal, direction) >= 0) continue;
      if (cullFace === 'BACK' && dot(hit.normal, direction) <= 0) continue;
      if (!best || hit.distance < best.distance) best = { ...hit, direction };
    }
  }
  return best;
}

function clone(mesh) {
  return Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
}

export function evaluateShrinkwrap(mesh, { target, wrap_method, wrap_mode, cull_face, offset,
  use_project_x, use_project_y, use_project_z, use_negative_direction, use_positive_direction, targets,
  vertex_group = '', invert_vertex_group = false }) {
  if (!['NEAREST_SURFACEPOINT', 'PROJECT', 'NEAREST_VERTEX', 'TARGET_PROJECT'].includes(wrap_method) ||
      !['ON_SURFACE', 'OUTSIDE', 'ABOVE_SURFACE'].includes(wrap_mode) ||
      !['OFF', 'FRONT', 'BACK'].includes(cull_face) || !Number.isFinite(offset) ||
      [use_project_x, use_project_y, use_project_z, use_negative_direction, use_positive_direction, invert_vertex_group].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Shrinkwrap settings');
  }
  if (target == null || !mesh.verts.size) return mesh;
  let source = targets?.find(item => item.name === target)?.mesh;
  if (!source) throw new RangeError('Missing Shrinkwrap mesh for ' + target);
  if (mesh.transform || source.transform) source = fromEdit(toEdit(source), mesh.transform);
  const tris = triangles(source);
  if (!tris.length) return mesh;
  const targetNormals = targetVertexNormals(source);
  const targetVertices = [...source.verts];
  const projectAxes = [use_project_x, use_project_y, use_project_z]
    .flatMap((enabled, axis) => enabled ? [axis] : []);
  const directions = projectAxes.flatMap(axis => {
    const positive = [0, 0, 0], negative = [0, 0, 0];
    positive[axis] = 1; negative[axis] = -1;
    return [...(use_positive_direction ? [positive] : []), ...(use_negative_direction ? [negative] : [])];
  });
  const result = clone(mesh);
  for (const [id, input] of mesh.verts) {
    const point = Array.from(input);
    let hit;
    if (wrap_method === 'NEAREST_VERTEX') {
      let nearest;
      for (const [targetId, position] of targetVertices) {
        const distance = dot(sub(position, point), sub(position, point));
        if (!nearest || distance < nearest.distance) nearest = { targetId, position: Array.from(position), distance };
      }
      if (!nearest) continue;
      hit = { ...nearest, normal: targetNormals.get(nearest.targetId) ?? [0, 0, 0] };
    } else if (wrap_method === 'PROJECT') {
      hit = directions.length ? project(point, directions, tris, cull_face) : null;
    } else if (wrap_method === 'TARGET_PROJECT') {
      let nearest = nearestSurface(point, tris);
      if (nearest) {
        for (let iteration = 0; iteration < 256; iteration++) {
          const direction = interpolatedNormal(nearest, targetNormals);
          const projected = project(point, [direction, scale(direction, -1)], tris, cull_face);
          if (!projected) break;
          const change = Math.hypot(...sub(projected.position, nearest.position));
          nearest = projected;
          if (change < 1e-10) break;
        }
        hit = nearest;
      }
    } else {
      hit = nearestSurface(point, tris);
    }
    if (!hit) continue;
    let position = Array.from(hit.position);
    if (wrap_mode === 'OUTSIDE' && !insideClosed(point, tris)) continue;
    let normal = wrap_mode === 'ABOVE_SURFACE' && wrap_method === 'NEAREST_SURFACEPOINT' || wrap_method === 'TARGET_PROJECT'
      ? interpolatedNormal(hit, targetNormals) : hit.normal;
    if (wrap_mode === 'ABOVE_SURFACE' && dot(sub(point, hit.position), normal) < 0) normal = scale(normal, -1);
    if (wrap_method === 'PROJECT') position = add(position, scale(hit.direction, -offset));
    else position = add(position, scale(normal, offset));
    const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    result.verts.set(id, new Float64Array(point.map((value, axis) => value + (position[axis] - value) * influence)));
  }
  return result;
}
