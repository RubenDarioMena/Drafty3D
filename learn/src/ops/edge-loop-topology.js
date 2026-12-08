import { edgeKey, interpolateVertexGroupWeights } from '../mesh.js';

export const lerp = (a, b, t) => a.map((value, axis) => value * (1 - t) + b[axis] * t);
export const rotate = (values, offset) => values.slice(offset).concat(values.slice(0, offset));

export function* cornerLayers(mesh) {
  yield* mesh.uvLayers.values();
  yield mesh.customNormals;
  yield mesh.uvSelection;
  yield mesh.uvEdgeSelection;
  yield mesh.uvPins;
  yield mesh.uvHidden;
  for (const layer of mesh.colorAttributes.values()) if (layer.domain === 'CORNER') yield layer.data;
  for (const layer of mesh.attributes.values()) if (layer.domain === 'CORNER') yield layer.data;
}

export function replaceFaceCycle(mesh, face, cycle, corners) {
  const previous = mesh.faces.get(face);
  for (const [i, vertex] of previous.entries()) {
    const edge = mesh.edgeBetween(vertex, previous[(i + 1) % previous.length]);
    mesh.facesOfEdge(edge).delete(face);
  }
  for (const [i, vertex] of cycle.entries()) {
    mesh.facesOfEdge(mesh.addEdge(vertex, cycle[(i + 1) % cycle.length])).add(face);
  }
  mesh.faces.set(face, cycle);
  for (const layer of cornerLayers(mesh)) {
    const values = layer.get(face);
    if (!values) continue;
    layer.set(face, corners.map(corner => {
      if (Number.isInteger(corner)) return values[corner];
      const [a, b, factor] = corner, first = values[a], last = values[b];
      return Array.isArray(first) || ArrayBuffer.isView(first) ? lerp(first, last, factor) : values[factor < 0.5 ? a : b];
    }));
  }
}

// BMesh retains the original edge on the side opposite the split endpoint.
export function splitEdge(mesh, edge, from, factor, point) {
  const pair = mesh.edges.get(edge), [a, b] = pair;
  const to = a === from ? b : a;
  const vertex = mesh.addVert(point ?? lerp(mesh.verts.get(from), mesh.verts.get(to), factor));
  interpolateVertexGroupWeights(mesh, [from, to], [1 - factor, factor], vertex);
  for (const key of mesh.shapeKeys) {
    key.coordinates.set(vertex, lerp(key.coordinates.get(from), key.coordinates.get(to), factor));
  }
  const adjacent = mesh.edgeFaces.get(edge);
  for (const face of adjacent) {
    const cycle = mesh.faces.get(face);
    const i = cycle.findIndex((v, index) => edgeKey(v, cycle[(index + 1) % cycle.length]) === edgeKey(a, b));
    const next = (i + 1) % cycle.length;
    const t = cycle[i] === from ? factor : 1 - factor;
    for (const layer of cornerLayers(mesh)) {
      const data = layer.get(face);
      if (!data) continue;
      const first = data[i], last = data[next];
      const value = Array.isArray(first) || ArrayBuffer.isView(first) ? lerp(first, last, t) : t < 0.5 ? first : last;
      layer.set(face, [...data.slice(0, i + 1), value, ...data.slice(i + 1)]);
    }
    mesh.faces.set(face, [...cycle.slice(0, i + 1), vertex, ...cycle.slice(i + 1)]);
  }
  mesh.edgeIds.delete(edgeKey(a, b));
  pair[pair.indexOf(from)] = vertex;
  mesh.edgeIds.set(edgeKey(...pair), edge);
  mesh.vertexEdges.get(from).delete(edge);
  mesh.vertexEdges.get(vertex).add(edge);
  const created = mesh.addEdge(from, vertex);
  for (const face of adjacent) mesh.edgeFaces.get(created).add(face);
  for (const flags of [mesh.seams, mesh.sharpEdges, mesh.hidden.edges, mesh.selection.edges]) {
    if (flags.has(edge)) flags.add(created);
  }
  for (const values of [mesh.edgeCreases, mesh.edgeBevelWeights,
    ...[...mesh.attributes.values()].filter(layer => layer.domain === 'EDGE').map(layer => layer.data)]) {
    if (values.has(edge)) values.set(created, structuredClone(values.get(edge)));
  }
  return vertex;
}

