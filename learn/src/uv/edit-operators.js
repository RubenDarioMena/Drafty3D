import { uvIslands } from './islands.js';
import { createPythonRandom } from './python-random.js';

function layer(mesh, create = false) {
  let name = mesh.activeUVLayer, result = name ? mesh.uvLayers?.get(name) : null;
  if (!result && create) {
    if (!mesh.uvLayers) mesh.uvLayers = new Map();
    name ??= 'UVMap'; mesh.activeUVLayer = name;
    result = mesh.uvLayers.get(name) ?? new Map(); mesh.uvLayers.set(name, result);
  }
  return result;
}
function refs(mesh) {
  const uvLayer = layer(mesh), out = [];
  for (const [faceId, face] of mesh.faces) {
    const uv = uvLayer?.get(faceId); if (!uv || uv.length !== face.length) continue;
    for (let corner = 0; corner < face.length; corner++) out.push({ faceId, face, corner, vertex: face[corner], uv: uv[corner] });
  }
  return out;
}
function picked(mesh) { return refs(mesh).filter(ref => mesh.uvSelection?.get(ref.faceId)?.[ref.corner]); }
function put(ref, p) { ref.uv[0] = p[0]; ref.uv[1] = p[1]; }
function mean(points) { return points.length ? [0, 1].map(i => points.reduce((s, p) => s + p[i], 0) / points.length) : [0, 0]; }
function bounds(points) { return [0, 1].map(i => [Math.min(...points.map(p => p[i])), Math.max(...points.map(p => p[i]))]); }
function canonicalUV(p) { return `${p[0].toPrecision(12)}:${p[1].toPrecision(12)}`; }

