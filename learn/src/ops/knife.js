import { ShapeUtils, Vector2 } from 'three';
import { Mesh, interpolateVertexGroupWeights, toEdit } from '../mesh.js';
import { cross, faceNormal, unit } from './geometry.js';
import { knifeProjectView, matrixCamera } from './knife-project-view.js';

const EPS = 1e-9;
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mix = (a, b, t) => a.map((x, i) => x + t * (b[i] - x));
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const det = (a, b) => a[0] * b[1] - a[1] * b[0];
const clamp = x => Math.max(0, Math.min(1, x));

function camera(view) {
  if (view.projectionMatrix) return matrixCamera(view);
  const forward = unit(sub(view.target, view.position));
  const upHint = view.up ?? (Math.abs(forward[2]) < 1 - EPS ? [0, 0, 1] : [0, 1, 0]);
  const right = unit(cross(forward, upHint)), up = cross(right, forward);
  const perspective = view.ortho === undefined;
  const halfHeight = perspective ? Math.tan(view.fov * Math.PI / 360) : view.ortho;
  function project(point) {
    const offset = sub(point, view.position), z = dot(offset, forward);
    const scale = halfHeight * (perspective ? z : 1);
    return { xy: [dot(offset, right) / scale, dot(offset, up) / scale], z };
  }
  // Interpolate on a 3D edge from its fraction along the projected segment.
  function fraction(t, a, b) {
    return perspective ? t * a / ((1 - t) * b + t * a) : t;
  }
  return { project, fraction, perspective };
}

function edgeFraction(point, a, b) {
  const delta = sub(b, a);
  return clamp(dot(sub(point, a), delta) / (dot(delta, delta) || 1));
}

function boundary(point, cycle, projected) {
  for (const [i, a] of cycle.entries()) {
    const b = cycle[(i + 1) % cycle.length];
    const start = projected.get(a).xy, end = projected.get(b).xy;
    const t = edgeFraction(point, start, end);
    if (Math.hypot(...sub(point, mix(start, end, t))) <= EPS) return { a, b, t };
  }
}

