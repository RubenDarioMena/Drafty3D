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

export function selectLoop(mesh, { extend = false, sticky_select_mode = 'DISABLED' } = {}) {
  const starts = selected(mesh);
  if (!extend) for (const [faceId, face] of mesh.faces) flags(mesh, faceId, face.length).fill(false);
  const { refs, graph } = uvVertexGraph(mesh), selectedKeys = new Set(starts.map(refKey));
  const chosen = new Set();
  for (const start of starts) {
    const edge = faceEdgeRefs(mesh, start.faceId, start.corner);
    if (!edge || !edge.every(ref => selectedKeys.has(refKey(ref)))) continue;
    for (const [edgeId, incident] of mesh.edgeFaces ?? []) {
      const endpoints = mesh.edges.get(edgeId);
      if (!endpoints || !endpoints.every(vertex => edge.some(ref => ref.vertex === vertex))) continue;
      const faces = [...incident];
      for (const faceId of faces) {
        const face = mesh.faces.get(faceId) ?? [];
        for (let i = 0; i < face.length; i++) if (face[i] === endpoints[0] || face[i] === endpoints[1]) chosen.add(`${faceId}:${i}`);
      }
    }
  }
  const byKey = new Map(refs.map(ref => [refKey(ref), ref]));
  return selectRefs(mesh, [...chosen].map(key => byKey.get(key)).filter(Boolean), sticky_select_mode);
}

export function selectEdgeRing(mesh, options = {}) {
  const before = new Set(selected(mesh).map(refKey));
  selectLoop(mesh, options);
  // Edge rings traverse the opposite edge of each quad reached by a loop.
  const refs = refsOf(mesh), byKey = new Map(refs.map(ref => [refKey(ref), ref]));
  const pickedFaces = new Set(selected(mesh).map(ref => ref.faceId));
  for (const faceId of pickedFaces) {
    const face = mesh.faces.get(faceId) ?? [];
    if (face.length !== 4) continue;
    const source = [...before].map(key => byKey.get(key)).find(ref => ref?.faceId === faceId);
    if (!source) continue;
    const edge = [source.corner, (source.corner + 1) % 4];
    for (const corner of [(edge[0] + 2) % 4, (edge[1] + 2) % 4]) flags(mesh, faceId, 4)[corner] = true;
  }
  return mesh;
}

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