/** Stitch selected UV vertices across their shared mesh vertex. */
export function stitchUV(mesh, options = {}) {
  const useLimit = options.use_limit ?? options.useLimit ?? false;
  const limit = Number(options.limit ?? 0.01), mode = String(options.mode ?? options.stored_mode ?? options.storedMode ?? 'VERTEX').toUpperCase();
  const snapIslands = options.snap_islands ?? options.snapIslands ?? true;
  if (!['VERTEX', 'EDGE'].includes(mode)) throw new RangeError(`Unknown UV stitch mode: ${mode}`);
  if (!(limit >= 0) || !Number.isFinite(limit)) throw new RangeError('UV stitch limit must be non-negative');
  const selection = new Set(picked(mesh).map(ref => `${ref.faceId}:${ref.corner}`));
  if (mode === 'EDGE') for (const [faceId, face] of mesh.faces) {
    const edges = mesh.uvEdgeSelection?.get(faceId) ?? [];
    for (let corner = 0; corner < face.length; corner++) if (edges[corner]) {
      selection.add(`${faceId}:${corner}`); selection.add(`${faceId}:${(corner + 1) % face.length}`);
    }
  }
  const selectedRefs = refs(mesh).filter(ref => selection.has(`${ref.faceId}:${ref.corner}`));
  const groups = new Map();
  if (mode === 'VERTEX') {
    const selectedVertices = new Set(selectedRefs.map(ref => ref.vertex));
    for (const ref of refs(mesh)) if (selectedVertices.has(ref.vertex)) {
      if (!groups.has(ref.vertex)) groups.set(ref.vertex, []);
      groups.get(ref.vertex).push(ref);
    }
  } else {
    const all = refs(mesh);
    for (const [faceId, face] of mesh.faces) {
      const selectedEdges = mesh.uvEdgeSelection?.get(faceId) ?? [];
      for (let corner = 0; corner < face.length; corner++) if (selectedEdges[corner]) {
        const a = face[corner], b = face[(corner + 1) % face.length], edgeId = mesh.edgeBetween(a, b);
        const incident = [...(mesh.edgeFaces?.get(edgeId) ?? [])];
        for (const vertex of [a, b]) {
          const group = all.filter(ref => incident.includes(ref.faceId) && ref.vertex === vertex);
          if (group.length > 1) groups.set(`${edgeId}:${vertex}`, group);
        }
      }
    }
  }
  if (snapIslands) {
    const islands = uvIslands(mesh), islandOf = new Map();
    islands.forEach((island, index) => { for (const faceId of island) islandOf.set(faceId, index); });
    const offsets = new Map();
    const byVertex = new Map();
    for (const ref of selectedRefs) {
      if (!byVertex.has(ref.vertex)) byVertex.set(ref.vertex, []);
      byVertex.get(ref.vertex).push(ref);
    }
    for (const group of byVertex.values()) {
      const anchorIsland = Math.min(...group.map(ref => islandOf.get(ref.faceId) ?? 0));
      const anchors = group.filter(ref => islandOf.get(ref.faceId) === anchorIsland);
      for (const ref of group) {
        const targetIsland = islandOf.get(ref.faceId);
        if (targetIsland === undefined || targetIsland === anchorIsland) continue;
        const anchor = anchors.find(item => item.vertex === ref.vertex);
        if (!anchor) continue;
        if (!offsets.has(targetIsland)) offsets.set(targetIsland, []);
        offsets.get(targetIsland).push([anchor.uv[0] - ref.uv[0], anchor.uv[1] - ref.uv[1]]);
      }
    }
    const allRefs = refs(mesh);
    for (const [islandIndex, deltas] of offsets) {
      const delta = mean(deltas);
      for (const ref of allRefs) if (islandOf.get(ref.faceId) === islandIndex) put(ref, [ref.uv[0] + delta[0], ref.uv[1] + delta[1]]);
    }
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const points = [];
    for (const ref of group) {
      const key = canonicalUV(ref.uv);
      if (!points.some(item => item.key === key)) points.push({ key, uv: ref.uv.slice() });
    }
    if (points.length < 2) continue;
    if (useLimit && points.some((p, i) => points.slice(i + 1).some(q => Math.hypot(p.uv[0] - q.uv[0], p.uv[1] - q.uv[1]) > limit))) continue;
    const target = options.midpoint_snap ? mean(points.map(point => point.uv)) : points[0].uv;
    for (const ref of group) {
      put(ref, target);
      if (!(mesh.uvSelection instanceof Map)) mesh.uvSelection = new Map();
      let flags = mesh.uvSelection.get(ref.faceId);
      if (!flags || flags.length !== ref.face.length) mesh.uvSelection.set(ref.faceId, flags = Array(ref.face.length).fill(false));
      flags[ref.corner] = true;
    }
  }
  if (snapIslands) {
    const active = picked(mesh).map(ref => ref.uv.slice());
    for (const ref of refs(mesh)) if (active.some(uv => Math.hypot(uv[0] - ref.uv[0], uv[1] - ref.uv[1]) < 1e-6)) {
      if (!(mesh.uvSelection instanceof Map)) mesh.uvSelection = new Map();
      let flags = mesh.uvSelection.get(ref.faceId);
      if (!flags || flags.length !== ref.face.length) mesh.uvSelection.set(ref.faceId, flags = Array(ref.face.length).fill(false));
      flags[ref.corner] = true;
    }
  }
  if (options.clear_seams ?? options.clearSeams ?? true) {
    const uvLayer = layer(mesh);
    for (const [edgeId, incident] of mesh.edgeFaces ?? []) {
      const edge = mesh.edges.get(edgeId), faces = [...incident];
      if (faces.length < 2) continue;
      const continuity = faces.every((faceId, i) => i === 0 || edge.every(vertex => {
        const find = id => { const cycle = mesh.faces.get(id), uvs = uvLayer?.get(id), index = cycle.indexOf(vertex); return uvs?.[index]; };
        const a = find(faces[0]), b = find(faceId); return a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
      }));
      if (continuity) mesh.seams?.delete(edgeId);
    }
  }
  return mesh;
}

/** Split selected UV vertices toward the active cursor-facing corner, as UV_OT_rip does. */
export function ripUV(mesh, { location } = {}, context = {}) {
  const chosen = picked(mesh); if (!chosen.length) return mesh;
  if (!context.move) {
    for (const ref of chosen) mesh.uvSelection.get(ref.faceId)[ref.corner] = false;
    return mesh;
  }
  const groups = new Map();
  for (const ref of chosen) {
    if (!groups.has(ref.vertex)) groups.set(ref.vertex, []);
    groups.get(ref.vertex).push(ref);
  }
  for (const flags of mesh.uvSelection.values()) flags.fill(false);
  const target = Array.isArray(location) && location.length >= 2
    ? location.map(Number) : mean(chosen.map(ref => ref.uv));
  for (const group of groups.values()) {
    if (group.length === 1) {
      const ref = group[0]; mesh.uvSelection.get(ref.faceId)[ref.corner] = true;
      continue;
    }
    let best = group[0], bestScore = -Infinity;
    for (const ref of group) {
      const next = layer(mesh)?.get(ref.faceId)?.[(ref.corner + 1) % ref.face.length];
      if (!next) continue;
      const edge = [next[0] - ref.uv[0], next[1] - ref.uv[1]];
      const toward = [target[0] - ref.uv[0], target[1] - ref.uv[1]];
      const edgeLength = Math.hypot(...edge), towardLength = Math.hypot(...toward);
      const score = edgeLength && towardLength ? (edge[0] * toward[0] + edge[1] * toward[1]) / (edgeLength * towardLength) : -Infinity;
      if (score > bestScore) { best = ref; bestScore = score; }
    }
    mesh.uvSelection.get(best.faceId)[best.corner] = true;
  }
  return mesh;
}

