import { Mesh, interpolateVertexGroupWeights } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const normalize = vector => {
  const length = Math.hypot(...vector);
  return length ? vector.map(value => value / length) : [0, 0, 0];
};

function vertexNormals(mesh) {
  const accumulated = new Map([...mesh.verts.keys()].map(vertex => [vertex, [0, 0, 0]]));
  for (const cycle of mesh.faces.values()) {
    const points = cycle.map(vertex => mesh.verts.get(vertex));
    const faceNormal = normalize([0, 1, 2].map(axis => points.reduce((sum, point, i) => {
      const next = points[(i + 1) % points.length];
      const a = (axis + 1) % 3, b = (axis + 2) % 3;
      return sum + (point[a] - next[a]) * (point[b] + next[b]);
    }, 0)));
    for (const [i, vertex] of cycle.entries()) {
      const point = points[i], previous = points[(i + cycle.length - 1) % cycle.length], next = points[(i + 1) % cycle.length];
      const before = normalize(previous.map((value, axis) => value - point[axis]));
      const after = normalize(next.map((value, axis) => value - point[axis]));
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(before, after))));
      const sum = accumulated.get(vertex);
      for (let axis = 0; axis < 3; axis++) sum[axis] += faceNormal[axis] * angle;
    }
  }
  return new Map([...accumulated].map(([vertex, normal]) => [vertex, normalize(normal)]));
}

function edgeNodes(mesh, edge, cuts, cache, smoothness = 0, normals = null) {
  if (cache.has(edge)) return cache.get(edge);
  const [a, b] = mesh.edges.get(edge);
  const start = mesh.verts.get(a), end = mesh.verts.get(b);
  const startNormal = normals?.get(a) ?? [0, 0, 0], endNormal = normals?.get(b) ?? [0, 0, 0];
  const nodes = [a];
  for (let i = 1; i <= cuts; i++) {
    const t = i / (cuts + 1);
    const point = smoothEdgePoint(start, end, startNormal, endNormal, t, smoothness);
    const vertex = mesh.addVert(point);
    interpolateVertexGroupWeights(mesh, [a, b], [1 - t, t], vertex);
    nodes.push(vertex);
    if (smoothness && normals) {
      normals.set(vertex, normalize(startNormal.map((value, axis) => value + (endNormal[axis] - value) * t)));
    }
  }
  nodes.push(b);
  cache.set(edge, nodes);
  return nodes;
}

function smoothEdgePoint(start, end, startNormal, endNormal, t, smoothness) {
  const edgeVector = end.map((value, axis) => value - start[axis]);
  const edgeLength = Math.hypot(...edgeVector), edgeDirection = normalize(edgeVector);
  const normalAngle = Math.acos(Math.max(-1, Math.min(1, dot(startNormal, endNormal))));
  const linear = start.map((value, axis) => value + edgeVector[axis] * t);
  if (!smoothness || !edgeLength || !normalAngle) return linear;
  const interpolated = normalize(startNormal.map((value, axis) => value + (endNormal[axis] - value) * t));
  const projected = normalize(interpolated.map((value, axis) => value - edgeDirection[axis] * dot(interpolated, edgeDirection)));
  // Blender's edit operator passes half the public smoothness to BMesh. At a
  // single-cut midpoint, BMesh's measured unit offset is L * tan(normalAngle / 4).
  const amount = smoothness * 0.5 * edgeLength * Math.tan(normalAngle / 4) * 4 * t * (1 - t);
  return linear.map((value, axis) => value + projected[axis] * amount);
}

function faceGridPoint(mesh, cycle, i, j, divisions, splitEdges, smoothness, normals = null) {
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

  const bottom = faceGridPoint(mesh, cycle, i, 0, divisions, splitEdges, 0, normals);
  const top = faceGridPoint(mesh, cycle, i, divisions, divisions, splitEdges, 0, normals);
  const t = j / divisions;
  const point = smoothness && normals
    ? smoothEdgePoint(mesh.verts.get(bottom), mesh.verts.get(top), normals.get(bottom), normals.get(top), t, smoothness)
    : [0, 1, 2].map(axis => mesh.verts.get(bottom)[axis] +
      (mesh.verts.get(top)[axis] - mesh.verts.get(bottom)[axis]) * t);
  const vertex = mesh.addVert(point);
  const u = i / divisions, v = j / divisions;
  interpolateVertexGroupWeights(mesh, cycle,
    [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], vertex);
  return vertex;
}

