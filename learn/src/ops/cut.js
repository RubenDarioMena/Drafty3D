import { Mesh, copyVertexGroupWeights, interpolateVertexGroupWeights } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));
const emptySelection = () => ({ verts: new Set(), edges: new Set(), faces: new Set() });
const material = (mesh, face) => mesh.materialIndices.get(face) ?? 0;

function faceUV(mesh, face) {
  return new Map([...mesh.uvLayers].map(([name, layer]) => [name, layer.get(face)]));
}

function setFaceUV(mesh, face, uv) {
  for (const [name, points] of uv) if (points) mesh.uvLayers.get(name)?.set(face, structuredClone(points));
}

function addMappedFace(mesh, sourceFace, cycle, map) {
  const source = mesh.faces.get(sourceFace);
  const uv = faceUV(mesh, sourceFace);
  const inverse = new Map([...map].map(([old, next]) => [next, old]));
  const id = mesh.addFace(cycle, material(mesh, sourceFace), sourceFace);
  const mappedUV = new Map();
  for (const [name, points] of uv) {
    if (!points) continue;
    mappedUV.set(name, cycle.map(vert => points[source.indexOf(inverse.get(vert))]));
  }
  setFaceUV(mesh, id, mappedUV);
  return id;
}

function faceEdges(mesh, cycle) {
  return cycle.map((a, i) => mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]));
}

