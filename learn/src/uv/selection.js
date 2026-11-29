import { uvIslands } from './islands.js';

function layerOf(mesh) { return mesh.activeUVLayer ? mesh.uvLayers?.get(mesh.activeUVLayer) : null; }
function refsOf(mesh) {
  const layer = layerOf(mesh), refs = [];
  for (const [faceId, face] of mesh.faces) {
    const uv = layer?.get(faceId);
    if (!uv || uv.length !== face.length) continue;
    for (let corner = 0; corner < face.length; corner++) refs.push({ faceId, face, corner, vertex: face[corner], uv: uv[corner] });
  }
  return refs;
}
function selected(mesh) { return refsOf(mesh).filter(ref => mesh.uvSelection?.get(ref.faceId)?.[ref.corner]); }
function flags(mesh, faceId, length) {
  if (!(mesh.uvSelection instanceof Map)) mesh.uvSelection = new Map();
  let value = mesh.uvSelection.get(faceId);
  if (!value || value.length !== length) mesh.uvSelection.set(faceId, value = Array.from({ length }, (_, i) => Boolean(value?.[i])));
  mesh.uvSelectionExplicit = true;
  return value;
}
function edgeFlags(mesh, faceId, length) {
  if (!(mesh.uvEdgeSelection instanceof Map)) mesh.uvEdgeSelection = new Map();
  let value = mesh.uvEdgeSelection.get(faceId);
  if (!value || value.length !== length) mesh.uvEdgeSelection.set(faceId, value = Array.from({ length }, (_, i) => Boolean(value?.[i])));
  mesh.uvEdgeSelectionExplicit = true;
  return value;
}
function same(a, b, epsilon = 1e-6) { return Math.abs(a[0] - b[0]) <= epsilon && Math.abs(a[1] - b[1]) <= epsilon; }
function refKey(ref) { return `${ref.faceId}:${ref.corner}`; }

function uvVertexGraph(mesh) {
  const refs = refsOf(mesh), byFace = new Map(), byKey = new Map(refs.map(ref => [refKey(ref), ref]));
  for (const ref of refs) {
    if (!byFace.has(ref.faceId)) byFace.set(ref.faceId, []);
    byFace.get(ref.faceId).push(ref);
  }
  const graph = new Map(refs.map(ref => [refKey(ref), new Set()]));
  for (const faceRefs of byFace.values()) for (let i = 0; i < faceRefs.length; i++) {
    const a = faceRefs[i], b = faceRefs[(i + 1) % faceRefs.length];
    graph.get(refKey(a)).add(refKey(b)); graph.get(refKey(b)).add(refKey(a));
  }
  for (const [edgeId, incident] of mesh.edgeFaces ?? []) {
    const [a, b] = mesh.edges.get(edgeId) ?? [];
    const faces = [...incident];
    for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
      const left = byFace.get(faces[i]) ?? [], right = byFace.get(faces[j]) ?? [];
      for (const vertex of [a, b]) {
        const l = left.find(ref => ref.vertex === vertex), r = right.find(ref => ref.vertex === vertex);
        if (l && r && same(l.uv, r.uv)) { graph.get(refKey(l)).add(refKey(r)); graph.get(refKey(r)).add(refKey(l)); }
      }
    }
  }
  return { refs, byKey, graph };
}

function applyStickyRefs(mesh, candidates, mode = 'DISABLED') {
  mode = String(mode).toUpperCase();
  if (!['DISABLED', 'SHARED_LOCATION', 'SHARED_VERTEX'].includes(mode)) throw new RangeError(`Unknown sticky UV selection mode: ${mode}`);
  if (mode === 'DISABLED') return;
  const refs = refsOf(mesh), chosen = candidates;
  for (const ref of refs) {
    const match = chosen.some(other => mode === 'SHARED_VERTEX' ? ref.vertex === other.vertex : same(ref.uv, other.uv));
    if (match) flags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
  }
}
function uvStickyRefs(mesh, candidates, mode, selectMode) {
  mode = String(mode).toUpperCase();
  if (!['DISABLED', 'SHARED_LOCATION', 'SHARED_VERTEX'].includes(mode)) throw new RangeError(`Unknown sticky UV selection mode: ${mode}`);
  if (mode === 'DISABLED') return candidates;
  return refsOf(mesh).filter(ref => candidates.some(other => mode === 'SHARED_VERTEX'
    ? ref.vertex === other.vertex && (String(selectMode).toUpperCase() === 'VERTEX' || same(ref.uv, other.uv))
    : same(ref.uv, other.uv)));
}
function applySticky(mesh, mode = 'DISABLED') { applyStickyRefs(mesh, selected(mesh), mode); }