function triangleGridPoint(mesh, cycle, i, j, divisions, splitEdges, smoothness, normals = null) {
  const [a, b, c] = cycle;
  let edge, from, step;
  if (j === 0) { edge = mesh.edgeBetween(a, b); from = a; step = i; }
  else if (i + j === divisions) { edge = mesh.edgeBetween(b, c); from = b; step = j; }
  else if (i === 0) { edge = mesh.edgeBetween(c, a); from = c; step = divisions - j; }
  if (edge !== undefined) {
    if (step === 0) return from;
    if (step === divisions) return mesh.edges.get(edge).find(vertex => vertex !== from);
    const nodes = splitEdges.get(edge);
    if (!nodes) throw new Error('Missing subdivided triangle boundary edge');
    const index = mesh.edges.get(edge)[0] === from ? step : divisions - step;
    return nodes[index];
  }
  const start = edgePath(mesh, splitEdges, a, b)[i];
  const end = edgePath(mesh, splitEdges, b, c)[divisions - i];
  const t = j / (divisions - i);
  const point = smoothness && normals
    ? smoothEdgePoint(mesh.verts.get(start), mesh.verts.get(end), normals.get(start), normals.get(end), t, smoothness)
    : mesh.verts.get(start).map((value, axis) => value +
      (mesh.verts.get(end)[axis] - value) * t);
  const vertex = mesh.addVert(point);
  const aWeight = 1 - (i + j) / divisions, bWeight = i / divisions, cWeight = j / divisions;
  interpolateVertexGroupWeights(mesh, cycle, [aWeight, bWeight, cWeight], vertex);
  return vertex;
}

function edgePath(mesh, splitEdges, from, to) {
  const edge = mesh.edgeBetween(from, to);
  const nodes = splitEdges.get(edge);
  if (!nodes) return [from, to];
  return mesh.edges.get(edge)[0] === from ? [...nodes] : [...nodes].reverse();
}

function addPartialTriangle(mesh, cycle, splitEdges, material, sourceFace) {
  const splitSides = cycle.map((a, i) => splitEdges.has(mesh.edgeBetween(a, cycle[(i + 1) % 3])) ? i : -1)
    .filter(side => side !== -1);
  if (splitSides.length === 3) {
    const cuts = splitEdges.get(mesh.edgeBetween(cycle[0], cycle[1])).length - 2;
    const divisions = cuts + 1, grid = Array.from({ length: divisions + 1 }, (_, j) => Array(divisions + 1 - j));
    const facePoints = new Set(), children = [];
    for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions - j; i++) {
      const vertex = triangleGridPoint(mesh, cycle, i, j, divisions, splitEdges, 0, null);
      grid[j][i] = vertex; facePoints.add(vertex);
    }
    for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions - j; i++) {
      children.push([grid[j][i], grid[j][i + 1], grid[j + 1][i]]);
      if (i + j + 1 < divisions) children.push([grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]);
    }
    const ids = children.map(child => mesh.addFace(child, material, sourceFace));
    return { ids, points: facePoints };
  }

  if (splitSides.length !== 2) return null;
  const side = splitSides.find(i => splitSides.includes((i + 1) % 3));
  const corner = cycle[(side + 1) % 3], endA = cycle[(side + 2) % 3], endB = cycle[side];
  const alongA = edgePath(mesh, splitEdges, corner, endA);
  const alongB = edgePath(mesh, splitEdges, corner, endB);
  const cuts = alongA.length - 2, children = [[corner, alongA[1], alongB[1]]];
  for (let k = 1; k < cuts; k++) children.push([alongA[k], alongA[k + 1], alongB[k + 1], alongB[k]]);
  children.push([alongA[cuts], endA, endB, alongB[cuts]]);
  return { ids: children.map(child => mesh.addFace(child, material, sourceFace)), points: new Set([...alongA, ...alongB]) };
}