function rotationPivot(points, mode, cursor) {
  if (mode === 'CURSOR') return cursor.slice(0, 2);
  if (mode === 'MEDIAN') return mean(points);
  const box = bounds(points); return box.map(([min, max]) => (min + max) / 2);
}
function pivotGroups(mesh, points, pivot, cursor) {
  if (pivot === 'INDIVIDUAL_ORIGINS') {
    const byFace = new Map();
    for (const ref of points) { if (!byFace.has(ref.faceId)) byFace.set(ref.faceId, []); byFace.get(ref.faceId).push(ref); }
    return [...byFace.values()].map(group => ({ refs: group, pivot: rotationPivot(group.map(ref => ref.uv), 'CENTER', cursor) }));
  }
  return [{ refs: points, pivot: rotationPivot(points.map(ref => ref.uv), pivot, cursor) }];
}

/** Apply Blender UV-space translate, rotate, or resize. */
export function transformUV(mesh, operation, { value, pivot_point = 'MEDIAN', cursor = [0, 0] } = {}) {
  const selected = picked(mesh); if (!selected.length) return mesh;
  const pivot = String(pivot_point).toUpperCase();
  if (!['CENTER', 'MEDIAN', 'CURSOR', 'INDIVIDUAL_ORIGINS'].includes(pivot)) throw new RangeError(`Unknown UV transform pivot: ${pivot}`);
  const groups = pivotGroups(mesh, selected, pivot, cursor), op = String(operation).toLowerCase();
  for (const group of groups) for (const ref of group.refs) {
    const [u, v] = ref.uv, [cx, cy] = group.pivot;
    if (op === 'translate' || op === 'move') put(ref, [u + (value?.[0] ?? 0), v + (value?.[1] ?? 0)]);
    else if (op === 'rotate') {
      const angle = -Number(value?.[0] ?? value ?? 0), c = Math.cos(angle), s = Math.sin(angle), x = u - cx, y = v - cy;
      put(ref, [cx + x * c - y * s, cy + x * s + y * c]);
    } else if (op === 'resize' || op === 'scale') put(ref, [cx + (u - cx) * (value?.[0] ?? 1), cy + (v - cy) * (value?.[1] ?? value?.[0] ?? 1)]);
    else throw new RangeError(`Unknown UV transform: ${operation}`);
  }
  return mesh;
}