function selectRefs(mesh, refs, sticky) {
  for (const ref of refs) flags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
  applySticky(mesh, sticky);
  return mesh;
}

export function selectLinked(mesh, { delimit = [], sticky_select_mode = 'DISABLED' } = {}) {
  const starts = selected(mesh);
  if (!starts.length) return mesh;
  const chosenFaces = new Set();
  const selectedFaces = new Set(starts.map(ref => ref.faceId));
  for (const island of uvIslands(mesh)) if ([...island].some(faceId => selectedFaces.has(faceId))) {
    for (const faceId of island) chosenFaces.add(faceId);
  }
  // Explicit delimiters further split otherwise continuous UV islands.
  if (delimit.includes('SEAM')) for (const [edge, incident] of mesh.edgeFaces ?? []) {
    if (!mesh.seams?.has(edge)) continue;
    const adjacent = [...incident];
    if (adjacent.length < 2 || !adjacent.some(faceId => selectedFaces.has(faceId))) continue;
    for (const faceId of adjacent) chosenFaces.delete(faceId);
    for (const faceId of adjacent) if (selectedFaces.has(faceId)) chosenFaces.add(faceId);
  }
  // Blender's select-linked operator ignores the global UV sticky mode; the
  // mode is consumed by point and edge expansion operators instead.
  void sticky_select_mode;
  return selectRefs(mesh, refsOf(mesh).filter(ref => chosenFaces.has(ref.faceId)));
}

function faceEdgeRefs(mesh, faceId, corner) {
  const face = mesh.faces.get(faceId), uv = layerOf(mesh)?.get(faceId);
  if (!face || !uv) return null;
  return [0, 1].map(offset => ({ faceId, face, corner: (corner + offset) % face.length, vertex: face[(corner + offset) % face.length], uv: uv[(corner + offset) % face.length] }));
}

function nearestUVEdge(mesh, location) {
  if (!Array.isArray(location) || location.length < 2 || !location.slice(0, 2).every(Number.isFinite)) return null;
  const refs = refsOf(mesh);
  let nearest = null, distance = Infinity;
  for (const ref of refs) {
    const next = (ref.corner + 1) % ref.face.length;
    const b = layerOf(mesh)?.get(ref.faceId)?.[next];
    if (!b) continue;
    const dx = b[0] - ref.uv[0], dy = b[1] - ref.uv[1], lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.max(0, Math.min(1,
      ((location[0] - ref.uv[0]) * dx + (location[1] - ref.uv[1]) * dy) / lengthSquared)) : 0;
    const x = ref.uv[0] + t * dx, y = ref.uv[1] + t * dy;
    const candidate = (location[0] - x) ** 2 + (location[1] - y) ** 2;
    if (candidate < distance - 1e-14) { nearest = ref; distance = candidate; }
  }
  return nearest;
}

function edgeIdOfRef(mesh, ref) {
  return mesh.edgeBetween(ref.vertex, ref.face[(ref.corner + 1) % ref.face.length]);
}

function edgeRefInFace(mesh, faceId, edgeId) {
  const face = mesh.faces.get(faceId);
  if (!face) return null;
  const corner = face.findIndex((vertex, index) => mesh.edgeBetween(vertex, face[(index + 1) % face.length]) === edgeId);
  if (corner < 0) return null;
  const uv = layerOf(mesh)?.get(faceId);
  return uv?.length === face.length ? { faceId, face, corner, vertex: face[corner], uv: uv[corner] } : null;
}

function continuousEdgeRefs(mesh, start) {
  const edgeId = edgeIdOfRef(mesh, start), a = start.uv;
  const b = layerOf(mesh)?.get(start.faceId)?.[(start.corner + 1) % start.face.length];
  const refs = [];
  for (const faceId of mesh.edgeFaces?.get(edgeId) ?? []) {
    const ref = edgeRefInFace(mesh, faceId, edgeId);
    if (!ref) continue;
    const other = layerOf(mesh).get(faceId)[(ref.corner + 1) % ref.face.length];
    if ((same(a, ref.uv) && same(b, other)) || (same(a, other) && same(b, ref.uv))) refs.push(ref);
  }
  return refs.length ? refs : [start];
}

