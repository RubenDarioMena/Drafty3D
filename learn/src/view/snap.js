import { Vector3 } from 'three';
import { project, ray } from './project.js';
import { _regionGeometry } from './region-select.js';

const { localToWorld, worldVertices, triangles, rayHits, visiblePoint } = _regionGeometry;
const clamp = value => Math.max(0, Math.min(1, value));

/** Round a transform value to a positive increment, then to decimal precision. */
export function snapIncrement(value, step, { precision = 6 } = {}) {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0 || !Number.isInteger(precision) || precision < 0 || precision > 15) {
    throw new RangeError('value, positive step, and precision (0..15) must be finite and valid');
  }
  const rounded = Math.round(value / step) * step;
  return Number(rounded.toFixed(precision));
}

function screenPoint(value) {
  return Array.isArray(value) ? [value[0], value[1]] : [value.x, value.y];
}

function sceneMeshes(scene) {
  if (scene?.verts instanceof Map && scene?.edges instanceof Map && scene?.faces instanceof Map) return [scene];
  const values = scene?.meshes ?? scene?.objects ?? scene;
  if (values instanceof Map) return [...values.values()];
  if (Array.isArray(values)) return values;
  throw new TypeError('scene must be a Mesh or a collection of edit Meshes');
}

function result(mesh, elementId, type, point, distance, extra = {}) {
  return { point: Array.isArray(point) ? point : point.toArray(), elementId, id: elementId, type, mesh, distance, ...extra };
}

function nearestFace(mesh, view, pixel, faceGeometry, excluded = new Set()) {
  const pickRay = ray(view, ...pixel);
  for (const hit of rayHits(pickRay, faceGeometry)) {
    if (excluded.has(hit.face)) continue;
    const point = pickRay.at(hit.distance, new Vector3());
    const screen = project(view, point);
    return result(mesh, hit.face, 'FACE', point, 0, { depth: screen.depth });
  }
}

function edgeClosest(view, pixel, a, b, midpointOnly = false) {
  const pa = project(view, a), pb = project(view, b);
  if (!pa.visible || !pb.visible) return undefined;
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  const t = clamp(((pixel[0] - pa.x) * dx + (pixel[1] - pa.y) * dy) / (dx * dx + dy * dy || 1));
  const fraction = midpointOnly ? 0.5 : view.perspective ? t * pa.depth / ((1 - t) * pb.depth + t * pa.depth) : t;
  const point = a.map((value, axis) => value + (b[axis] - value) * fraction);
  const screen = midpointOnly ? project(view, point) : { x: pa.x + dx * t, y: pa.y + dy * t };
  return {
    point,
    distance: Math.hypot(pixel[0] - screen.x, pixel[1] - screen.y),
    depth: pa.depth + (pb.depth - pa.depth) * fraction,
  };
}

function visibleCandidate(view, candidate, faceGeometry) {
  return visiblePoint(view, candidate.point, faceGeometry);
}

function pickPointElements(mesh, view, pixel, target, radius, excludeSelected) {
  const points = worldVertices(mesh), faceGeometry = triangles(mesh, points), candidates = [];
  const targetType = target === 'VERTEX' ? 'VERT' : 'EDGE';
  const excluded = excludeSelected ? mesh.selection?.[{ VERTEX: 'verts', EDGE: 'edges', EDGE_MIDPOINT: 'edges' }[target]] ?? new Set() : new Set();

  if (target === 'VERTEX') {
    for (const id of mesh.verts.keys()) {
      if (excluded.has(id)) continue;
      const point = points.get(id), screen = project(view, point);
      if (!screen.visible) continue;
      const distance = Math.hypot(screen.x - pixel[0], screen.y - pixel[1]);
      if (distance <= radius && visibleCandidate(view, { point }, faceGeometry)) {
        candidates.push(result(mesh, id, targetType, point, distance, { depth: screen.depth }));
      }
    }
  } else {
    for (const [id, [aId, bId]] of mesh.edges) {
      if (excluded.has(id)) continue;
      const closest = edgeClosest(view, pixel, points.get(aId), points.get(bId), target === 'EDGE_MIDPOINT');
      if (!closest || closest.distance > radius || !visibleCandidate(view, closest, faceGeometry)) continue;
      candidates.push(result(mesh, id, 'EDGE', closest.point, closest.distance, { depth: closest.depth }));
    }
  }
  return candidates.sort((a, b) => a.distance - b.distance || a.depth - b.depth || a.elementId - b.elementId)[0];
}

/** Snap to the nearest requested element in pixel space across a Mesh or scene. */
export function snapToElement(scene, view, screenPosition, {
  target = 'VERTEX', radius = 12, excludeSelected = false,
} = {}) {
  if (!['VERTEX', 'EDGE', 'FACE', 'EDGE_MIDPOINT'].includes(target)) throw new RangeError('Unknown snap target');
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError('radius must be a non-negative pixel distance');
  const pixel = screenPoint(screenPosition);
  const candidates = [];
  for (const mesh of sceneMeshes(scene)) {
    const points = worldVertices(mesh), faceGeometry = triangles(mesh, points);
    if (target === 'FACE') {
      const hit = nearestFace(mesh, view, pixel, faceGeometry,
        excludeSelected ? mesh.selection?.faces ?? new Set() : new Set());
      if (hit) candidates.push(hit);
    } else {
      const candidate = pickPointElements(mesh, view, pixel, target, radius, excludeSelected);
      if (candidate) candidates.push(candidate);
    }
  }
  return candidates.sort((a, b) => a.distance - b.distance || a.depth - b.depth || a.elementId - b.elementId)[0] ?? null;
}

/** Tap-pick the nearest visible vertex/edge within radius, or the front face hit. */
export function pick(mesh, view, x, y, mode) {
  const options = typeof mode === 'object' ? mode : { mode };
  const selectMode = options.mode ?? 'VERT';
  const pixel = [x, y], points = worldVertices(mesh), faceGeometry = triangles(mesh, points);
  if (selectMode === 'FACE') return nearestFace(mesh, view, pixel, faceGeometry) ?? null;
  if (!['VERT', 'EDGE'].includes(selectMode)) throw new RangeError('mode must be VERT, EDGE, or FACE');
  return pickPointElements(mesh, view, pixel, selectMode === 'VERT' ? 'VERTEX' : 'EDGE', options.radius ?? 12,
    options.excludeSelected ?? false) ?? null;
}