/** Rotate selected UV edges or island geometry into a common orientation. */
export function alignRotationUV(mesh, { method = 'AUTO', axis = 'X', correct_aspect, correctAspect, aspect_y } = {}) {
  method = String(method).toUpperCase(); axis = String(axis).toUpperCase();
  if (!['AUTO', 'EDGE', 'GEOMETRY'].includes(method)) throw new RangeError(`Unknown UV alignment method: ${method}`);
  const aspectY = Number(aspect_y ?? 1);
  const uvLayer = layer(mesh);
  const isFaceSelected = faceId => {
    const flags = mesh.uvSelection?.get(faceId) ?? [];
    return flags.length === mesh.faces.get(faceId)?.length && flags.every(Boolean);
  };
  const isEdgeSelected = (faceId, corner) => Boolean(mesh.uvEdgeSelection?.get(faceId)?.[corner]);
  for (const island of uvIslands(mesh)) {
    const faces = [...island];
    const selectedIsland = method === 'EDGE' ? faces.some(faceId => (mesh.uvEdgeSelection?.get(faceId) ?? []).some(Boolean))
      : faces.some(isFaceSelected);
    if (!selectedIsland) continue;
    let sumU = 0, sumV = 0, angle = 0;
    if (method === 'AUTO' || method === 'EDGE') {
      for (const faceId of faces) {
        const uvs = uvLayer?.get(faceId); if (!uvs?.length) continue;
        let prev = uvs.at(-1), prevSelected = isEdgeSelected(faceId, uvs.length - 1);
        for (let i = 0; i < uvs.length; i++) {
          const uv = uvs[i];
          if (method === 'AUTO' || prevSelected) {
            const du = uv[0] - prev[0], dv = uv[1] - prev[1];
            const edgeAngle = Math.atan2(dv, du * aspectY) * (method === 'AUTO' ? 4 : 2);
            sumU += Math.cos(edgeAngle); sumV += Math.sin(edgeAngle);
          }
          prev = uv; prevSelected = isEdgeSelected(faceId, i);
        }
      }
      if (method === 'AUTO') angle = -Math.atan2(sumV, sumU) / 4;
      else angle = -Math.atan2(-sumV, -sumU) / 2;
    } else {
      const sumUCo = [0, 0, 0], sumVCo = [0, 0, 0];
      for (const faceId of faces) {
        const cycle = mesh.faces.get(faceId), uvs = uvLayer?.get(faceId);
        if (!uvs || cycle.length < 3) continue;
        for (let fan = 2; fan < cycle.length; fan++) {
          const uv0 = [uvs[fan - 1][0] - uvs[0][0], uvs[fan - 1][1] - uvs[0][1]];
          const uv1 = [uvs[fan][0] - uvs[0][0], uvs[fan][1] - uvs[0][1]];
          uv0[0] *= aspectY; uv1[0] *= aspectY;
          const det = uv0[0] * uv1[1] - uv0[1] * uv1[0];
          const inv = Math.abs(det) < 1e-20 ? [1, 0, 0, 1] : [uv1[1] / det, -uv0[1] / det, -uv1[0] / det, uv0[0] / det];
          const co0 = Array.from(mesh.verts.get(cycle[fan - 1]), (x, i) => x - mesh.verts.get(cycle[0])[i]);
          const co1 = Array.from(mesh.verts.get(cycle[fan]), (x, i) => x - mesh.verts.get(cycle[0])[i]);
          const cross = [co0[1] * co1[2] - co0[2] * co1[1], co0[2] * co1[0] - co0[0] * co1[2], co0[0] * co1[1] - co0[1] * co1[0]];
          const weight = Math.hypot(...cross);
          for (let i = 0; i < 3; i++) {
            sumUCo[i] += (co0[i] * inv[0] + co1[i] * inv[1]) * weight;
            sumVCo[i] += (co0[i] * inv[2] + co1[i] * inv[3]) * weight;
          }
        }
      }
      const index = { X: 0, Y: 1, Z: 2 }[axis];
      if (index === undefined) throw new RangeError(`Unknown UV geometry axis: ${axis}`);
      angle = Math.atan2(sumUCo[index], sumVCo[index]);
    }
    if (angle === 0) continue;
    const islandRefs = refs(mesh).filter(ref => island.has(ref.faceId));
    const box = bounds(islandRefs.map(ref => ref.uv)), [minU, maxU] = box[0], [minV, maxV] = box[1];
    const midU = (minU + maxU) / 2, midV = (minV + maxV) / 2;
    const c = Math.cos(angle), s = Math.sin(angle);
    const du = midU - c * midU + s / aspectY * midV;
    const dv = midV - s * aspectY * midU - c * midV;
    for (const ref of islandRefs) put(ref, [c * ref.uv[0] - s / aspectY * ref.uv[1] + du,
      s * aspectY * ref.uv[0] + c * ref.uv[1] + dv]);
  }
  return mesh;
}

