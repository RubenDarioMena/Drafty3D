import { Mesh, interpolateVertexGroupWeights, toEdit } from '../mesh.js';
import { cross, unit } from './geometry.js';

const EPS = 1e-9;
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mix = (a, b, t) => a.map((x, i) => x + t * (b[i] - x));
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const det = (a, b) => a[0] * b[1] - a[1] * b[0];
const clamp = x => Math.max(0, Math.min(1, x));

function camera(view) {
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

// In screen space both orthographic depth and reciprocal perspective depth are
// affine over a planar face. Evaluate the nearest covering face between hits.
function visibleFace(point, faces) {
  let nearest = Infinity, face;
  for (const f of faces) {
    const offset = sub(point, f.origin);
    let inside = false;
    for (const [i, a] of f.xy.entries()) {
      const b = f.xy[(i + 1) % f.xy.length];
      if ((a[1] > point[1]) !== (b[1] > point[1]) &&
          point[0] < a[0] + (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1])) inside = !inside;
    }
    if (!inside) continue;
    const depth = f.depth + dot(offset, f.gradient);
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

function screenFaces(mesh, projected, perspective) {
  const faces = [];
  for (const [id, cycle] of mesh.faces) {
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

function crossings(start, end, mesh, projected) {
  const line = sub(end, start), stops = [0, 1];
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
    cycles.set(f, { materialIndex, smooth: mesh.smoothFaces.has(f), cycle: cycle.flatMap((v, i) => {
      const edge = mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]);
      const splits = splitEdges.get(edge);
      if (!splits) return [v];
      const ordered = splits.toSorted((a, b) => a.t - b.t).map(hit => hit.vertex);
      return [v, ...(mesh.edges.get(edge)[0] === v ? ordered : ordered.reverse())];
    }) });
    mesh.removeFace(f);
  }
  for (const [edge, hits] of splitEdges) {
    const [start, end] = mesh.edges.get(edge);
    const selected = mesh.selection.edges.has(edge);
    mesh.removeEdge(edge);
    const chain = [start, ...hits.sort((a, b) => a.t - b.t).map(h => h.vertex), end];
    for (let i = 1; i < chain.length; i++) {
      const id = mesh.addEdge(chain[i - 1], chain[i]);
      if (selected) mesh.selection.edges.add(id);
    }
    if (selected) for (const h of hits) mesh.selection.verts.add(h.vertex);
  }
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
  const clicks = points.map(p => click(p, world, mesh, projected, cam.project, view.regionHeight ?? 952));
  const paths = new Map(), splitEdges = new Map();
  function vertex({ a, b, t }) {
    if (t <= EPS) return a;
    if (t >= 1 - EPS) return b;
    const edge = mesh.edgeBetween(a, b);
    t = cam.fraction(t, projected.get(a).z, projected.get(b).z);
    const [first, last] = mesh.edges.get(edge);
    if (first !== a) t = 1 - t;
    if (!splitEdges.has(edge)) splitEdges.set(edge, []);
    const hits = splitEdges.get(edge);
    const hit = hits.find(h => Math.abs(h.t - t) <= EPS);
    if (hit) return hit.vertex;
    const id = mesh.addVert(mix(mesh.verts.get(first), mesh.verts.get(last), t));
    interpolateVertexGroupWeights(mesh, [first, last], [1 - t, t], id);
    hits.push({ t, vertex: id });
    return id;
  }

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
