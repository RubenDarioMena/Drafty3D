import { ShapeUtils, Vector2, Vector3 } from 'three';
import { flushSelection } from '../ops/select.js';
import { project, ray } from './project.js';

const EPS = 1e-9;
const clamp = value => Math.max(0, Math.min(1, value));
const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const samePoint = (a, b) => Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) <= EPS;

function localToWorld(point, transform = {}) {
  const { location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = transform;
  const p = point.map((value, i) => value * scale[i]);
  const angles = rotation.map(value => value * Math.PI / 180);
  for (let axis = 0; axis < 3; axis++) {
    const a = (axis + 1) % 3, b = (axis + 2) % 3;
    [p[a], p[b]] = [Math.cos(angles[axis]) * p[a] - Math.sin(angles[axis]) * p[b],
      Math.sin(angles[axis]) * p[a] + Math.cos(angles[axis]) * p[b]];
  }
  return p.map((value, i) => value + location[i]);
}

function worldVertices(mesh) {
  return new Map([...mesh.verts].map(([id, point]) => [id, localToWorld(Array.from(point), mesh.transform)]));
}

function faceTriangles(mesh, cycle, points) {
  if (cycle.length === 3) return [[0, 1, 2]];
  if (cycle.length === 4) return [[0, 1, 2], [0, 2, 3]];
  const normal = [0, 0, 0];
  cycle.forEach((id, i) => {
    const a = points.get(id), b = points.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  const magnitude = normal.map(Math.abs), axis = magnitude.indexOf(Math.max(...magnitude));
  const contour = cycle.map(id => {
    const point = points.get(id);
    return new Vector2(point[(axis + 1) % 3], point[(axis + 2) % 3]);
  });
  return ShapeUtils.triangulateShape(contour, []);
}

function triangles(mesh, points) {
  const result = [];
  for (const [face, cycle] of mesh.faces) {
    for (const indexes of faceTriangles(mesh, cycle, points)) {
      result.push({ face, points: indexes.map(index => new Vector3(...points.get(cycle[index]))) });
    }
  }
  return result;
}

function rayTriangle(rayValue, [a, b, c]) {
  const edge1 = b.clone().sub(a), edge2 = c.clone().sub(a);
  const p = rayValue.direction.clone().cross(edge2);
  const determinant = edge1.dot(p);
  if (Math.abs(determinant) < 1e-12) return undefined;
  const inverse = 1 / determinant;
  const tvec = rayValue.origin.clone().sub(a);
  const u = tvec.dot(p) * inverse;
  if (u < -EPS || u > 1 + EPS) return undefined;
  const q = tvec.clone().cross(edge1);
  const v = rayValue.direction.dot(q) * inverse;
  if (v < -EPS || u + v > 1 + EPS) return undefined;
  const distance = edge2.dot(q) * inverse;
  return distance >= -EPS ? Math.max(0, distance) : undefined;
}

function rayHits(rayValue, faces) {
  const hits = [];
  for (const triangle of faces) {
    const distance = rayTriangle(rayValue, triangle.points);
    if (distance !== undefined) hits.push({ face: triangle.face, distance });
  }
  return hits.sort((a, b) => a.distance - b.distance);
}

function visiblePoint(view, point, faces) {
  const screen = project(view, point);
  if (!screen.visible) return false;
  const testRay = ray(view, screen.x, screen.y);
  const distance = new Vector3(...point).sub(testRay.origin).dot(testRay.direction);
  const epsilon = 1e-6 * Math.max(1, Math.abs(distance));
  return !rayHits(testRay, faces).some(hit => hit.distance < distance - epsilon);
}

function edgeVisible(view, a, b, faces) {
  // Several samples let a partly exposed edge remain pickable while rejecting
  // an edge that sits entirely behind a nearer surface.
  for (const t of [0.05, 0.25, 0.5, 0.75, 0.95]) {
    const point = a.map((value, i) => value + (b[i] - value) * t);
    if (visiblePoint(view, point, faces)) return true;
  }
  return false;
}

function pointOnSegment(point, a, b) {
  if (Math.abs(cross2(a, b, point)) > EPS) return false;
  return point[0] >= Math.min(a[0], b[0]) - EPS && point[0] <= Math.max(a[0], b[0]) + EPS &&
    point[1] >= Math.min(a[1], b[1]) - EPS && point[1] <= Math.max(a[1], b[1]) + EPS;
}

function segmentsIntersect(a, b, c, d) {
  const abC = cross2(a, b, c), abD = cross2(a, b, d), cdA = cross2(c, d, a), cdB = cross2(c, d, b);
  if (((abC > EPS && abD < -EPS) || (abC < -EPS && abD > EPS)) &&
      ((cdA > EPS && cdB < -EPS) || (cdA < -EPS && cdB > EPS))) return true;
  return Math.abs(abC) <= EPS && pointOnSegment(c, a, b) || Math.abs(abD) <= EPS && pointOnSegment(d, a, b) ||
    Math.abs(cdA) <= EPS && pointOnSegment(a, c, d) || Math.abs(cdB) <= EPS && pointOnSegment(b, c, d);
}

function polygonContains(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j], b = polygon[i];
    if (pointOnSegment(point, a, b)) return true;
    if ((a[1] > point[1]) !== (b[1] > point[1]) &&
      point[0] < a[0] + (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}

function polygonRegion(input) {
  const polygon = input.map(point => Array.isArray(point) ? [Number(point[0]), Number(point[1])] : [Number(point.x), Number(point.y)]);
  if (polygon.length > 1 && samePoint(polygon[0], polygon.at(-1))) polygon.pop();
  if (polygon.length < 3 || polygon.some(p => !p.every(Number.isFinite))) throw new RangeError('polygon needs at least three finite points');
  return {
    contains: point => polygonContains(point, polygon),
    crosses: (a, b) => polygonContains(a, polygon) || polygonContains(b, polygon) ||
      polygon.some((c, i) => segmentsIntersect(a, b, c, polygon[(i + 1) % polygon.length])),
  };
}

function boxRegion(rect) {
  let x1, y1, x2, y2;
  if (Array.isArray(rect)) [x1, y1, x2, y2] = rect;
  else {
    x1 = rect.x ?? rect.left ?? rect.x1;
    y1 = rect.y ?? rect.top ?? rect.y1;
    x2 = rect.width !== undefined ? x1 + rect.width : rect.right ?? rect.x2;
    y2 = rect.height !== undefined ? y1 + rect.height : rect.bottom ?? rect.y2;
  }
  if (![x1, y1, x2, y2].every(Number.isFinite)) throw new RangeError('rect must contain finite pixel bounds');
  return polygonRegion([[x1, y1], [x2, y1], [x2, y2], [x1, y2]]);
}

function circleRegion(center, radius) {
  const c = Array.isArray(center) ? center : [center.x, center.y];
  if (c.length < 2 || !c.slice(0, 2).every(Number.isFinite) || !Number.isFinite(radius) || radius < 0) {
    throw new RangeError('center and radius must be finite pixels');
  }
  const contains = point => Math.hypot(point[0] - c[0], point[1] - c[1]) <= radius + EPS;
  return {
    contains,
    crosses(a, b) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = clamp(((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / (dx * dx + dy * dy || 1));
      return contains([a[0] + dx * t, a[1] + dy * t]);
    },
  };
}

function selectionMode(mesh, options) {
  const input = options.selectMode ?? mesh.selectMode ?? 'VERT';
  const mode = Array.isArray(input) ? input[0] : input;
  if (!['VERT', 'EDGE', 'FACE'].includes(mode)) throw new RangeError('selectMode must be VERT, EDGE, or FACE');
  return mode;
}

function finishSelection(mesh, hits, options, selectMode) {
  const operation = options.mode ?? 'SET';
  if (!['SET', 'EXTEND', 'SUBTRACT'].includes(operation)) throw new RangeError('mode must be SET, EXTEND, or SUBTRACT');
  const domain = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' }[selectMode];
  const active = new Set(operation === 'SET' ? [] : mesh.selection?.[domain] ?? []);
  if (operation === 'SUBTRACT') {
    for (const id of hits) active.delete(id);
  } else {
    for (const id of hits) active.add(id);
  }
  const selection = { verts: new Set(), edges: new Set(), faces: new Set(), [domain]: active };
  mesh.selection = flushSelection(mesh, selection, selectMode);
  return mesh.selection;
}

function selectRegion(mesh, view, region, options = {}) {
  if (!mesh?.verts || !mesh?.edges || !mesh?.faces) throw new TypeError('mesh must be an edit Mesh');
  const mode = selectionMode(mesh, options), xray = options.xray ?? false;
  const points = worldVertices(mesh), screenVerts = new Map([...points].map(([id, point]) => [id, project(view, point)]));
  const faceTrianglesWorld = triangles(mesh, points);
  const inside = id => {
    const p = screenVerts.get(id);
    return p.visible && region.contains([p.x, p.y]) && (xray || visiblePoint(view, points.get(id), faceTrianglesWorld));
  };
  let hits;
  if (mode === 'VERT') {
    hits = [...mesh.verts.keys()].filter(inside);
  } else if (mode === 'EDGE') {
    const visibleEdge = (a, b) => xray || edgeVisible(view, points.get(a), points.get(b), faceTrianglesWorld);
    const inEdges = [...mesh.edges].filter(([, [a, b]]) => inside(a) && inside(b) && visibleEdge(a, b));
    const chosen = inEdges.length ? inEdges : [...mesh.edges].filter(([, [a, b]]) => {
      const pa = screenVerts.get(a), pb = screenVerts.get(b);
      return pa.depth > 0 && pb.depth > 0 && region.crosses([pa.x, pa.y], [pb.x, pb.y]) && visibleEdge(a, b);
    });
    hits = chosen.map(([id]) => id);
  } else {
    hits = [];
    for (const [id, cycle] of mesh.faces) {
      const center = [0, 1, 2].map(axis => cycle.reduce((sum, vert) => sum + points.get(vert)[axis], 0) / cycle.length);
      const p = project(view, center);
      if (p.visible && region.contains([p.x, p.y]) && (xray || visiblePoint(view, center, faceTrianglesWorld))) hits.push(id);
    }
  }
  return finishSelection(mesh, hits, options, mode);
}

export function boxSelect(mesh, view, rect, options = {}) {
  return selectRegion(mesh, view, boxRegion(rect), options);
}

export function lassoSelect(mesh, view, polygon, options = {}) {
  return selectRegion(mesh, view, polygonRegion(polygon), options);
}

export function circleSelect(mesh, view, center, radius, options = {}) {
  return selectRegion(mesh, view, circleRegion(center, radius), options);
}

// Shared by snapping/picking without exposing the internal selection machinery.
export const _regionGeometry = { localToWorld, worldVertices, triangles, rayHits, visiblePoint };