/** Randomize each UV island using Blender's CPython random stream and island seed. */
export function randomizeUVTransform(mesh, options = {}) {
  const seed = options.random_seed ?? options.randomSeed ?? 0;
  const islands = uvIslands(mesh);
  for (const island of islands) {
    const faceIds = [...island], selectedIsland = faceIds.some(faceId => {
      const flags = mesh.uvSelection?.get(faceId) ?? [];
      return flags.length === mesh.faces.get(faceId)?.length && flags.every(Boolean);
    });
    if (!selectedIsland) continue;
    const entropy = Math.min(...faceIds.map(faceId => mesh.operatorFaceIndex?.get(faceId)
      ?? Math.max(0, mesh.indexMap?.faces?.indexOf(faceId) ?? faceId)));
    const random = createPythonRandom(Number(seed) + entropy);
    const offsetU = random(), offsetV = random(), rawAngle = random(), rawScaleU = random(), rawScaleV = random();
    const loc = options.use_loc === false ? [0, 0] : (options.loc ?? [0, 0]);
    const scale = options.use_scale === false ? null : (options.scale ?? [1, 1]);
    const angle = options.use_rot === false ? 0 : rawAngle * Number(options.rot ?? 0);
    let scaleU = scale ? rawScaleU * (2 * Number(scale[0] ?? 0) - 2) + 2 - Number(scale[0] ?? 0) : 1;
    let scaleV = scale ? rawScaleV * (2 * Number(scale[1] ?? scale[0] ?? 0) - 2) + 2 - Number(scale[1] ?? scale[0] ?? 0) : 1;
    if (options.scale_even) scaleV = scaleU;
    const c = Math.cos(angle), s = Math.sin(angle);
    const allRefs = refs(mesh).filter(ref => island.has(ref.faceId));
    const box = bounds(allRefs.map(ref => ref.uv)), center = box.map(([min, max]) => (min + max) / 2);
    const a = scaleU * c, b = -scaleV * s, d = scaleU * s, e = scaleV * c;
    const du = Number(loc[0] ?? 0) * offsetU + center[0] - a * center[0] - b * center[1];
    const dv = Number(loc[1] ?? 0) * offsetV + center[1] - d * center[0] - e * center[1];
    for (const ref of allRefs) put(ref, [a * ref.uv[0] + b * ref.uv[1] + du, d * ref.uv[0] + e * ref.uv[1] + dv]);
  }
  return mesh;
}

/** Mark or clear geometry seams from UV edge selection. */
export function markSeamFromUVSelection(mesh, { clear = false } = {}) {
  if (!(mesh.seams instanceof Set)) mesh.seams = new Set();
  for (const [faceId, face] of mesh.faces) {
    const flags = mesh.uvSelection?.get(faceId) ?? [];
    const edgeFlags = mesh.uvEdgeSelection?.get(faceId);
    for (let i = 0; i < face.length; i++) {
      const j = (i + 1) % face.length;
      if (edgeFlags ? !edgeFlags[i] : (!flags[i] || !flags[j])) continue;
      const edgeId = mesh.edgeBetween(face[i], face[j]);
      if (edgeId === undefined) continue;
      if (clear) mesh.seams.delete(edgeId); else mesh.seams.add(edgeId);
    }
  }
  return mesh;
}

/** Capture selected island loop data for a subsequent topology-matched paste. */
export function copyUV(mesh) {
  const selectedFaces = [...new Set(picked(mesh).map(ref => ref.faceId))], uvLayer = layer(mesh);
  const facePosition = new Map(selectedFaces.map((faceId, index) => [faceId, index]));
  return selectedFaces.map(faceId => {
    const index = facePosition.get(faceId), neighbors = new Set();
    for (const [edgeId, incident] of mesh.edgeFaces ?? []) if (incident.has(faceId)) {
      for (const other of incident) if (other !== faceId && facePosition.has(other)) neighbors.add(facePosition.get(other));
    }
    return { size: mesh.faces.get(faceId).length,
      signature: mesh.faces.get(faceId).map(vertex => Array.from(mesh.verts.get(vertex))),
      neighbors: [...neighbors].sort((a, b) => a - b),
      uv: uvLayer.get(faceId).map(point => point.slice()) };
  });
}
export function pasteUV(mesh, clipboard) {
  if (!Array.isArray(clipboard) || !clipboard.length) return mesh;
  const targets = [...new Set(picked(mesh).map(ref => ref.faceId))], uvLayer = layer(mesh, true);
  if (targets.length !== clipboard.length) return mesh;
  const position = new Map(targets.map((faceId, index) => [faceId, index]));
  const targetNeighbors = targets.map(faceId => {
    const neighbors = new Set();
    for (const [edgeId, incident] of mesh.edgeFaces ?? []) if (incident.has(faceId)) {
      for (const other of incident) if (other !== faceId && position.has(other)) neighbors.add(position.get(other));
    }
    return [...neighbors].sort((a, b) => a - b);
  });
  const matches = clipboard.every((source, index) => source.size === mesh.faces.get(targets[index]).length &&
    (!source.neighbors || JSON.stringify(source.neighbors) === JSON.stringify(targetNeighbors[index])));
  if (!matches) return mesh;
  for (let index = 0; index < targets.length; index++) {
    // Blender pastes loop order once the selected face-adjacency topology matches.
    uvLayer.set(targets[index], clipboard[index].uv.map(point => point.slice()));
  }
  return mesh;
}