function removeLoose(mesh, verts = []) {
  const edges = new Set([...verts].flatMap(v => [...(mesh.vertexEdges.get(v) ?? [])]));
  for (const edge of edges) if (mesh.edges.has(edge) && !mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
  for (const vert of verts) if (mesh.verts.has(vert) && !mesh.vertexEdges.get(vert).size) mesh.removeVert(vert);
}

function connectFaces(mesh, faces) {
  const remaining = new Set(faces), regions = [];
  while (remaining.size) {
    const region = new Set([remaining.values().next().value]);
    for (const face of region) {
      remaining.delete(face);
      for (const edge of faceEdges(mesh, mesh.faces.get(face))) {
        for (const other of mesh.facesOfEdge(edge)) if (remaining.has(other)) region.add(other);
      }
    }
    regions.push(region);
  }
  return regions;
}

function clearSelection(mesh) { mesh.selection = emptySelection(); }

function cloneFaces(mesh, faces, { removeSource = false } = {}) {
  const selected = new Set(faces);
  const clones = { verts: new Map(), edges: new Map(), faces: new Map() };
  const ensureVert = vert => {
    if (!clones.verts.has(vert)) {
      const copy = mesh.addVert(mesh.verts.get(vert));
      copyVertexGroupWeights(mesh, vert, copy);
      clones.verts.set(vert, copy);
    }
    return clones.verts.get(vert);
  };
  const oldVerts = new Set();
  for (const region of connectFaces(mesh, selected)) {
    const sourceCycles = [...region].map(face => [face, mesh.faces.get(face)]);
    const mapping = new Map();
    for (const [, cycle] of sourceCycles) for (const vert of cycle) mapping.set(vert, ensureVert(vert));
    for (const [face, cycle] of sourceCycles) {
      const clone = addMappedFace(mesh, face, cycle.map(vert => mapping.get(vert)), mapping);
      clones.faces.set(face, clone);
      for (const edge of faceEdges(mesh, mesh.faces.get(clone))) clones.edges.set(edge, edge);
      for (const vert of cycle) oldVerts.add(vert);
    }
  }
  if (removeSource) {
    for (const face of selected) if (mesh.faces.has(face)) {
      for (const vert of mesh.faces.get(face)) oldVerts.add(vert);
      mesh.removeFace(face);
    }
    removeLoose(mesh, oldVerts);
  }
  clearSelection(mesh);
  mesh.selection.verts = new Set(clones.verts.values());
  mesh.selection.edges = new Set(clones.edges.keys());
  mesh.selection.faces = new Set(clones.faces.values());
  return mesh;
}

// Blender's Split moves selected face regions onto detached copies. Duplicate
// keeps the original region and selects only its new copy.
export function split(baseMesh) {
  return cloneFaces(copy(baseMesh), baseMesh.selection.faces, { removeSource: true });
}

export function duplicate(baseMesh) {
  const mesh = copy(baseMesh);
  const selectedFaces = new Set(mesh.selection.faces);
  const selectedEdges = new Set(mesh.selection.edges);
  const selectedVerts = new Set(mesh.selection.verts);
  const mapping = new Map();
  for (const face of selectedFaces) for (const vertex of mesh.faces.get(face)) selectedVerts.add(vertex);
  for (const edge of selectedEdges) for (const vertex of mesh.edges.get(edge)) selectedVerts.add(vertex);
  const ensureVert = vert => {
    if (!mapping.has(vert)) {
      const copy = mesh.addVert(mesh.verts.get(vert));
      copyVertexGroupWeights(mesh, vert, copy);
      mapping.set(vert, copy);
    }
    return mapping.get(vert);
  };
  for (const vert of mesh.verts.keys()) if (selectedVerts.has(vert)) ensureVert(vert);
  for (const vert of selectedVerts) ensureVert(vert);

  const clonedEdges = new Map();
  const ensureEdge = edge => {
    if (!clonedEdges.has(edge)) {
      const [a, b] = mesh.edges.get(edge);
      clonedEdges.set(edge, mesh.addEdge(mapping.get(a), mapping.get(b)));
    }
    return clonedEdges.get(edge);
  };
  const faceEdgesSelected = new Set([...selectedFaces].flatMap(face => faceEdges(mesh, mesh.faces.get(face))));
  for (const edge of mesh.edges.keys()) {
    if (faceEdgesSelected.has(edge) || selectedEdges.has(edge)) ensureEdge(edge);
  }
  const clonedFaces = new Map();
  for (const face of selectedFaces) {
    const cycle = mesh.faces.get(face).map(vert => mapping.get(vert));
    const uv = faceUV(mesh, face);
    const id = mesh.addFace(cycle, material(mesh, face), face);
    setFaceUV(mesh, id, new Map([...uv].map(([name, points]) => [name, points])));
    clonedFaces.set(face, id);
  }
  clearSelection(mesh);
  mesh.selection.verts = new Set(mapping.values());
  mesh.selection.edges = new Set(clonedEdges.values());
  mesh.selection.faces = new Set(clonedFaces.values());
  return mesh;
}

export function edgeSplit(baseMesh, { type = 'EDGE' } = {}) {
  const mesh = copy(baseMesh);
  const selected = new Set(mesh.selection.verts);
  if (type === 'VERT') {
    const replacements = new Map();
    for (const vert of selected) {
      const incident = [...mesh.faces.keys()].filter(face => mesh.faces.get(face).includes(vert));
      for (const face of incident.slice(0, -1)) {
        const replacement = mesh.addVert(mesh.verts.get(vert));
        copyVertexGroupWeights(mesh, vert, replacement);
        const cycle = mesh.faces.get(face);
        replacements.set(`${face}:${vert}`, replacement);
        rewriteFace(mesh, face, cycle.map(value => value === vert ? replacement : value));
      }
    }
    // Rebuilding faces above leaves obsolete radial edges with no face use.
    const touched = new Set([...selected, ...[...replacements.values()]]);
    removeLoose(mesh, touched);
    clearSelection(mesh);
    mesh.selection.verts = new Set([...selected, ...replacements.values()].filter(v => mesh.verts.has(v)));
    return mesh;
  }
  if (type !== 'EDGE') throw new RangeError('Unknown edge split type');

  const chosen = new Set(mesh.selection.edges);
  const created = [];
  for (const edge of chosen) {
    const endpoints = mesh.edges.get(edge);
    if (!endpoints) continue;
    const [a, b] = endpoints;
    const face = [...mesh.facesOfEdge(edge)].sort((x, y) => x - y)[0];
    if (face === undefined) continue;
    const replacement = mesh.addVert(mesh.verts.get(a));
    copyVertexGroupWeights(mesh, a, replacement);
    const cycle = mesh.faces.get(face);
    rewriteFace(mesh, face, cycle.map(value => value === a ? replacement : value));
    const newEdge = mesh.edgeBetween(replacement, b);
    if (newEdge !== undefined) created.push(newEdge);
    removeLoose(mesh, [a]);
  }
  clearSelection(mesh);
  const resultingEdges = [...new Set([...chosen, ...created])].filter(edge => mesh.edges.has(edge));
  mesh.selection.verts = new Set([...selected, ...resultingEdges.flatMap(edge => mesh.edges.get(edge))]
    .filter(vertex => mesh.verts.has(vertex)));
  mesh.selection.edges = new Set(resultingEdges);
  return mesh;
}

function pointOnPlane(point, origin, normal) {
  return (point[0] - origin[0]) * normal[0] + (point[1] - origin[1]) * normal[1] +
    (point[2] - origin[2]) * normal[2];
}

function polygonNormal(mesh, cycle) {
  const normal = [0, 0, 0];
  cycle.forEach((id, i) => {
    const a = mesh.verts.get(id), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  return normal;
}

function orient(mesh, cycle, target) {
  const normal = polygonNormal(mesh, cycle);
  if (normal.reduce((sum, value, i) => sum + value * target[i], 0) < 0) cycle.reverse();
  return cycle;
}

function boundaryLoops(pairs) {
  const links = new Map();
  for (const [a, b] of pairs) {
    if (a === b) continue;
    for (const [from, to] of [[a, b], [b, a]]) {
      const list = links.get(from) ?? new Set();
      list.add(to); links.set(from, list);
    }
  }
  const remaining = new Set(links.keys()), loops = [];
  while (remaining.size) {
    const start = remaining.values().next().value, cycle = [start];
    let previous, current = start;
    while (true) {
      remaining.delete(current);
      const next = [...(links.get(current) ?? [])].find(v => v !== previous);
      if (next === undefined || next === start) break;
      if (!remaining.has(next)) { cycle.length = 0; break; }
      cycle.push(next); previous = current; current = next;
    }
    if (cycle.length >= 3 && (links.get(current)?.has(start) ?? false)) loops.push(cycle);
  }
  return loops;
}

export function bisect(baseMesh, { plane_co = [0, 0, 0], plane_no = [0, 0, 1], use_fill = false,
  clear_inner = false, clear_outer = false, threshold = 1e-4 } = {}) {
  if (plane_co.length !== 3 || plane_no.length !== 3 || ![...plane_co, ...plane_no].every(Number.isFinite)) {
    throw new RangeError('Invalid bisect plane');
  }
  const magnitude = Math.hypot(...plane_no);
  if (!magnitude) throw new RangeError('Plane normal cannot be zero');
  const normal = plane_no.map(value => value / magnitude);
  const mesh = copy(baseMesh);
  const selectedFaces = [...mesh.selection.faces];
  if (!selectedFaces.length) return mesh;
  const distance = new Map([...mesh.verts].map(([id, point]) => [id, pointOnPlane(point, plane_co, normal)]));
  const intersections = new Map(), cutPairs = [], affectedVerts = new Set();
  const intersection = (a, b) => {
    if (Math.abs(distance.get(a)) <= threshold) return a;
    if (Math.abs(distance.get(b)) <= threshold) return b;
    const edge = mesh.edgeBetween(a, b);
    const key = edge ?? `${Math.min(a, b)}:${Math.max(a, b)}`;
    if (!intersections.has(key)) {
      const da = distance.get(a), db = distance.get(b), t = da / (da - db);
      const pa = mesh.verts.get(a), pb = mesh.verts.get(b);
      const id = mesh.addVert(pa.map((value, i) => value + t * (pb[i] - value)));
      interpolateVertexGroupWeights(mesh, [a, b], [1 - t, t], id);
      intersections.set(key, id); distance.set(id, 0);
    }
    return intersections.get(key);
  };
  const clip = (cycle, keepPositive) => {
    const result = [];
    for (let i = 0; i < cycle.length; i++) {
      const a = cycle[i], b = cycle[(i + 1) % cycle.length];
      const da = distance.get(a), db = distance.get(b);
      const insideA = keepPositive ? da >= -threshold : da <= threshold;
      const insideB = keepPositive ? db >= -threshold : db <= threshold;
      if (insideA) result.push(a);
      if (insideA !== insideB) result.push(intersection(a, b));
    }
    return result.filter((id, i) => result.indexOf(id) === i);
  };
  const replacements = [];
  for (const face of selectedFaces) {
    const cycle = mesh.faces.get(face);
    const positive = cycle.some(v => distance.get(v) > threshold);
    const negative = cycle.some(v => distance.get(v) < -threshold);
    if (!(positive && negative)) {
      const discarded = clear_inner && !clear_outer ? !positive
        : clear_outer && !clear_inner ? !negative : clear_inner && clear_outer;
      if (discarded) {
        for (const vert of cycle) affectedVerts.add(vert);
        replacements.push([face, []]);
      }
      continue;
    }
    const children = [];
    if (clear_inner && !clear_outer) children.push(clip(cycle, true));
    else if (clear_outer && !clear_inner) children.push(clip(cycle, false));
    else if (clear_inner && clear_outer) children.push([]);
    else children.push(clip(cycle, true), clip(cycle, false));
    const valid = children.filter(child => child.length >= 3);
    const planePoints = [...new Set(valid.flatMap(child => child.filter(v => Math.abs(distance.get(v)) <= threshold)))];
    if (planePoints.length === 2) cutPairs.push(planePoints);
    for (const vert of cycle) affectedVerts.add(vert);
    replacements.push([face, valid]);
  }
  for (const [face, children] of replacements) {
    const uv = faceUV(mesh, face), source = mesh.faces.get(face);
    const mat = material(mesh, face);
    const smooth = mesh.smoothFaces.has(face);
    mesh.removeFace(face);
    for (const child of children) {
      const id = mesh.addFace(child, mat);
      if (smooth) mesh.smoothFaces.add(id);
      // Existing corners retain their original UV values. New corners are
      // linearly interpolated along the source edge that contains them.
      for (const [name, points] of uv) {
        if (!points) continue;
        const output = child.map(vert => {
          const exact = source.indexOf(vert);
          if (exact >= 0) return Array.from(points[exact]);
          const srcEdge = source.map((a, i) => [a, source[(i + 1) % source.length]])
            .find(([a, b]) => intersections.get(mesh.edgeBetween(a, b)) === vert);
          if (!srcEdge) return [0, 0];
          const [a, b] = srcEdge, pa = mesh.verts.get(a), pb = mesh.verts.get(b);
          const p = mesh.verts.get(vert);
          const axis = [0, 1, 2].sort((i, j) => Math.abs(pb[j] - pa[j]) - Math.abs(pb[i] - pa[i]))[0];
          const t = (p[axis] - pa[axis]) / (pb[axis] - pa[axis]);
          return points[source.indexOf(a)].map((x, i) => x + t * (points[source.indexOf(b)][i] - x));
        });
        mesh.uvLayers.get(name)?.set(id, output);
      }
    }
  }
  clearSelection(mesh);
  const loops = boundaryLoops(cutPairs);
  const selectedBoundary = new Set();
  for (const loop of loops) {
    loop.forEach(v => selectedBoundary.add(v));
    if (use_fill && (clear_inner !== clear_outer)) {
      const target = normal.map(value => value * (clear_inner ? -1 : 1));
      const cycle = orient(mesh, [...loop], target);
      const face = mesh.addFace(cycle);
      mesh.selection.faces.add(face);
      cycle.forEach((a, i) => mesh.selection.edges.add(mesh.edgeBetween(a, cycle[(i + 1) % cycle.length])));
    }
  }
  for (const [edge, [a, b]] of mesh.edges) {
    if (selectedBoundary.has(a) && selectedBoundary.has(b) &&
      Math.abs(distance.get(a) ?? Infinity) <= threshold && Math.abs(distance.get(b) ?? Infinity) <= threshold) {
      mesh.selection.edges.add(edge);
    }
  }
  mesh.selection.verts = selectedBoundary;
  if (!mesh.selection.faces.size) mesh.selection.faces.clear();
  removeLoose(mesh, affectedVerts);
  return mesh;
}

function unit(vector) {
  const length = Math.hypot(...vector);
  return length ? vector.map(value => value / length) : [0, 0, 0];
}

function rewriteFace(mesh, face, replacement) {
  const cycle = mesh.faces.get(face);
  const materialIndex = material(mesh, face), uv = faceUV(mesh, face);
  const smooth = mesh.smoothFaces.has(face);
  mesh.removeFace(face);
  const id = mesh.addFace(replacement, materialIndex);
  if (smooth) mesh.smoothFaces.add(id);
  setFaceUV(mesh, id, uv);
  return id;
}

function ripSelectedEdge(mesh, edge) {
  const endpoints = mesh.edges.get(edge);
  const adjacent = [...mesh.facesOfEdge(edge)];
  if (adjacent.length !== 2) return null;
  const [a, b] = endpoints;
  const aCopy = mesh.addVert(mesh.verts.get(a));
  const bCopy = mesh.addVert(mesh.verts.get(b));
  copyVertexGroupWeights(mesh, a, aCopy);
  copyVertexGroupWeights(mesh, b, bCopy);
  for (const [source, copy] of [[a, aCopy], [b, bCopy]]) {
    if (mesh.vertexCreases.has(source)) mesh.vertexCreases.set(copy, mesh.vertexCreases.get(source));
    if (mesh.skinVertices.has(source)) mesh.skinVertices.set(copy, structuredClone(mesh.skinVertices.get(source)));
    for (const shape of mesh.shapeKeys) shape.coordinates.set(copy, new Float64Array(shape.coordinates.get(source)));
    for (const layer of mesh.attributes.values()) if (['POINT', 'VERT'].includes(layer.domain) && layer.data.has(source)) {
      layer.data.set(copy, structuredClone(layer.data.get(source)));
    }
  }

  for (const face of adjacent) {
    const cycle = mesh.faces.get(face);
    const index = cycle.findIndex((vertex, i) => mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]) === edge);
    const start = cycle[index], end = cycle[(index + 1) % cycle.length];
    const inserted = start === a ? [aCopy, bCopy] : [bCopy, aCopy];
    const next = cycle.flatMap((vertex, i) => i === index ? [vertex, ...inserted] : [vertex]);
    for (let i = 0; i < cycle.length; i++) {
      const oldEdge = mesh.edgeBetween(cycle[i], cycle[(i + 1) % cycle.length]);
      mesh.edgeFaces.get(oldEdge).delete(face);
    }
    mesh.faces.set(face, next);
    for (let i = 0; i < next.length; i++) {
      const splitEdge = mesh.addEdge(next[i], next[(i + 1) % next.length]);
      mesh.edgeFaces.get(splitEdge).add(face);
    }
  }
  mesh.removeEdge(edge);
  const split = mesh.edgeBetween(aCopy, bCopy);
  const connectors = [mesh.edgeBetween(a, aCopy), mesh.edgeBetween(bCopy, b)];
  mesh.selection = { verts: new Set([aCopy, bCopy]), edges: new Set([split]), faces: new Set() };

  // BMesh replaces the selected edge in place with the split edge and appends
  // the two short connector edges after the surviving input edges.
  const preferred = [split, ...[...mesh.edges.keys()].filter(id => id !== split && !connectors.includes(id)), ...connectors];
  mesh.edges = new Map(preferred.map(id => [id, mesh.edges.get(id)]));
  return mesh;
}

// Rip uses a local-space direction in place of Blender's viewport mouse ray.
// It detaches the incident face sector on that side, then offsets the copy.
export function rip(baseMesh, { side = [1, 0, 0], distance = 0 } = {}) {
  if (side.length !== 3 || !side.every(Number.isFinite) || !Number.isFinite(distance)) {
    throw new RangeError('Invalid rip direction');
  }
  const mesh = copy(baseMesh), direction = unit(side);
  if (!direction.some(Boolean)) return mesh;
  if (!distance && mesh.selection.edges.size === 1) {
    const result = ripSelectedEdge(mesh, [...mesh.selection.edges][0]);
    if (result) return result;
  }
  const chosenFaces = new Set();
  const selectedEdges = [...mesh.selection.edges];
  const selectedVerts = [...mesh.selection.verts];
  const geometry = selectedEdges.length ? selectedEdges : selectedVerts;
  for (const item of geometry) {
    const verts = selectedEdges.length ? mesh.edges.get(item) : [item];
    const candidates = new Set(verts.flatMap(v => [...mesh.vertexEdges.get(v)]
      .flatMap(edge => [...mesh.facesOfEdge(edge)])));
    const center = [0, 1, 2].map(axis => verts.reduce((sum, v) => sum + mesh.verts.get(v)[axis], 0) / verts.length);
    const scored = [...candidates].map(face => {
      const cycle = mesh.faces.get(face);
      const faceCenter = [0, 1, 2].map(axis => cycle.reduce((sum, v) => sum + mesh.verts.get(v)[axis], 0) / cycle.length);
      return [face, faceCenter.reduce((sum, value, axis) => sum + (value - center[axis]) * direction[axis], 0)];
    }).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (scored.length) chosenFaces.add(scored[0][0]);
  }
  if (!chosenFaces.size) return mesh;
  const moved = new Map();
  const ensureMoved = vert => {
    if (!moved.has(vert)) {
      const copy = mesh.addVert(mesh.verts.get(vert).map((value, axis) => value + direction[axis] * distance));
      copyVertexGroupWeights(mesh, vert, copy);
      moved.set(vert, copy);
    }
    return moved.get(vert);
  };
  const edgesToClone = new Set();
  for (const face of chosenFaces) {
    const cycle = mesh.faces.get(face);
    const edge = selectedEdges.find(id => mesh.facesOfEdge(id).has(face));
    const affected = edge ? mesh.edges.get(edge) : selectedVerts.filter(v => cycle.includes(v));
    for (const vert of affected) ensureMoved(vert);
    cycle.forEach((a, i) => {
      const b = cycle[(i + 1) % cycle.length];
      if (moved.has(a) && moved.has(b)) edgesToClone.add([a, b]);
    });
    rewriteFace(mesh, face, cycle.map(v => moved.get(v) ?? v));
  }
  removeLoose(mesh, geometry.flatMap(item => selectedEdges.length ? mesh.edges.get(item) : [item]));
  clearSelection(mesh);
  mesh.selection.verts = new Set(moved.values());
  for (const [a, b] of edgesToClone) mesh.selection.edges.add(mesh.edgeBetween(moved.get(a), moved.get(b)));
  return mesh;
}