function containsPoint(polygon, point) {
  let inside = false;
  for (const [i, a] of polygon.entries()) {
    const b = polygon[(i + 1) % polygon.length];
    if ((a[1] > point[1]) !== (b[1] > point[1]) &&
        point[0] < a[0] + (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}

// In screen space both orthographic depth and reciprocal perspective depth are
// affine over a planar face. Evaluate the nearest covering face between hits.
function visibleFace(point, faces) {
  let nearest = Infinity, face;
  for (const f of faces) {
    if (!containsPoint(f.xy, point)) continue;
    const depth = f.depth + dot(sub(point, f.origin), f.gradient);
    if (depth < nearest) { nearest = depth; face = f; }
  }
  return face;
}

// Recover a surface click in object coordinates using perspective-correct weights.
function surfaceData(xy, face, projected, mesh, perspective) {
  const [i, j, k] = face.triangle;
  const offset = sub(xy, face.xy[i]);
  const a = sub(face.xy[j], face.xy[i]), b = sub(face.xy[k], face.xy[i]);
  const u = det(offset, b) / det(a, b), v = det(a, offset) / det(a, b);
  const vertices = face.triangle.map(index => face.cycle[index]);
  const weights = [1 - u - v, u, v].map((w, n) => perspective ? w / projected.get(vertices[n]).z : w);
  const sum = weights.reduce((x, y) => x + y);
  const factors = weights.map(weight => weight / sum);
  return { vertices, factors, point: [0, 1, 2].map(axis =>
    vertices.reduce((x, id, n) => x + mesh.verts.get(id)[axis] * factors[n], 0)) };
}

function screenFaces(mesh, projected, perspective, excludeHidden = false) {
  const faces = [];
  for (const [id, cycle] of mesh.faces) {
    if (excludeHidden && mesh.hidden.faces.has(id)) continue;
    const xy = cycle.map(v => projected.get(v).xy);
    const depths = cycle.map(v => projected.get(v).z);
    if (depths.some(z => z <= 0)) continue;
    // Negative reciprocal depth increases with distance from the eye.
    const d = perspective ? depths.map(z => -1 / z) : depths;
    for (let i = 2; i < cycle.length; i++) {
      const a = sub(xy[i - 1], xy[0]), b = sub(xy[i], xy[0]), area = det(a, b);
      if (Math.abs(area) < EPS * EPS) continue;
      const da = d[i - 1] - d[0], db = d[i] - d[0];
      faces.push({ id, cycle, xy, triangle: [0, i - 1, i], origin: xy[0], depth: d[0],
        gradient: [(da * b[1] - db * a[1]) / area, (db * a[0] - da * b[0]) / area] });
      break;
    }
  }
  return faces;
}

function expandedCycle(mesh, cycle, splitEdges) {
  return cycle.flatMap((v, i) => {
    const edge = mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]);
    const splits = splitEdges.get(edge);
    if (!splits) return [v];
    const ordered = splits.toSorted((a, b) => a.t - b.t).map(hit => hit.vertex);
    return [v, ...(mesh.edges.get(edge)[0] === v ? ordered : ordered.reverse())];
  });
}

function splitBoundaryEdges(mesh, splitEdges) {
  for (const [edge, hits] of splitEdges) {
    const [start, end] = mesh.edges.get(edge);
    const selected = mesh.selection.edges.has(edge);
    const hidden = mesh.hidden.edges.has(edge);
    mesh.removeEdge(edge);
    const chain = [start, ...hits.sort((a, b) => a.t - b.t).map(h => h.vertex), end];
    for (let i = 1; i < chain.length; i++) {
      const id = mesh.addEdge(chain[i - 1], chain[i]);
      if (selected) mesh.selection.edges.add(id);
      if (hidden) mesh.hidden.edges.add(id);
    }
    if (selected) for (const h of hits) mesh.selection.verts.add(h.vertex);
    if (hidden) for (const h of hits) mesh.hidden.verts.add(h.vertex);
  }
}

// SceneLesson.knife records world-space edge targets, then _pixel and _screen
// project them and round to X11 mouse coordinates. The factory 1920x1080
// recording has an even-width view and a 952 px high WINDOW region (inferred
// from the captures). X11 y=0 maps to Blender y=height-1. Set regionHeight
// to zero for continuous geometric input without capture pixel quantization.
function click(point, world, mesh, projected, project, height) {
  const { xy } = project(point);
  if (!height) return xy;
  const half = height / 2;
  const pixel = [Math.round(xy[0] * half) / half, (Math.round((1 + xy[1]) * half) - 1 - half) / half];
  for (const [a, b] of mesh.edges.values()) {
    const start = world.get(a), end = world.get(b);
    const t = edgeFraction(point, start, end);
    if (Math.hypot(...sub(point, mix(start, end, t))) > EPS) continue;
    const left = projected.get(a).xy, right = projected.get(b).xy;
    if (t <= EPS || t >= 1 - EPS) return t <= EPS ? left : right;
    return mix(left, right, edgeFraction(pixel, left, right));
  }
  return pixel;
}

function crossings(start, end, mesh, projected, extra = []) {
  const line = sub(end, start), stops = [0, 1, ...extra];
  for (const [a, b] of mesh.edges.values()) {
    const left = projected.get(a), right = projected.get(b);
    if (left.z <= 0 || right.z <= 0) continue;
    const edge = sub(right.xy, left.xy), offset = sub(left.xy, start);
    const area = det(line, edge);
    if (Math.abs(area) <= EPS * Math.hypot(...line) * Math.hypot(...edge)) {
      if (Math.abs(det(offset, line)) <= EPS * Math.hypot(...line)) {
        stops.push(edgeFraction(left.xy, start, end), edgeFraction(right.xy, start, end));
      }
      continue;
    }
    const t = det(offset, edge) / area, u = det(offset, line) / area;
    if (t > 0 && t < 1 && u >= -EPS && u <= 1 + EPS) stops.push(t);
  }
  return stops.sort((a, b) => a - b).filter((t, i) => !i || t - stops[i - 1] > EPS);
}

function splitFaces(mesh, paths, splitEdges) {
  const affected = new Set(paths.keys());
  for (const edge of splitEdges.keys()) for (const f of mesh.facesOfEdge(edge)) affected.add(f);
  const selectedFaces = new Set(mesh.selection.faces);
  const cycles = new Map();
  for (const f of affected) {
    const cycle = mesh.faces.get(f);
    const materialIndex = mesh.materialIndices.get(f) ?? 0;
    cycles.set(f, { materialIndex, smooth: mesh.smoothFaces.has(f), cycle: expandedCycle(mesh, cycle, splitEdges) });
    mesh.removeFace(f);
  }
  splitBoundaryEdges(mesh, splitEdges);
  for (const [f, { cycle, materialIndex, smooth }] of cycles) {
    const pieces = [cycle];
    for (const path of paths.get(f) ?? []) {
      const start = path[0], end = path.at(-1);
      const index = pieces.findIndex(piece => piece.includes(start) && piece.includes(end));
      if (index < 0) throw new RangeError('Crossing cuts within one face');
      const piece = pieces[index], i = piece.indexOf(start);
      const ordered = [...piece.slice(i), ...piece.slice(0, i)], j = ordered.indexOf(end);
      const inner = path.slice(1, -1);
      pieces.splice(index, 1, [...ordered.slice(0, j + 1), ...inner.toReversed()],
        [...ordered.slice(j), start, ...inner]);
    }
    for (const piece of pieces) {
      const id = mesh.addFace(piece, materialIndex);
      if (smooth) mesh.smoothFaces.add(id);
      if (selectedFaces.has(f)) {
        mesh.selection.faces.add(id);
        piece.forEach((v, i) => {
          mesh.selection.verts.add(v);
          mesh.selection.edges.add(mesh.edgeBetween(v, piece[(i + 1) % piece.length]));
        });
      }
    }
  }
}

function boundarySplitVertex(mesh, { a, b, t }, cam, projected, splitEdges, intersectEdge) {
  if (t <= EPS) return a;
  if (t >= 1 - EPS) return b;
  const edge = mesh.edgeBetween(a, b);
  t = cam.fraction(t, projected.get(a).z, projected.get(b).z);
  const [first, last] = mesh.edges.get(edge);
  if (first !== a) t = 1 - t;
  const intersection = intersectEdge?.(first, last);
  if (intersection) t = intersection.t;
  if (!splitEdges.has(edge)) splitEdges.set(edge, []);
  const hits = splitEdges.get(edge);
  const hit = hits.find(h => Math.abs(h.t - t) <= EPS);
  if (hit) return hit.vertex;
  const id = mesh.addVert(intersection?.point ?? mix(mesh.verts.get(first), mesh.verts.get(last), t));
  interpolateVertexGroupWeights(mesh, [first, last], [1 - t, t], id);
  hits.push({ t, vertex: id });
  return id;
}

// Commit boundary-to-boundary paths on visible planar faces. An interior click
// can bend an open path. A pending path has no effect until it exits the face.
export function knifeCut(baseMesh, { points = [], view, confirmed = true }) {
  if (!confirmed || points.length < 2) return baseMesh;
  const mesh = Object.assign(new Mesh(), structuredClone(baseMesh));
  const cam = camera(view);
  const edit = toEdit(mesh);
  const world = new Map(Array.from(mesh.verts.keys(), (v, i) => [v, edit.verts[i]]));
  const projected = new Map(Array.from(world, ([v, p]) => [v, cam.project(p)]));
  let faces = screenFaces(mesh, projected, cam.perspective);
  const height = view.regionHeight ?? (view.projectionMatrix ? 0 : 952);
  const clicks = points.map(p => click(p, world, mesh, projected, cam.project, height));
  const paths = new Map(), splitEdges = new Map();
  const vertex = hit => boundarySplitVertex(mesh, hit, cam, projected, splitEdges);

  let pending;
  for (let i = 1; i < clicks.length; i++) {
    const start = clicks[i - 1], end = clicks[i];
    if (Math.hypot(...sub(end, start)) <= EPS) continue;
    const stops = crossings(start, end, mesh, projected);
    for (let k = 1; k < stops.length; k++) {
      const middle = mix(start, end, (stops[k - 1] + stops[k]) / 2);
      const face = visibleFace(middle, faces);
      if (!face || boundary(middle, face.cycle, projected)) { pending = undefined; continue; }
      const from = mix(start, end, stops[k - 1]), to = mix(start, end, stops[k]);
      const entry = boundary(from, face.cycle, projected);
      const exit = boundary(to, face.cycle, projected);
      if (entry) pending = { face, entry, from, interior: [] };
      if (pending?.face !== face) { pending = undefined; continue; }
      if (exit) {
        if (Math.hypot(...sub(pending.from, to)) > EPS) {
          const a = vertex(pending.entry), b = vertex(exit);
          const inner = pending.interior.map(({ point, vertices, factors }) => {
            const id = mesh.addVert(point);
            interpolateVertexGroupWeights(mesh, vertices, factors, id);
            return id;
          });
          if (!paths.has(face.id)) paths.set(face.id, []);
          paths.get(face.id).push([a, ...inner, b]);
        }
        pending = undefined;
      } else if (k === stops.length - 1) {
        pending.interior.push(surfaceData(end, face, projected, mesh, cam.perspective));
      }
    }
    if (!pending && paths.size) {
      splitFaces(mesh, paths, splitEdges);
      paths.clear();
      splitEdges.clear();
      if (i + 1 < clicks.length) {
        const coordinates = toEdit(mesh).verts;
        Array.from(mesh.verts.keys()).forEach((v, n) => projected.set(v, cam.project(coordinates[n])));
        faces = screenFaces(mesh, projected, cam.perspective);
      }
    }
  }
  if (paths.size) splitFaces(mesh, paths, splitEdges);
  return mesh;
}

function segmentFraction(start, end, a, b) {
  const line = sub(end, start), edge = sub(b, a), offset = sub(a, start);
  const area = det(line, edge);
  if (Math.abs(area) <= EPS * Math.hypot(...line) * Math.hypot(...edge)) return;
  const t = det(offset, edge) / area, u = det(offset, line) / area;
  if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) return clamp(t);
}