function ringEdgeRefs(mesh, start, stopEdges = new Set()) {
  const startEdge = edgeIdOfRef(mesh, start), ringEdges = mesh.edgeRing(startEdge);
  if ([...ringEdges].some(edgeId => (mesh.edgeFaces?.get(edgeId)?.size ?? 0) < 2)) {
    const refs = [];
    for (const ref of refsOf(mesh)) if (ringEdges.has(edgeIdOfRef(mesh, ref))) refs.push(ref);
    return refs;
  }
  const chosen = new Map(), visited = new Set();
  const starts = continuousEdgeRefs(mesh, start);
  for (const ref of starts) chosen.set(refKey(ref), ref);
  const pending = starts.slice();
  while (pending.length) {
    const current = pending.shift();
    const currentEdge = edgeIdOfRef(mesh, current), state = `${current.faceId}:${currentEdge}`;
    if (visited.has(state) || current.face.length !== 4) continue;
    visited.add(state);
    const opposite = (current.corner + 2) % 4;
    const oppositeId = mesh.edgeBetween(current.face[opposite], current.face[(opposite + 1) % 4]);
    const across = [...(mesh.edgeFaces?.get(oppositeId) ?? [])].filter(faceId => faceId !== current.faceId);
    if (!across.length) {
      const ref = edgeRefInFace(mesh, current.faceId, oppositeId);
      if (ref) chosen.set(refKey(ref), ref);
      continue;
    }
    if (stopEdges.has(oppositeId)) {
      for (const faceId of mesh.edgeFaces?.get(oppositeId) ?? []) {
        const ref = edgeRefInFace(mesh, faceId, oppositeId);
        if (ref) chosen.set(refKey(ref), ref);
      }
      continue;
    }
    for (const faceId of across) {
      const ref = edgeRefInFace(mesh, faceId, oppositeId);
      if (!ref) continue;
      chosen.set(refKey(ref), ref);
      pending.push(ref);
    }
  }
  return [...chosen.values()];
}

function selectUVPath(mesh, { extend = false, sticky_select_mode = 'DISABLED', uv_select_mode = 'EDGE', location } = {}, ring) {
  const start = nearestUVEdge(mesh, location);
  if (!start) return mesh;
  const edgeId = edgeIdOfRef(mesh, start);
  const beforeCorners = extend ? selected(mesh) : [];
  const beforeEdgeKeys = new Set();
  if (extend) for (const ref of refsOf(mesh)) if (mesh.uvEdgeSelection?.get(ref.faceId)?.[ref.corner]) beforeEdgeKeys.add(refKey(ref));
  const beforeEdgeIds = new Set();
  if (extend) for (const ref of refsOf(mesh)) if (beforeEdgeKeys.has(refKey(ref))) beforeEdgeIds.add(edgeIdOfRef(mesh, ref));
  const edgeIds = ring ? mesh.edgeRing(edgeId) : mesh.edgeLoop(edgeId);
  const selectMode = String(uv_select_mode).toUpperCase();
  if (extend && selectMode === 'VERTEX') for (const ref of beforeCorners) {
    const next = `${ref.faceId}:${(ref.corner + 1) % ref.face.length}`;
    if (beforeCorners.some(other => refKey(other) === next)) beforeEdgeIds.add(edgeIdOfRef(mesh, ref));
  }
  const stopEdges = ring && extend && [...beforeEdgeIds].some(id => edgeIds.has(id))
    ? beforeEdgeIds : new Set();
  const selectedPath = ring ? ringEdgeRefs(mesh, start, stopEdges) : (() => {
    const refs = [];
    for (const ref of refsOf(mesh)) if (edgeIds.has(edgeIdOfRef(mesh, ref))) refs.push(ref);
    return refs;
  })();
  if (!extend) for (const [faceId, face] of mesh.faces) {
    flags(mesh, faceId, face.length).fill(false);
    edgeFlags(mesh, faceId, face.length).fill(false);
  }

  const chosenCorners = new Map(beforeCorners.map(ref => [refKey(ref), ref]));
  for (const ref of selectedPath) {
    chosenCorners.set(refKey(ref), ref);
    const refs = faceEdgeRefs(mesh, ref.faceId, ref.corner);
    if (refs) chosenCorners.set(refKey(refs[1]), refs[1]);
  }
  const newCorners = [...chosenCorners.values()].filter(ref => !beforeCorners.some(old => refKey(old) === refKey(ref)));
  const sticky = String(sticky_select_mode).toUpperCase();
  for (const ref of uvStickyRefs(mesh, newCorners, sticky, selectMode)) chosenCorners.set(refKey(ref), ref);
  for (const ref of chosenCorners.values()) flags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;

  if (selectMode === 'EDGE') {
    for (const ref of selectedPath) edgeFlags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
    if (extend) for (const ref of refsOf(mesh)) if (beforeEdgeKeys.has(refKey(ref))) edgeFlags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
    if (sticky !== 'DISABLED') for (const ref of refsOf(mesh)) {
      const candidateEnd = layerOf(mesh)?.get(ref.faceId)?.[(ref.corner + 1) % ref.face.length];
      const selectedCopy = selectedPath.some(other => {
        const selectedEnd = layerOf(mesh)?.get(other.faceId)?.[(other.corner + 1) % other.face.length];
        if (!candidateEnd || !selectedEnd) return false;
        const sameSegment = (same(ref.uv, other.uv) && same(candidateEnd, selectedEnd)) ||
          (same(ref.uv, selectedEnd) && same(candidateEnd, other.uv));
        return sameSegment && (sticky !== 'SHARED_VERTEX' || edgeIdOfRef(mesh, ref) === edgeIdOfRef(mesh, other));
      });
      if (selectedCopy) edgeFlags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
    }
  } else if (selectMode === 'VERTEX') {
    if (!extend) for (const [faceId, face] of mesh.faces) edgeFlags(mesh, faceId, face.length).fill(false);
    if (extend) for (const ref of refsOf(mesh)) if (beforeEdgeKeys.has(refKey(ref))) edgeFlags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
    const finalCorners = new Map(selected(mesh).map(ref => [refKey(ref), ref]));
    const refs = refsOf(mesh);
    for (const ref of refs) {
      const next = `${ref.faceId}:${(ref.corner + 1) % ref.face.length}`;
      if (finalCorners.has(refKey(ref)) && finalCorners.has(next)) edgeFlags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
    }
  }
  return mesh;
}

