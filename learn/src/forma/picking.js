import { displayObject, worldTransform } from './object-scene.js';
import { Vector3 } from 'three';
import { fromEdit } from '../mesh.js';
import { project, ray } from '../view/project.js';
import { boxSelect as selectBoxRegion, circleSelect as selectCircleRegion,
  lassoSelect as selectLassoRegion, _regionGeometry } from '../view/region-select.js';

const { worldVertices, triangles, rayHits, visiblePoint } = _regionGeometry;
const clamp = value => Math.max(0, Math.min(1, value));
const pixel = value => Array.isArray(value) ? [value[0], value[1]] : [value.x, value.y];
const domainName = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' };

function editMesh(scene, object) {
  const mesh = fromEdit(displayObject(scene, object).mesh);
  mesh.transform = worldTransform(scene, object);
  return mesh;
}

function closestEdge(view, position, a, b) {
  const pa = project(view, a), pb = project(view, b);
  if (!pa.visible || !pb.visible) return null;
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  const t = clamp(((position[0] - pa.x) * dx + (position[1] - pa.y) * dy) / (dx * dx + dy * dy || 1));
  const fraction = view.perspective ? t * pa.depth / ((1 - t) * pb.depth + t * pa.depth) : t;
  const point = a.map((value, axis) => value + (b[axis] - value) * fraction);
  return { point, distance: Math.hypot(position[0] - pa.x - dx * t, position[1] - pa.y - dy * t),
    depth: pa.depth + (pb.depth - pa.depth) * fraction };
}

export function visibleObject(engine, object) {
  if (object.hidden) return false;
  const collections = new Map(engine.state.collections.map(collection => [collection.name, collection]));
  const memberships = object.collections ?? [object.collection ?? null];
  if (!memberships.length) return false;
  return memberships.some(name => {
    if (name == null) return true;
    let current = collections.get(name);
    const seen = new Set();
    while (current) {
      if (current.hidden || current.excluded || seen.has(current.name)) return false;
      seen.add(current.name);
      current = collections.get(current.parent);
    }
    return collections.has(name);
  });
}

function objectData(engine) {
  return engine.state.objects.filter(object => visibleObject(engine, object)).map(object => {
    const mesh = editMesh(engine.state, object);
    const points = worldVertices(mesh), geometry = triangles(mesh, points);
    return { object, mesh, points, geometry };
  });
}

