import { Mesh, interpolateVertexGroupWeights } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

function edgeNodes(mesh, edge, cuts, cache) {
  if (cache.has(edge)) return cache.get(edge);
  const [a, b] = mesh.edges.get(edge);
  const start = mesh.verts.get(a), end = mesh.verts.get(b);
  const nodes = [a];
  for (let i = 1; i <= cuts; i++) {
    const t = i / (cuts + 1);
    const vertex = mesh.addVert(start.map((x, axis) => x + (end[axis] - x) * t));
    interpolateVertexGroupWeights(mesh, [a, b], [1 - t, t], vertex);
    nodes.push(vertex);
  }
  nodes.push(b);
  cache.set(edge, nodes);
  return nodes;
}

function faceGridPoint(mesh, cycle, i, j, divisions, splitEdges) {
  if (i === 0 && j === 0) return cycle[0];
  if (i === divisions && j === 0) return cycle[1];
  if (i === divisions && j === divisions) return cycle[2];
  if (i === 0 && j === divisions) return cycle[3];

  let edgeIndex, step;
  if (j === 0) { edgeIndex = 0; step = i; }
  else if (i === divisions) { edgeIndex = 1; step = j; }
  else if (j === divisions) { edgeIndex = 2; step = divisions - i; }
  else if (i === 0) { edgeIndex = 3; step = divisions - j; }
  if (edgeIndex !== undefined) {
    const a = cycle[edgeIndex], b = cycle[(edgeIndex + 1) % 4];
    const edge = mesh.edgeBetween(a, b);
    const nodes = splitEdges.get(edge);
    if (!nodes) throw new Error('Missing subdivided face boundary edge');
    return nodes[mesh.edges.get(edge)[0] === a ? step : divisions - step];
  }

  const u = i / divisions, v = j / divisions;
  const p = cycle.map(id => mesh.verts.get(id));
  const point = [0, 1, 2].map(axis =>
    (1 - u) * (1 - v) * p[0][axis] + u * (1 - v) * p[1][axis] +
    u * v * p[2][axis] + (1 - u) * v * p[3][axis]);
  const vertex = mesh.addVert(point);
  interpolateVertexGroupWeights(mesh, cycle, [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], vertex);
  return vertex;
}

// Blender's Straight Cut subdivision for selected edges and quad faces.
export function subdivide(baseMesh, { cuts = 1 } = {}) {
  if (!Number.isInteger(cuts) || cuts < 0) throw new RangeError('cuts must be a non-negative integer');
  const mesh = copy(baseMesh);
  if (!cuts) return mesh;

  const sourceFaces = new Map(mesh.faces);
  const sourceMaterialIndices = new Map(mesh.materialIndices);
  const selectedFaces = new Set(mesh.selection.faces);
  const splitIds = new Set(mesh.selection.edges);
  for (const face of selectedFaces) {
    const cycle = sourceFaces.get(face);
    if (!cycle) throw new RangeError('Unknown selected face');
    if (cycle.length !== 4) throw new RangeError('Subdivide currently supports selected quad faces');
    cycle.forEach((a, i) => splitIds.add(mesh.edgeBetween(a, cycle[(i + 1) % cycle.length])));
  }
  if (!splitIds.size && !selectedFaces.size) return mesh;

  const splitEdges = new Map();
  for (const edge of splitIds) edgeNodes(mesh, edge, cuts, splitEdges);

  const chosen = { verts: new Set(), edges: new Set(), faces: new Set() };
  const divisions = cuts + 1;
  const oldFaceIds = [...sourceFaces.keys()];

  // Replace each selected quad by a bilinear grid, sharing every split boundary.
  for (const face of selectedFaces) {
    const cycle = sourceFaces.get(face);
    const grid = Array.from({ length: divisions + 1 }, () => Array(divisions + 1));
    const facePoints = new Set();
    for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
      const v = faceGridPoint(mesh, cycle, i, j, divisions, splitEdges);
      grid[j][i] = v;
      facePoints.add(v);
    }
    for (const point of facePoints) chosen.verts.add(point);
    for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions; i++) {
      const child = mesh.addFace([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]],
        mesh.materialIndices.get(face) ?? 0);
      chosen.faces.add(child);
      const cycle = mesh.faces.get(child);
      cycle.forEach((a, index) => chosen.edges.add(mesh.edgeBetween(a, cycle[(index + 1) % cycle.length])));
    }
  }

  // Split neighboring unselected polygons along shared subdivided edges.
  for (const face of oldFaceIds) {
    if (selectedFaces.has(face)) continue;
    const cycle = sourceFaces.get(face);
    const expanded = [];
    for (const [i, a] of cycle.entries()) {
      const b = cycle[(i + 1) % cycle.length];
      expanded.push(a);
      const edge = mesh.edgeBetween(a, b);
      const nodes = splitEdges.get(edge);
      if (nodes) {
        const interior = nodes.slice(1, -1);
        expanded.push(...(mesh.edges.get(edge)[0] === a ? interior : interior.reverse()));
      }
    }
    if (expanded.length !== cycle.length) {
      mesh.removeFace(face);
      mesh.addFace(expanded, sourceMaterialIndices.get(face) ?? 0);
    }
  }

  // An edge-only selection still subdivides loose edges and selects both segments.
  for (const [edge, nodes] of splitEdges) {
    for (let i = 0; i < nodes.length - 1; i++) {
      const segment = mesh.addEdge(nodes[i], nodes[i + 1]);
      chosen.edges.add(segment);
      chosen.verts.add(nodes[i]);
      chosen.verts.add(nodes[i + 1]);
    }
  }
  for (const face of selectedFaces) mesh.removeFace(face);

  // The unsplit source edges are replaced by the segments above.
  for (const edge of splitIds) if (mesh.edges.has(edge) && !mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);

  mesh.selection = chosen;
  return mesh;
}