export function selectLoop(mesh, options = {}) { return selectUVPath(mesh, options, false); }
export function selectEdgeRing(mesh, options = {}) { return selectUVPath(mesh, options, true); }

function neighbors(mesh) { return uvVertexGraph(mesh); }
export function selectMore(mesh, { sticky_select_mode = 'DISABLED' } = {}) {
  const refs = refsOf(mesh), starts = selected(mesh), startKeys = new Set(starts.map(refKey));
  const chosen = new Set(startKeys);
  for (const ref of starts) {
    chosen.add(`${ref.faceId}:${(ref.corner + ref.face.length - 1) % ref.face.length}`);
    chosen.add(`${ref.faceId}:${(ref.corner + 1) % ref.face.length}`);
  }
  for (const ref of refs) if (chosen.has(refKey(ref))) flags(mesh, ref.faceId, ref.face.length)[ref.corner] = true;
  applyStickyRefs(mesh, refs.filter(ref => chosen.has(refKey(ref)) && !startKeys.has(refKey(ref))), sticky_select_mode);
  return mesh;
}
export function selectLess(mesh, { sticky_select_mode = 'DISABLED' } = {}) {
  const { refs } = neighbors(mesh), chosen = new Set(selected(mesh).map(refKey));
  const keep = refs.filter(ref => {
    if (!chosen.has(refKey(ref))) return false;
    const previous = `${ref.faceId}:${(ref.corner + ref.face.length - 1) % ref.face.length}`;
    const next = `${ref.faceId}:${(ref.corner + 1) % ref.face.length}`;
    return chosen.has(previous) && chosen.has(next);
  });
  for (const [faceId, face] of mesh.faces) flags(mesh, faceId, face.length).fill(false);
  return selectRefs(mesh, keep, sticky_select_mode);
}