function candidatesFor(engine, view, position, { radius = 12, xray = false } = {}) {
  const candidates = [], objects = objectData(engine);
  if (engine.state.mode === 'OBJECT') {
    const pickRay = ray(view, ...position);
    for (const data of objects) {
      let objectHit = false;
      for (const hit of rayHits(pickRay, data.geometry)) {
        const point = pickRay.at(hit.distance, new Vector3());
        const otherHit = objects.flatMap(other => rayHits(pickRay, other.geometry))
          .some(other => other.distance < hit.distance - 1e-7);
        if (xray || !otherHit) candidates.push({ type: 'OBJECT', object: data.object.name,
          point: point.toArray(), distance: 0, depth: hit.distance });
        objectHit = true;
        break;
      }
      if (!objectHit) {
        const screenPoints = [...data.points.values()].map(point => project(view, point)).filter(point => point.visible);
        const distance = screenPoints.length ? Math.min(...screenPoints.map(point => Math.hypot(point.x - position[0], point.y - position[1]))) : Infinity;
        if (distance <= radius) {
          candidates.push({ type: 'OBJECT', object: data.object.name, point: null, distance,
            depth: Math.min(...screenPoints.map(point => point.depth)) });
        }
      }
    }
    return candidates.sort((a, b) => a.distance - b.distance || a.depth - b.depth || a.object.localeCompare(b.object));
  }

  const data = objects.find(item => item.object.name === engine.state.active);
  if (!data) return candidates;
  const mode = engine.state.selectMode;
  if (mode === 'VERT') {
    for (const [index, id] of data.mesh.indexMap.verts.entries()) {
      const point = data.points.get(id), screen = project(view, point);
      if (!screen.visible) continue;
      const distance = Math.hypot(screen.x - position[0], screen.y - position[1]);
      if (distance > radius || (!xray && !visiblePoint(view, point, data.geometry))) continue;
      candidates.push({ type: 'VERT', index, point: point.slice(), distance, depth: screen.depth });
    }
  } else if (mode === 'EDGE') {
    for (const [index, edgeId] of data.mesh.indexMap.edges.entries()) {
      const [aId, bId] = data.mesh.edges.get(edgeId);
      const closest = closestEdge(view, position, data.points.get(aId), data.points.get(bId));
      if (!closest || closest.distance > radius || (!xray && !visiblePoint(view, closest.point, data.geometry))) continue;
      candidates.push({ type: 'EDGE', index, point: closest.point, distance: closest.distance, depth: closest.depth });
    }
  } else if (mode === 'FACE') {
    const pickRay = ray(view, ...position);
    const hits = rayHits(pickRay, data.geometry);
    const seen = new Set();
    for (const hit of hits) {
      if (seen.has(hit.face)) continue;
      seen.add(hit.face);
      const index = data.mesh.indexMap.faces.indexOf(hit.face);
      const point = pickRay.at(hit.distance, new Vector3());
      candidates.push({ type: 'FACE', index, point: point.toArray(), distance: 0, depth: hit.distance });
      if (!xray) break;
    }
    if (!candidates.length) {
      for (const [index, id] of data.mesh.indexMap.faces.entries()) {
        const cycle = data.mesh.faces.get(id);
        const center = cycle.reduce((sum, vert) => sum.add(new Vector3(...data.points.get(vert))), new Vector3())
          .divideScalar(cycle.length);
        const screen = project(view, center);
        const distance = Math.hypot(screen.x - position[0], screen.y - position[1]);
        if (screen.visible && distance <= radius && (xray || visiblePoint(view, center, data.geometry))) {
          candidates.push({ type: 'FACE', index, point: center.toArray(), distance, depth: screen.depth });
        }
      }
    }
  } else throw new RangeError('selectMode must be VERT, EDGE, or FACE');
  return candidates.sort((a, b) => a.distance - b.distance || a.depth - b.depth || a.index - b.index);
}

function operationName(options) {
  if (options.operation) return String(options.operation).toUpperCase();
  if (options.subtract || options.deselect) return 'SUBTRACT';
  if (options.toggle) return 'TOGGLE';
  if (options.extend || options.shift) return 'EXTEND';
  return 'SET';
}

function select(engine, hits, options = {}) {
  const operation = operationName(options);
  const domain = engine.state.mode === 'OBJECT' ? 'OBJECT' : engine.state.selectMode;
  return engine.execute('forma.select', { domain, ids: hits.map(hit => engine.state.mode === 'OBJECT'
    ? hit.object : hit.index), operation, active: hits[0]?.object ?? hits[0]?.index ?? null }).value;
}

function regionObjectHits(engine, view, testRegion, { xray = false } = {}) {
  const scene = objectData(engine), visibleHits = [];
  const allGeometry = scene.flatMap(item => item.geometry);
  for (const data of scene) {
    const screenPoints = [...data.points.values()].map(point => ({ point, screen: project(view, point) }))
      .filter(entry => entry.screen.visible && testRegion(entry.screen));
    if (!screenPoints.length) continue;
    const visible = xray ? screenPoints : screenPoints.filter(({ point }) => visiblePoint(view, point, allGeometry));
    if (visible.length) visibleHits.push(data.object.name);
  }
  return visibleHits;
}