// BMesh finds bridges in the plane of the face. For a closed island it casts
// rays out from the leftmost and rightmost vertices, trying the closest end
// of the edge it hits first. Break ties toward the bottom of the plane.
function bridgeIslands(links, adjacent, xy, boundaryCycle, cuts) {
  const polygon = boundaryCycle.map(v => xy.get(v));
  const boundaryVertices = new Set(boundaryCycle);
  const cutNeighbors = new Map();
  for (const [a, b] of cuts) for (const [v, next] of [[a, b], [b, a]]) {
    if (!cutNeighbors.has(v)) cutNeighbors.set(v, new Set());
    cutNeighbors.get(v).add(next);
  }
  const visited = new Set(), islands = [];
  for (const start of cutNeighbors.keys()) {
    if (visited.has(start)) continue;
    const island = new Set([start]);
    for (const v of island) {
      visited.add(v);
      for (const next of cutNeighbors.get(v)) island.add(next);
    }
    islands.push(island);
  }
  const byExtreme = direction => (a, b) => {
    const [ax, ay] = xy.get(a), [bx, by] = xy.get(b);
    return Math.abs(ax - bx) > EPS ? direction * (ax - bx) : ay - by;
  };
  const distance = (a, b) => Math.hypot(...sub(xy.get(a), xy.get(b)));

  function connect(start, direction, island, excluded) {
    const p = xy.get(start);
    let firstDistance = Infinity, hit = [];
    for (const [a, b] of links) {
      if (island.has(a) && island.has(b)) continue;
      const [ax, ay] = xy.get(a), [bx, by] = xy.get(b);
      if (ay === by) continue;
      const t = (p[1] - ay) / (by - ay);
      const d = direction * (ax + t * (bx - ax) - p[0]);
      if (t >= 0 && t <= 1 && d > EPS && d < firstDistance) {
        firstDistance = d;
        hit = [a, b].sort((a, b) => distance(start, a) - distance(start, b));
      }
    }
    const nearby = [...adjacent.keys()].sort((a, b) => distance(start, a) - distance(start, b));
    const end = [...new Set([...hit, ...nearby])].find(v => {
      if (v === start || v === excluded || island.has(v) || adjacent.get(start).has(v)) return false;
      const q = xy.get(v);
      if (!containsPoint(polygon, mix(p, q, 0.5))) return false;
      return !links.some(([a, b]) => {
        const left = xy.get(a), right = xy.get(b);
        const fraction = segmentFraction(p, q, left, right);
        if (fraction !== undefined) return fraction > EPS && fraction < 1 - EPS;
        return [a, b].some(endpoint => endpoint !== start && endpoint !== v &&
          Math.hypot(...sub(xy.get(endpoint), mix(p, q, edgeFraction(xy.get(endpoint), p, q)))) <= EPS);
      });
    });
    if (end === undefined) return;
    links.push([start, end]);
    adjacent.get(start).add(end);
    adjacent.get(end).add(start);
    return end;
  }

  for (const island of islands) {
    const anchors = [...island].filter(v => boundaryVertices.has(v));
    if (anchors.length > 1) continue;
    const left = [...island].sort(byExtreme(1))[0], right = [...island].sort(byExtreme(-1))[0];
    if (!anchors.length) {
      const end = connect(left, -1, island);
      connect(right, 1, island, end);
    } else {
      const [anchor] = anchors;
      if (distance(anchor, left) > distance(anchor, right)) connect(left, -1, island);
      else connect(right, 1, island);
    }
  }
  // Occlusion can leave an endpoint inside a face even when the cutter closes.
  for (const [vertex, neighbors] of adjacent) {
    if (neighbors.size === 1) connect(vertex, 1, new Set([vertex, ...neighbors]));
  }
}

