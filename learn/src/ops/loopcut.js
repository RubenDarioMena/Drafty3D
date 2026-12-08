import { Mesh, interpolateVertexGroupWeights } from '../mesh.js';
import { faceNormal, unit } from './geometry.js';

const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

const falloffs = {
  LINEAR: () => 0,
  SMOOTH: x => x * x * (3 - 2 * x),
  SPHERE: x => Math.sqrt(x * (2 - x)),
  ROOT: Math.sqrt,
  SHARP: x => x * x,
  INVERSE_SQUARE: x => x * (2 - x),
};

function vertexNormal(mesh, v) {
  const faces = new Set();
  for (const edge of mesh.vertexEdges.get(v)) for (const f of mesh.facesOfEdge(edge)) faces.add(f);
  const sum = [0, 0, 0];
  for (const f of faces) {
    const cycle = mesh.faces.get(f), i = cycle.indexOf(v);
    const ray = j => unit(sub(mesh.verts.get(cycle[j]), mesh.verts.get(v)));
    const cosine = dot(ray((i + cycle.length - 1) % cycle.length), ray((i + 1) % cycle.length));
    const angle = Math.acos(Math.max(-1, Math.min(1, cosine)));
    faceNormal(mesh, f).forEach((x, j) => { sum[j] += angle * x; });
  }
  return unit(sum);
}

// Circular arc through both endpoints, tangent to the first endpoint's plane.
// Reflecting its normal across the chord midpoint gives the other radial normal.
function arc(a, b, normal, t) {
  const chord = sub(b, a), direction = unit(chord);
  const axial = dot(direction, normal);
  const radial = normal.map((x, i) => x - axial * direction[i]);
  if (4 * axial * axial < 1e-5 || Math.hypot(...radial) < 1e-8) return mix(a, b, t);
  const halfAngle = Math.asin(Math.min(1, Math.abs(axial)));
  const angle = (2 * t - 1) * halfAngle;
  const along = (1 + Math.sin(angle) / Math.abs(axial)) / 2;
  const rise = Math.hypot(...chord) * (Math.cos(halfAngle) - Math.cos(angle)) / (2 * axial);
  const outward = unit(radial);
  return a.map((x, i) => x + along * chord[i] + rise * outward[i]);
}

function smoothRail(mesh, start, end, smoothness, falloff) {
  const a = mesh.verts.get(start), b = mesh.verts.get(end);
  if (!smoothness) return t => mix(a, b, t);
  const na = vertexNormal(mesh, start), nb = vertexNormal(mesh, end);
  // Loop Cut uses even smoothing: compensate for the angle between endpoint normals.
  const projection = Math.abs(dot(na, unit(na.map((x, i) => x + nb[i]))));
  const strength = projection > 1e-8 ? smoothness / projection : smoothness;
  return t => {
    const curve = mix(arc(a, b, na, t), arc(b, a, nb, 1 - t), t);
    return mix(mix(a, b, t), curve, strength * (1 + falloffs[falloff](2 * Math.min(t, 1 - t))));
  };
}

// Orient all rails from the same side of the strip, independent of the click.
function railsOf(mesh, ring) {
  let first = Infinity;
  for (const edge of ring) first = Math.min(first, edge);
  const rails = new Map([[first, mesh.edges.get(first)]]);
  for (const [edge, [start]] of rails) {
    for (const face of mesh.facesOfEdge(edge)) {
      const cycle = mesh.faces.get(face);
      if (cycle.length !== 4) continue;
      const i = cycle.findIndex((v, j) => mesh.edgeBetween(v, cycle[(j + 1) % 4]) === edge);
      const a = cycle[(i + 3) % 4], b = cycle[(i + 2) % 4];
      const opposite = mesh.edgeBetween(a, b);
      if (ring.has(opposite) && !rails.has(opposite)) rails.set(opposite, cycle[i] === start ? [a, b] : [b, a]);
    }
  }
  return rails;
}