function runRegion(engine, view, kind, shape, options = {}) {
  if (engine.state.mode === 'OBJECT') {
    let hits;
    if (kind === 'BOX') {
      const [x1, y1, x2, y2] = Array.isArray(shape) ? shape : [shape.x ?? shape.left ?? shape.x1,
        shape.y ?? shape.top ?? shape.y1,
        shape.width !== undefined ? (shape.x ?? shape.left ?? shape.x1) + shape.width : shape.right ?? shape.x2,
        shape.height !== undefined ? (shape.y ?? shape.top ?? shape.y1) + shape.height : shape.bottom ?? shape.y2];
      hits = regionObjectHits(engine, view, p => p.x >= Math.min(x1, x2) && p.x <= Math.max(x1, x2) &&
        p.y >= Math.min(y1, y2) && p.y <= Math.max(y1, y2), options);
    } else if (kind === 'CIRCLE') {
      const center = pixel(shape.center ?? shape[0]), radius = shape.radius ?? shape[1];
      hits = regionObjectHits(engine, view, p => Math.hypot(p.x - center[0], p.y - center[1]) <= radius, options);
    } else {
      const polygon = shape.map(pixel);
      hits = regionObjectHits(engine, view, p => pointInPolygon([p.x, p.y], polygon), options);
    }
    return select(engine, hits.map(object => ({ object })), options);
  }
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  if (!object) return select(engine, [], options);
  const mesh = editMesh(engine.state, object);
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  const regionOptions = { selectMode: engine.state.selectMode, xray: Boolean(options.xray), mode: 'SET' };
  if (kind === 'BOX') selectBoxRegion(mesh, view.projectView, shape, regionOptions);
  else if (kind === 'CIRCLE') {
    const center = shape.center ?? shape[0], radius = shape.radius ?? shape[1];
    selectCircleRegion(mesh, view.projectView, center, radius, regionOptions);
  } else selectLassoRegion(mesh, view.projectView, shape, regionOptions);
  const domain = domainName[engine.state.selectMode];
  const ids = [...mesh.selection[domain]].map(id => mesh.indexMap[domain].indexOf(id)).filter(id => id >= 0);
  return engine.execute('forma.select', { domain: engine.state.selectMode, ids,
    operation: operationName(options) }).value;
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    if ((polygon[i][1] > point[1]) !== (polygon[j][1] > point[1]) &&
        point[0] < (polygon[j][0] - polygon[i][0]) * (point[1] - polygon[i][1]) /
          (polygon[j][1] - polygon[i][1]) + polygon[i][0]) inside = !inside;
  }
  return inside;
}

export function pickAt(engine, view, screenPosition, options = {}) {
  const position = pixel(screenPosition);
  if (!position.every(Number.isFinite)) throw new RangeError('screen position must be finite');
  const radius = options.radius ?? 12;
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError('radius must be a non-negative pixel distance');
  const candidates = candidatesFor(engine, view.projectView, position, { ...options, radius });
  const previous = engine._formaPickCycle;
  const same = previous && Math.hypot(previous.position[0] - position[0], previous.position[1] - position[1]) <= 2 &&
    previous.signature === candidates.map(candidate => `${candidate.type}:${candidate.object ?? candidate.index}`).join('|');
  const cycle = same ? (previous.index + 1) % Math.max(1, candidates.length) : 0;
  engine._formaPickCycle = { position, signature: candidates.map(candidate => `${candidate.type}:${candidate.object ?? candidate.index}`).join('|'), index: cycle };
  const hit = candidates[cycle] ?? null;
  if (!hit) {
    if (operationName(options) === 'SET') select(engine, [], options);
    return null;
  }
  select(engine, [hit], options);
  return { ...hit, cycleIndex: cycle, cycleCount: candidates.length };
}

export const selectBox = (engine, view, rect, options) => runRegion(engine, view, 'BOX', rect, options);
export const selectCircle = (engine, view, center, radius, options) => runRegion(engine, view, 'CIRCLE', { center, radius }, options);
export const selectLasso = (engine, view, points, options) => runRegion(engine, view, 'LASSO', points, options);