function addPartialQuad(mesh, cycle, splitEdges, quadcorner, material, sourceFace) {
  const splitSides = cycle.map((a, i) => splitEdges.has(mesh.edgeBetween(a, cycle[(i + 1) % 4])) ? i : -1)
    .filter(side => side !== -1);
  if (!splitSides.length) return null;
  if (splitSides.length === 1) return null;

  if (splitSides.length === 4) {
    const cuts = splitEdges.get(mesh.edgeBetween(cycle[0], cycle[1])).length - 2;
    const divisions = cuts + 1, grid = Array.from({ length: divisions + 1 }, () => Array(divisions + 1));
    const points = new Set(), children = [];
    for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
      const vertex = faceGridPoint(mesh, cycle, i, j, divisions, splitEdges, 0, null);
      grid[j][i] = vertex; points.add(vertex);
    }
    for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions; i++) {
      children.push([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]);
    }
    return { ids: children.map(child => mesh.addFace(child, material, sourceFace)), points };
  }

  if (splitSides.length === 2 && (splitSides[1] + 2) % 4 === splitSides[0]) {
    const start = splitSides[0], local = Array.from({ length: 4 }, (_, i) => cycle[(start + i) % 4]);
    const alongA = edgePath(mesh, splitEdges, local[0], local[1]);
    const alongB = edgePath(mesh, splitEdges, local[3], local[2]);
    const cuts = alongA.length - 2, children = [];
    for (let k = 0; k <= cuts; k++) {
      children.push([alongA[k], alongA[k + 1], alongB[k + 1], alongB[k]]);
    }
    return { ids: children.map(child => mesh.addFace(child, material, sourceFace)), points: new Set([...alongA, ...alongB]) };
  }

  if (splitSides.length === 3) {
    const missing = cycle.findIndex((_, i) => !splitSides.includes(i));
    const local = Array.from({ length: 4 }, (_, i) => cycle[(missing + 1 + i) % 4]);
    const lower = edgePath(mesh, splitEdges, local[0], local[1]);
    const upper = edgePath(mesh, splitEdges, local[3], local[2]);
    const third = edgePath(mesh, splitEdges, local[1], local[2]);
    const cuts = lower.length - 2, children = [];
    for (let k = 0; k < cuts; k++) children.push([lower[k], lower[k + 1], upper[k + 1], upper[k]]);
    children.push([lower[cuts], lower[cuts + 1], third[1]]);
    children.push([lower[cuts], ...third.slice(1, -1), upper[cuts]]);
    children.push([upper[cuts], third[third.length - 2], upper[cuts + 1]]);
    return { ids: children.map(child => mesh.addFace(child, material, sourceFace)),
      points: new Set([...lower, ...upper, ...third]) };
  }

  const cornerSide = splitSides.find(side => splitSides.includes((side + 1) % 4));
  if (cornerSide === undefined) throw new Error('Unexpected partial quad edge pattern');
  const local = [cycle[(cornerSide + 1) % 4], cycle[(cornerSide + 2) % 4],
    cycle[(cornerSide + 3) % 4], cycle[cornerSide]];
  const alongA = edgePath(mesh, splitEdges, local[0], local[1]);
  const alongB = edgePath(mesh, splitEdges, local[0], local[3]);
  const cuts = alongA.length - 2, children = [], points = new Set([...alongA, ...alongB]);
  if (quadcorner === 'INNERVERT') {
    const inner = [null];
    for (let k = 1; k <= cuts; k++) {
      const a = mesh.verts.get(alongA[k]), b = mesh.verts.get(alongB[k]);
      inner[k] = mesh.addVert(a.map((value, axis) => (value + b[axis]) * 0.5));
      interpolateVertexGroupWeights(mesh, [alongA[k], alongB[k]], [0.5, 0.5], inner[k]);
      points.add(inner[k]);
    }
    children.push([local[0], alongA[1], inner[1], alongB[1]]);
    for (let k = 1; k < cuts; k++) {
      children.push([alongA[k], alongA[k + 1], inner[k + 1], inner[k]]);
      children.push([inner[k], inner[k + 1], alongB[k + 1], alongB[k]]);
    }
    children.push([alongA[cuts], local[1], local[2], inner[cuts]]);
    children.push([inner[cuts], local[2], local[3], alongB[cuts]]);
  } else if (quadcorner === 'FAN') {
    children.push([local[0], alongA[1], local[2], alongB[1]]);
    for (let k = 1; k <= cuts; k++) {
      const nextA = k === cuts ? local[1] : alongA[k + 1];
      const nextB = k === cuts ? local[3] : alongB[k + 1];
      children.push([alongA[k], nextA, local[2]]);
      children.push([alongB[k], local[2], nextB]);
    }
  } else {
    children.push([local[0], alongA[1], alongB[1]]);
    for (let k = 1; k < cuts; k++) children.push([alongA[k], alongA[k + 1], alongB[k + 1], alongB[k]]);
    if (quadcorner === 'PATH') {
      children.push([alongA[cuts], local[1], local[3], alongB[cuts]]);
      children.push([local[1], local[2], local[3]]);
    } else {
      children.push([alongA[cuts], local[1], local[2], local[3], alongB[cuts]]);
    }
  }
  return { ids: children.map(child => mesh.addFace(child, material, sourceFace)), points };
}