function facePartitions(mesh, face, cycle, cuts) {
  const normal = faceNormal(mesh, face);
  const horizontal = Math.hypot(normal[0], normal[1]);
  const x = horizontal > EPS ? [normal[1] / horizontal, -normal[0] / horizontal, 0] : [Math.sign(normal[2]), 0, 0];
  const y = cross(normal, x);
  const links = [...cycle.map((v, i) => [v, cycle[(i + 1) % cycle.length]]), ...cuts];
  const xy = new Map(), adjacent = new Map();
  for (const [a, b] of links) for (const [v, next] of [[a, b], [b, a]]) {
    if (!xy.has(v)) {
      const p = mesh.verts.get(v);
      xy.set(v, [dot(x, p), dot(y, p)]);
      adjacent.set(v, new Set());
    }
    adjacent.get(v).add(next);
  }
  bridgeIslands(links, adjacent, xy, cycle, cuts);
  const neighbors = new Map([...adjacent].map(([v, ids]) => {
    const angle = other => {
      const [dx, dy] = sub(xy.get(other), xy.get(v));
      return Math.atan2(dy, dx);
    };
    return [v, [...ids].sort((a, b) => angle(a) - angle(b))];
  }));

  // Walk directed edges with the bounded face on the left.
  const origin = xy.get(cycle[0]);
  const triangleArea = (a, b) => det(sub(xy.get(a), origin), sub(xy.get(b), origin));
  const boundaryArea = cycle.reduce((area, v, i) => area + triangleArea(v, cycle[(i + 1) % cycle.length]), 0);
  const visited = new Set(), pieces = [];
  let coveredArea = 0;
  for (const [v, ids] of neighbors) for (const next of ids) {
    if (visited.has(`${v},${next}`)) continue;
    let a = v, b = next, area = 0;
    const piece = [];
    do {
      visited.add(`${a},${b}`);
      piece.push(a);
      area += triangleArea(a, b);
      const incident = neighbors.get(b);
      const turn = incident[(incident.indexOf(a) + incident.length - 1) % incident.length];
      [a, b] = [b, turn];
    } while (a !== v || b !== next);
    if (area > 0 && piece.length >= 3 && new Set(piece).size === piece.length) {
      pieces.push(piece);
      coveredArea += area;
    }
  }
  return Math.abs(coveredArea - boundaryArea) <= EPS * boundaryArea ? pieces : [];
}