export function loopCut(baseMesh, { edge, numberCuts = 1, smoothness = 0, falloff = 'INVERSE_SQUARE', edgeSlide = 0 }) {
  if (!Number.isSafeInteger(numberCuts) || numberCuts < 1 || !Number.isFinite(smoothness) ||
      !Number.isFinite(edgeSlide) || !Object.hasOwn(falloffs, falloff)) throw new RangeError('Invalid loop cut');
  const rails = railsOf(baseMesh, baseMesh.edgeRing(edge));
  const mesh = Object.assign(new Mesh(), structuredClone(baseMesh));
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  const paths = new Map(), faces = new Set(), createdBySource = new Map();
  const rememberFace = (source, id) => {
    const children = createdBySource.get(source) ?? [];
    children.push(id);
    createdBySource.set(source, children);
  };
  for (const [id, [start, end]] of rails) {
    const a = mesh.verts.get(start), b = mesh.verts.get(end);
    const pointAt = smoothRail(baseMesh, start, end, smoothness, falloff);
    const points = [a];
    for (let k = 1; k <= numberCuts; k++) points.push(pointAt(k / (numberCuts + 1)));
    points.push(b);
    const path = [start];
    for (let k = 1; k <= numberCuts; k++) {
      // Positive slide moves toward the start of the oriented rail.
      const target = points[k - Math.sign(edgeSlide)];
      const v = mesh.addVert(mix(points[k], target, Math.min(1, Math.abs(edgeSlide))));
      interpolateVertexGroupWeights(mesh, [start, end], [1 - k / (numberCuts + 1), k / (numberCuts + 1)], v);
      path.push(v);
      mesh.selection.verts.add(v);
    }
    paths.set(id, [...path, end]);
    for (const f of mesh.facesOfEdge(id)) faces.add(f);
  }

  function pathFrom(a, b) {
    const path = paths.get(baseMesh.edgeBetween(a, b));
    if (!path) return [a, b];
    return path[0] === a ? path : path.toReversed();
  }

  for (const f of faces) {
    const cycle = baseMesh.faces.get(f), n = cycle.length;
    const materialIndex = baseMesh.materialIndices.get(f) ?? 0;
    const smooth = baseMesh.smoothFaces.has(f);
    mesh.removeFace(f);
    const i = cycle.findIndex((a, j) => paths.has(baseMesh.edgeBetween(a, cycle[(j + 1) % n])));
    if (n !== 4 || !paths.has(baseMesh.edgeBetween(cycle[(i + 2) % n], cycle[(i + 3) % n]))) {
      // The ring stops here, but the adjacent polygon must share the split edge.
      const child = mesh.addFace(cycle.flatMap((v, j) => pathFrom(v, cycle[(j + 1) % n]).slice(0, -1)), materialIndex);
      if (smooth) mesh.smoothFaces.add(child);
      rememberFace(f, child);
      continue;
    }
    const left = pathFrom(cycle[i], cycle[(i + 1) % 4]);
    const right = pathFrom(cycle[(i + 3) % 4], cycle[(i + 2) % 4]);
    for (let k = 1; k < left.length; k++) {
      const child = mesh.addFace([left[k - 1], left[k], right[k], right[k - 1]], materialIndex);
      if (smooth) mesh.smoothFaces.add(child);
      rememberFace(f, child);
      if (k <= numberCuts) mesh.selection.edges.add(mesh.edgeBetween(left[k], right[k]));
    }
  }
  for (const [id, path] of paths) {
    mesh.removeEdge(id);
    if (!faces.size) for (let k = 1; k < path.length; k++) mesh.addEdge(path[k - 1], path[k]);
  }

  // BMesh keeps the last child on each source-face slot, then appends the
  // remaining split faces in reverse source order.
  const sourceFaces = [...baseMesh.faces];
  const cutVertices = new Set([...paths.values()].flatMap(path => path.slice(1, -1)));
  const rotateTo = (cycle, vertex) => {
    const index = cycle.indexOf(vertex);
    return index > 0 ? [...cycle.slice(index), ...cycle.slice(0, index)] : cycle;
  };
  const orderedFaces = [];
  for (const [source] of sourceFaces) {
    const children = createdBySource.get(source);
    if (!children?.length) {
      if (mesh.faces.has(source)) orderedFaces.push(source);
      continue;
    }
    const primary = children.at(-1), cycle = mesh.faces.get(primary);
    const firstCut = cycle.filter(vertex => cutVertices.has(vertex)).sort((a, b) => a - b)[0];
    mesh.faces.set(primary, rotateTo(cycle, firstCut));
    orderedFaces.push(primary);
  }
  for (const [source] of sourceFaces.toReversed()) {
    const children = createdBySource.get(source);
    if (!children?.length) continue;
    for (const child of children.slice(0, -1).toReversed()) {
      const cycle = mesh.faces.get(child), original = cycle.filter(vertex => baseMesh.verts.has(vertex));
      mesh.faces.set(child, rotateTo(cycle, Math.min(...original)));
      orderedFaces.push(child);
    }
  }
  for (const face of mesh.faces.keys()) if (!orderedFaces.includes(face)) orderedFaces.push(face);
  mesh.faces = new Map(orderedFaces.map(face => [face, mesh.faces.get(face)]));

  // Retain each source edge's BMesh slot for the segment ending at its second
  // stored vertex, followed by the other split segments and the cut edges.
  const orderedEdges = [], seenEdges = new Set();
  const appendEdge = edgeId => {
    if (edgeId !== undefined && mesh.edges.has(edgeId) && !seenEdges.has(edgeId)) {
      seenEdges.add(edgeId);
      orderedEdges.push(edgeId);
    }
  };
  for (const [sourceEdge, [a, b]] of baseMesh.edges) {
    const path = paths.get(sourceEdge);
    const neighbor = path ? path[path[0] === b ? 1 : path.length - 2] : a;
    appendEdge(mesh.edgeBetween(b, neighbor));
  }
  for (const [sourceEdge] of baseMesh.edges) {
    const path = paths.get(sourceEdge);
    if (!path) continue;
    const [a] = baseMesh.edges.get(sourceEdge);
    const orderedPath = path[0] === a ? path : path.toReversed();
    for (let index = 0; index < orderedPath.length - 1; index++) {
      appendEdge(mesh.edgeBetween(orderedPath[index], orderedPath[index + 1]));
    }
  }
  for (const [source, cycle] of sourceFaces.toReversed()) {
    const railPaths = cycle.map((vertex, index) => paths.get(baseMesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length])))
      .filter(Boolean);
    if (railPaths.length < 2) continue;
    for (let cut = 1; cut < Math.min(...railPaths.map(path => path.length)) - 1; cut++) {
      appendEdge(mesh.edgeBetween(railPaths[0][cut], railPaths[1][cut]));
    }
  }
  for (const edgeId of mesh.edges.keys()) appendEdge(edgeId);
  mesh.edges = new Map(orderedEdges.map(edgeId => [edgeId, mesh.edges.get(edgeId)]));
  return mesh;
}

export const redo = loopCut;