function area(points) { let sum = 0; for (let i = 0; i < points.length; i++) { const a = points[i], b = points[(i + 1) % points.length]; sum += a[0] * b[1] - a[1] * b[0]; } return Math.abs(sum) / 2; }
function segmentsCross(a, b, c, d) {
  const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
}
function polygonsOverlap(a, b) {
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  return a[0] && pointInPolygon(a[0], b) || b[0] && pointInPolygon(b[0], a);
}
function pointInPolygon(point, polygon) { let inside = false; for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) { const a = polygon[i], b = polygon[j]; if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside; } return inside; }
export function selectOverlap(mesh, { extend = false } = {}) {
  const layer = layerOf(mesh), faces = [...mesh.faces.keys()];
  const existing = extend ? selected(mesh) : [], chosen = new Set();
  for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
    const a = layer?.get(faces[i]), b = layer?.get(faces[j]);
    if (a && b && polygonsOverlap(a, b)) { chosen.add(faces[i]); chosen.add(faces[j]); }
  }
  if (!extend) for (const [faceId, face] of mesh.faces) flags(mesh, faceId, face.length).fill(false);
  return selectRefs(mesh, [...existing, ...refsOf(mesh).filter(ref => chosen.has(ref.faceId))]);
}
export function selectPinned(mesh) {
  const refs = refsOf(mesh).filter(ref => mesh.uvPins?.get(ref.faceId)?.[ref.corner]);
  for (const [faceId, face] of mesh.faces) flags(mesh, faceId, face.length).fill(false);
  return selectRefs(mesh, refs);
}

function faceArea3(mesh, face) {
  const p = face.map(id => mesh.verts.get(id)); let total = 0;
  for (let i = 1; i + 1 < p.length; i++) { const a = p[i].map((x, k) => x - p[0][k]), b = p[i + 1].map((x, k) => x - p[0][k]); total += Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]) / 2; }
  return total;
}
function uvLength(face, uv) { let total = 0; for (let i = 0; i < face.length; i++) total += Math.hypot(uv[i][0] - uv[(i + 1) % face.length][0], uv[i][1] - uv[(i + 1) % face.length][1]); return total; }
export function selectSimilar(mesh, { type = 'AREA', compare = 'EQUAL', threshold = 0.01 } = {}) {
  type = String(type).toUpperCase();
  const seedRefs = selected(mesh);
  const seeds = new Set(seedRefs.map(ref => ref.faceId)); if (!seeds.size) return mesh;
  const layer = layerOf(mesh), metric = faceId => {
    const face = mesh.faces.get(faceId), uv = layer?.get(faceId) ?? [];
    switch (type) {
      case 'AREA':
      case 'AREA_UV': return area(uv);
      case 'AREA_3D': return faceArea3(mesh, face);
      case 'FACE': return face.length;
      case 'PIN': return (mesh.uvPins?.get(faceId) ?? []).filter(Boolean).length;
      case 'LENGTH_UV': return uvLength(face, uv);
      default: throw new RangeError(`Unsupported UV similarity type: ${type}`);
    }
  };
  const values = [...seeds].map(metric), base = values.reduce((a, b) => a + b, 0) / values.length;
  const matches = id => { const value = metric(id), delta = Math.abs(value - base); switch (String(compare).toUpperCase()) { case 'GREATER': return value > base; case 'LESS': return value < base; case 'EQUAL': return delta <= Math.max(Math.abs(base), 1) * threshold; case 'LARGER': return value >= base; case 'SMALLER': return value <= base; default: return delta <= threshold; } };
  const picked = new Set([...mesh.faces.keys()].filter(matches));
  for (const [faceId, face] of mesh.faces) flags(mesh, faceId, face.length).fill(false);
  if (type === 'PIN') {
    const pinStates = new Set(seedRefs.map(ref => Boolean(mesh.uvPins?.get(ref.faceId)?.[ref.corner])));
    const refs = refsOf(mesh).filter(ref => pinStates.has(Boolean(mesh.uvPins?.get(ref.faceId)?.[ref.corner])));
    return selectRefs(mesh, refs);
  }
  return selectRefs(mesh, refsOf(mesh).filter(ref => picked.has(ref.faceId)));
}

export function selectByBlenderId(mesh, id, params = {}) {
  const table = { 'uv.select_linked': selectLinked, 'uv.select_loop': selectLoop, 'uv.select_edge_ring': selectEdgeRing,
    'uv.select_more': selectMore, 'uv.select_less': selectLess, 'uv.select_overlap': selectOverlap,
    'uv.select_similar': selectSimilar, 'uv.select_pinned': selectPinned };
  const fn = table[id]; if (!fn) throw new RangeError(`Unknown UV selection operator: ${id}`);
  return fn(mesh, params);
}