export function knifeProject(baseMesh, { points = [], view, cut_through = false }, toWorld = point => point) {
  if (!view || points.length < 2) return baseMesh;
  const cam = camera(view);
  const cutter = points.map(point => cam.project(point, true).xy);
  if (cutter.length < 4 || Math.hypot(...sub(cutter[0], cutter.at(-1))) > EPS) {
    return knifeCut(baseMesh, { points, view });
  }
  const mesh = baseMesh.copy();
  const world = new Map([...mesh.verts].map(([v, point]) => [v, toWorld(point)]));
  const projected = new Map([...world].map(([v, point]) => [v, cam.project(point)]));
  const faces = screenFaces(mesh, projected, cam.perspective, true);
  const matrixView = view.projectionMatrix && knifeProjectView(view, cam, faces, world, mesh.verts);
  const snapped = [];
  if (matrixView) {
    for (const point of points) snapped.push(matrixView.snap(point, snapped.at(-1)));
  }
  // Knife projects the snapped 3D endpoints back to the region before testing
  // the cut against mesh edges and casting its per-face hit rays.
  const contour = matrixView ? snapped.map(point => cam.project(point).xy) : cutter;
  const splitEdges = new Map(), cuts = new Map(), interiors = new Map();
  function cutVertex(point, face, intersectEdge) {
    const hit = boundary(point, face.cycle, projected);
    if (hit) {
      const id = boundarySplitVertex(mesh, hit, cam, projected, splitEdges, intersectEdge);
      if (!projected.has(id)) projected.set(id, matrixView ? { xy: point } : cam.project(toWorld(mesh.verts.get(id))));
      return id;
    }
    if (!interiors.has(face.id)) interiors.set(face.id, []);
    const vertices = interiors.get(face.id);
    const existing = vertices.find(v => Math.hypot(...sub(point, projected.get(v).xy)) <= EPS);
    if (existing !== undefined) return existing;
    const surface = matrixView?.surface(point, face) ?? surfaceData(point, face, projected, mesh, cam.perspective);
    const id = mesh.addVert(surface.point);
    interpolateVertexGroupWeights(mesh, surface.vertices, surface.factors, id);
    projected.set(id, matrixView ? { xy: point } : cam.project(toWorld(surface.point)));
    vertices.push(id);
    return id;
  }

  for (let i = 1; i < contour.length; i++) {
    const start = contour[i - 1], end = contour[i];
    if (Math.hypot(...sub(end, start)) <= EPS) continue;
    const intersectEdge = matrixView ? (a, b) => matrixView.edge(snapped[i - 1], snapped[i], a, b) : undefined;
    const intersections = [];
    for (let j = 1; j < contour.length; j++) {
      if (i === j) continue;
      const t = segmentFraction(start, end, contour[j - 1], contour[j]);
      if (t > EPS && t < 1 - EPS) intersections.push(t);
    }
    const stops = crossings(start, end, mesh, projected, intersections);
    const intervals = new Map();
    for (let j = 1; j < stops.length; j++) {
      const from = stops[j - 1], to = stops[j];
      const middle = mix(start, end, (from + to) / 2);
      const reached = cut_through ? faces.filter(face => containsPoint(face.xy, middle)) : [visibleFace(middle, faces)];
      for (const face of reached) {
        if (!face || boundary(middle, face.cycle, projected)) continue;
        if (!intervals.has(face)) intervals.set(face, []);
        const parts = intervals.get(face), last = parts.at(-1);
        if (last?.[1] === from && !intersections.some(t => Math.abs(t - from) <= EPS)) last[1] = to;
        else parts.push([from, to]);
      }
    }
    for (const [face, parts] of intervals) for (const [from, to] of parts) {
      const a = cutVertex(mix(start, end, from), face, intersectEdge);
      const b = cutVertex(mix(start, end, to), face, intersectEdge);
      if (a === b) continue;
      if (!cuts.has(face.id)) cuts.set(face.id, []);
      cuts.get(face.id).push([a, b]);
    }
  }

  const affected = new Set(cuts.keys());
  for (const edge of splitEdges.keys()) for (const face of mesh.facesOfEdge(edge)) affected.add(face);
  const sources = new Map();
  const parts = [];
  for (const [face, existing] of mesh.faces) {
    if (!affected.has(face)) {
      sources.set(face, face);
      continue;
    }
    const cycle = expandedCycle(mesh, existing, splitEdges);
    const partitions = cuts.has(face) ? facePartitions(mesh, face, cycle, cuts.get(face)) : [cycle];
    parts.push({ face, material: mesh.materialIndices.get(face) ?? 0, smooth: mesh.smoothFaces.has(face),
      hidden: mesh.hidden.faces.has(face), cycles: partitions.length ? partitions : [cycle], selectable: partitions.length > 0 });
  }
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  mesh.activeElement = null;
  for (const { face } of parts) mesh.removeFace(face);
  splitBoundaryEdges(mesh, splitEdges);
  for (const { face, material, smooth, hidden, cycles, selectable } of parts) for (const cycle of cycles) {
    const id = mesh.addFace(cycle, material);
    mesh.setFaceSmooth(id, smooth);
    if (hidden) mesh.hidden.faces.add(id);
    if (selectable) sources.set(id, face);
  }
  for (const vertices of interiors.values()) for (const v of vertices) {
    if (mesh.vertexEdges.get(v).size === 0) mesh.removeVert(v);
  }
  for (const [id, face] of sources) {
    if (mesh.hidden.faces.has(id)) continue;
    const polygon = mesh.faces.get(id).map(v => new Vector2(...projected.get(v).xy));
    const [triangle] = ShapeUtils.triangulateShape(polygon, []);
    if (!triangle) continue;
    const point = triangle.reduce((p, i) => [p[0] + polygon[i].x / 3, p[1] + polygon[i].y / 3], [0, 0]);
    if (!containsPoint(cutter, point) || (!cut_through && visibleFace(point, faces)?.id !== face)) continue;
    mesh.selection.faces.add(id);
    mesh.faces.get(id).forEach((v, i, cycle) => {
      mesh.selection.verts.add(v);
      mesh.selection.edges.add(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]));
    });
  }
  return mesh;
}