// Both polygons keep their existing winding. The source face retains its
// slot, and face-loop anchors move relative to the two new diagonal loops.
export function splitFace(mesh, face, a, b, reuseDiagonal = false) {
  const cycle = mesh.faces.get(face);
  const ai = cycle.indexOf(a), bi = cycle.indexOf(b);
  if (ai < 0 || bi < 0 || ai === bi || (ai + 1) % cycle.length === bi || (bi + 1) % cycle.length === ai ||
      (!reuseDiagonal && mesh.edgeBetween(a, b) !== undefined)) return null;
  const path = (start, end) => {
    const length = (end - start + cycle.length) % cycle.length;
    return Array.from({ length: length + 1 }, (_, i) => (start + i) % cycle.length);
  };
  let retained = path(ai, bi), appended = path(bi, ai);
  if (retained.slice(0, -1).includes(0)) {
    const anchor = retained.indexOf(0);
    const newAnchor = anchor === 0 ? appended.length - 2 : anchor === retained.length - 2 ? 0 : appended.length - 1;
    retained = rotate(retained, anchor);
    appended = rotate(appended, newAnchor);
  } else {
    const anchor = appended.indexOf(0);
    const oldAnchor = anchor === 0 ? retained.length - 2 : anchor === appended.length - 2 ? 0 : retained.length - 1;
    retained = rotate(retained, oldAnchor);
    appended = rotate(appended, anchor);
  }
  const diagonal = mesh.addEdge(a, b);
  const child = mesh.addFace(appended.map(i => cycle[i]), mesh.materialIndices.get(face) ?? 0, face);
  for (let i = 0; i < appended.length; i++) {
    const start = appended[i], end = appended[(i + 1) % appended.length];
    const edge = mesh.edgeBetween(cycle[start], cycle[end]);
    if (edge !== diagonal) mesh.edgeFaces.get(edge).delete(face);
  }
  mesh.faces.set(face, retained.map(i => cycle[i]));
  mesh.edgeFaces.get(diagonal).add(face);
  for (const layer of cornerLayers(mesh)) {
    const values = layer.get(face);
    if (!values) continue;
    layer.set(face, retained.map(i => values[i]));
    layer.set(child, appended.map(i => values[i]));
  }
  for (const values of [mesh.faceStrengths,
    ...[...mesh.attributes.values()].filter(layer => layer.domain === 'FACE').map(layer => layer.data)]) {
    if (values.has(face)) values.set(child, structuredClone(values.get(face)));
  }
  if (mesh.hidden.faces.has(face)) mesh.hidden.faces.add(child);
  if (mesh.selection.faces.has(face)) mesh.selection.faces.add(child);
  return { child, diagonal };
}

// Start with the first edge in mesh order. Its second endpoint determines
// where a closed chain starts and which vertices Relax visits first.
export function edgeChains(mesh, edges) {
  const adjacency = new Map();
  const unused = new Set();
  for (const [edge, pair] of mesh.edges) {
    if (!edges.has(edge) || mesh.hidden.edges.has(edge)) continue;
    unused.add(edge);
    for (const vertex of pair) {
      if (!adjacency.has(vertex)) adjacency.set(vertex, []);
      adjacency.get(vertex).push(edge);
    }
  }

  const chains = [];
  const at = (edge, vertex) => {
    const [a, b] = mesh.edges.get(edge);
    return a === vertex ? b : a;
  };
  const extend = (start, stop, path) => {
    let vertex = start;
    while (vertex !== stop && adjacency.get(vertex).length === 2) {
      const next = adjacency.get(vertex).find(edge => unused.has(edge));
      if (next === undefined) break;
      unused.delete(next);
      vertex = at(next, vertex);
      path.push(vertex);
    }
    return vertex === stop;
  };
  for (const edge of unused) {
    unused.delete(edge);
    const [a, b] = mesh.edges.get(edge);
    const tail = [a], head = [b];
    const closed = extend(a, b, tail);
    if (closed) {
      chains.push({ vertices: tail, closed });
    } else {
      extend(b, a, head);
      chains.push({ vertices: head.reverse().concat(tail), closed });
    }
  }
  return chains;
}

// Collapse the short segment left at an uncapped endpoint. Its neighboring
// segment survives and keeps its position in the edge sequence.
export function collapseSplitVertex(mesh, vertex, edge) {
  const connect = [...mesh.vertexEdges.get(vertex)].find(id => id !== edge);
  if (connect === undefined) return;
  const keep = mesh.edges.get(edge).find(id => id !== vertex);
  const pair = mesh.edges.get(connect), other = pair.find(id => id !== vertex);
  if (mesh.edgeBetween(keep, other) !== undefined) return;
  for (const face of mesh.edgeFaces.get(edge)) {
    const cycle = mesh.faces.get(face), index = cycle.indexOf(vertex);
    mesh.faces.set(face, cycle.filter(id => id !== vertex));
    for (const layer of cornerLayers(mesh)) {
      const data = layer.get(face);
      if (data) layer.set(face, data.filter((_, i) => i !== index));
    }
  }
  mesh.edgeFaces.get(edge).clear();
  mesh.removeEdge(edge);
  mesh.edgeIds.delete(edgeKey(...pair));
  pair[pair.indexOf(vertex)] = keep;
  mesh.edgeIds.set(edgeKey(...pair), connect);
  mesh.vertexEdges.get(vertex).delete(connect);
  mesh.vertexEdges.get(keep).add(connect);
  mesh.removeVert(vertex);
}