// Blender's Straight Cut subdivision for selected edges and quad faces.
export function subdivide(baseMesh, options = {}) {
  const { cuts = options.number_cuts ?? 1, smoothness = 0, ngon = true,
    quadcorner = 'STRAIGHT_CUT' } = options;
  if (!Number.isInteger(cuts) || cuts < 0) throw new RangeError('cuts must be a non-negative integer');
  if (!Number.isFinite(smoothness) || smoothness < 0 || smoothness > 1 || typeof ngon !== 'boolean' ||
      !['INNERVERT', 'PATH', 'STRAIGHT_CUT', 'FAN'].includes(quadcorner)) {
    throw new RangeError('Invalid Subdivide settings');
  }
  const mesh = copy(baseMesh);
  if (!cuts) return mesh;

  const sourceFaces = new Map(mesh.faces);
  const sourceMaterialIndices = new Map(mesh.materialIndices);
  const selectedFaces = new Set(mesh.selection.faces);
  const splitIds = new Set(mesh.selection.edges);
  for (const face of selectedFaces) {
    const cycle = sourceFaces.get(face);
    if (!cycle) throw new RangeError('Unknown selected face');
    if (cycle.length !== 3 && cycle.length !== 4) throw new RangeError('Subdivide currently supports selected triangles and quads');
    cycle.forEach((a, i) => splitIds.add(mesh.edgeBetween(a, cycle[(i + 1) % cycle.length])));
  }
  if (!splitIds.size && !selectedFaces.size) return mesh;

  const splitEdges = new Map();
  const normals = smoothness ? vertexNormals(mesh) : null;
  for (const edge of splitIds) edgeNodes(mesh, edge, cuts, splitEdges, smoothness, normals);

  const chosen = { verts: new Set(), edges: new Set(), faces: new Set() };
  for (const nodes of splitEdges.values()) for (const vertex of nodes) chosen.verts.add(vertex);
  const divisions = cuts + 1;
  const oldFaceIds = [...sourceFaces.keys()];

  // Replace each selected quad by a bilinear grid, sharing every split boundary.
  for (const face of selectedFaces) {
    const cycle = sourceFaces.get(face);
    const facePoints = new Set(), childFaces = [];
    if (cycle.length === 3) {
      const grid = Array.from({ length: divisions + 1 }, (_, j) => Array(divisions + 1 - j));
      for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions - j; i++) {
        const vertex = triangleGridPoint(mesh, cycle, i, j, divisions, splitEdges, smoothness, normals);
        grid[j][i] = vertex; facePoints.add(vertex);
      }
      for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions - j; i++) {
        const a = grid[j][i], b = grid[j][i + 1], c = grid[j + 1][i];
        const child = mesh.addFace([a, b, c], mesh.materialIndices.get(face) ?? 0, face);
        chosen.faces.add(child); childFaces.push(child);
        if (i + j + 1 < divisions) {
          const other = mesh.addFace([b, grid[j + 1][i + 1], c], mesh.materialIndices.get(face) ?? 0, face);
          chosen.faces.add(other); childFaces.push(other);
        }
      }
    } else {
      const grid = Array.from({ length: divisions + 1 }, () => Array(divisions + 1));
      for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
        const v = faceGridPoint(mesh, cycle, i, j, divisions, splitEdges, smoothness, normals);
        grid[j][i] = v;
        facePoints.add(v);
      }
      for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions; i++) {
        const child = mesh.addFace([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]],
          mesh.materialIndices.get(face) ?? 0, face);
        chosen.faces.add(child); childFaces.push(child);
      }
    }
    for (const point of facePoints) chosen.verts.add(point);
    for (const child of childFaces) {
      const childCycle = mesh.faces.get(child);
      childCycle.forEach((a, index) => chosen.edges.add(mesh.edgeBetween(a, childCycle[(index + 1) % childCycle.length])));
    }
  }

  // Split neighboring unselected polygons along shared subdivided edges.
  for (const face of oldFaceIds) {
    if (selectedFaces.has(face)) continue;
    const cycle = sourceFaces.get(face);
    const material = sourceMaterialIndices.get(face) ?? 0;
    const partial = cycle.length === 3
      ? addPartialTriangle(mesh, cycle, splitEdges, material, face)
      : cycle.length === 4 ? addPartialQuad(mesh, cycle, splitEdges, quadcorner, material, face) : null;
    if (partial) {
      for (const vertex of partial.points) chosen.verts.add(vertex);
      for (const child of partial.ids) {
        const childCycle = mesh.faces.get(child);
        childCycle.forEach((a, index) => {
          const b = childCycle[(index + 1) % childCycle.length];
          if (chosen.verts.has(a) && chosen.verts.has(b)) chosen.edges.add(mesh.edgeBetween(a, b));
        });
      }
      mesh.removeFace(face);
      continue;
    }
    const cutSides = cycle.map((a, i) => ({
      edge: mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]), i,
    })).filter(item => splitEdges.has(item.edge));
    if (!ngon && cycle.length === 4 && cutSides.length === 1 && (divisions === 2 || divisions === 3)) {
      const { edge, i } = cutSides[0], sideA = cycle[i], sideB = cycle[(i + 1) % 4];
      const orient = (edgeId, from, to) => {
        const nodes = splitEdges.get(edgeId);
        if (!nodes) return null;
        return mesh.edges.get(edgeId)[0] === from ? nodes : [...nodes].reverse();
      };
      const boundary = orient(edge, sideA, sideB);
      const smooth = mesh.smoothFaces.has(face);
      mesh.removeFace(face);
      const c = cycle[(i + 2) % 4], d = cycle[(i + 3) % 4];
      const children = divisions === 2
        ? [[d, sideA, boundary[1]], [boundary[1], sideB, c, d]]
        : [[d, sideA, boundary[1]], [c, d, boundary[1], boundary[2]], [sideB, c, boundary[2]]];
      for (const child of children) {
        const id = mesh.addFace(child, sourceMaterialIndices.get(face) ?? 0);
        if (smooth) mesh.smoothFaces.add(id);
      }
      continue;
    }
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
      const smooth = mesh.smoothFaces.has(face);
      mesh.removeFace(face);
      const child = mesh.addFace(expanded, sourceMaterialIndices.get(face) ?? 0);
      if (smooth) mesh.smoothFaces.add(child);
      const childCycle = mesh.faces.get(child);
      childCycle.forEach((a, index) => {
        const b = childCycle[(index + 1) % childCycle.length];
        if (chosen.verts.has(a) && chosen.verts.has(b)) chosen.edges.add(mesh.edgeBetween(a, b));
      });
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

  for (const [face, cycle] of mesh.faces) {
    if (cycle.every((a, index) => chosen.edges.has(mesh.edgeBetween(a, cycle[(index + 1) % cycle.length])))) {
      chosen.faces.add(face);
    }
  }

  mesh.selection = chosen;
  return mesh;
}
