import { Mesh } from '../mesh.js';
import { faceNormal, unit } from '../ops/geometry.js';

export const decimateDefaults = Object.freeze({
  decimate_type: 'COLLAPSE',
  ratio: 0.5,
  use_collapse_triangulate: false,
  angle_limit: Math.PI / 36,
  delimit: [],
  iterations: 2,
});

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const subtract = (a, b) => a.map((value, axis) => value - b[axis]);

function facePlane(mesh, faceId) {
  const cycle = mesh.faces.get(faceId);
  const normal = faceNormal(mesh, faceId);
  const origin = mesh.verts.get(cycle[0]);
  return [...normal, -dot(normal, origin)];
}

function faceTriangleCount(mesh) {
  let count = 0;
  for (const cycle of mesh.faces.values()) count += Math.max(0, cycle.length - 2);
  return count;
}

function quadricAdd(quadric, plane, weight) {
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) quadric[row][column] += weight * plane[row] * plane[column];
  }
}

function quadricCost(quadric, point) {
  const vector = [...point, 1];
  let cost = 0;
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) cost += vector[row] * quadric[row][column] * vector[column];
  }
  return Math.max(0, cost);
}

function solve3(matrix, right) {
  const rows = matrix.map((row, index) => [...row, right[index]]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-12) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let entry = column; entry < 4; entry++) rows[column][entry] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let entry = column; entry < 4; entry++) rows[row][entry] -= factor * rows[column][entry];
    }
  }
  return rows.map(row => row[3]);
}

function collapseQuadrics(mesh) {
  const quadrics = new Map([...mesh.verts.keys()].map(vertex => [vertex, Array.from({ length: 4 }, () => [0, 0, 0, 0])]));
  for (const face of mesh.faces.keys()) {
    const plane = facePlane(mesh, face);
    for (const vertex of mesh.faces.get(face)) quadricAdd(quadrics.get(vertex), plane, 1);
  }
  for (const [edge, [a, b]] of mesh.edges) {
    const faces = mesh.facesOfEdge(edge);
    if (faces.size !== 1) continue;
    const face = faces.values().next().value;
    const direction = unit(subtract(mesh.verts.get(b), mesh.verts.get(a)));
    const faceNormalVector = faceNormal(mesh, face);
    const normal = unit([
      direction[1] * faceNormalVector[2] - direction[2] * faceNormalVector[1],
      direction[2] * faceNormalVector[0] - direction[0] * faceNormalVector[2],
      direction[0] * faceNormalVector[1] - direction[1] * faceNormalVector[0],
    ]);
    const point = mesh.verts.get(a);
    const plane = [...normal, -dot(normal, point)];
    quadricAdd(quadrics.get(a), plane, 1);
    quadricAdd(quadrics.get(b), plane, 1);
  }
  return quadrics;
}

function sumQuadrics(a, b) {
  return a.map((row, i) => row.map((value, j) => value + b[i][j]));
}

function collapseCandidate(mesh, a, b, quadrics) {
  const qa = quadrics.get(a), qb = quadrics.get(b);
  const combined = Array.from({ length: 4 }, (_, row) => Array.from({ length: 4 }, (_, column) => qa[row][column] + qb[row][column]));
  const optimum = solve3(combined.slice(0, 3).map(row => row.slice(0, 3)), combined.slice(0, 3).map(row => -row[3]));
  const pa = mesh.verts.get(a), pb = mesh.verts.get(b);
  const midpoint = pa.map((value, axis) => (value + pb[axis]) / 2);
  const point = optimum?.every(Number.isFinite) ? optimum : midpoint;
  return { point: Array.from(point), cost: quadricCost(combined, point) };
}

function collapseEdge(mesh, a, b, point) {
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const remap = new Map();
  for (const [vertex, position] of mesh.verts) {
    if (vertex === b) continue;
    remap.set(vertex, result.addVert(vertex === a ? point : position));
  }
  const seenFaces = new Set();
  for (const [faceId, cycle] of mesh.faces) {
    const collapsed = [];
    for (const oldVertex of cycle) {
      const vertex = oldVertex === b ? a : oldVertex;
      if (!collapsed.length || collapsed.at(-1) !== vertex) collapsed.push(vertex);
    }
    if (collapsed.length > 1 && collapsed[0] === collapsed.at(-1)) collapsed.pop();
    if (collapsed.length < 3 || new Set(collapsed).size !== collapsed.length) continue;
    const remapped = collapsed.map(vertex => remap.get(vertex));
    const smallest = remapped.indexOf(Math.min(...remapped));
    const key = [...remapped.slice(smallest), ...remapped.slice(0, smallest)].join(',');
    if (seenFaces.has(key)) continue;
    seenFaces.add(key);
    result.addFace(remapped, mesh.materialIndices.get(faceId) ?? 0);
  }
  for (const [edgeId, [x, y]] of mesh.edges) {
    if (mesh.facesOfEdge(edgeId).size) continue;
    const start = x === b ? a : x, end = y === b ? a : y;
    if (start !== end) result.addEdge(remap.get(start), remap.get(end));
  }
  return { mesh: result, remap };
}

function collapseIsValid(mesh, a, b) {
  const edge = mesh.edgeBetween(a, b);
  const edgeFaces = mesh.facesOfEdge(edge);
  if (!edgeFaces?.size || edgeFaces.size > 2) return false;

  const boundaryVertices = new Set();
  for (const [edgeId, [start, end]] of mesh.edges) {
    if (mesh.facesOfEdge(edgeId).size === 1) {
      boundaryVertices.add(start);
      boundaryVertices.add(end);
    }
  }
  const aBoundary = boundaryVertices.has(a), bBoundary = boundaryVertices.has(b);
  if (aBoundary !== bBoundary || (aBoundary && edgeFaces.size !== 1)) return false;

  const neighbors = vertex => new Set([...mesh.vertexEdges.get(vertex)].flatMap(edgeId => {
    const [start, end] = mesh.edges.get(edgeId);
    return [start === vertex ? end : start];
  }));
  const common = new Set([...neighbors(a)].filter(vertex => vertex !== b && neighbors(b).has(vertex)));
  const edgeOpposites = new Set();
  for (const face of edgeFaces) {
    const cycle = mesh.faces.get(face);
    if (cycle.length !== 3) continue;
    edgeOpposites.add(cycle.find(vertex => vertex !== a && vertex !== b));
  }
  if (common.size !== edgeOpposites.size || [...common].some(vertex => !edgeOpposites.has(vertex))) return false;

  const seenFaces = new Set();
  const edgeUse = new Map();
  for (const cycle of mesh.faces.values()) {
    const containsA = cycle.includes(a), containsB = cycle.includes(b);
    if (containsA && containsB && ![...Array(cycle.length).keys()].some(index =>
      (cycle[index] === a && cycle[(index + 1) % cycle.length] === b) ||
      (cycle[index] === b && cycle[(index + 1) % cycle.length] === a))) return false;

    const collapsed = [];
    for (const oldVertex of cycle) {
      const vertex = oldVertex === b ? a : oldVertex;
      if (!collapsed.length || collapsed.at(-1) !== vertex) collapsed.push(vertex);
    }
    if (collapsed.length > 1 && collapsed[0] === collapsed.at(-1)) collapsed.pop();
    if (collapsed.length < 3 || new Set(collapsed).size !== collapsed.length) {
      if (!containsA || !containsB) return false;
      continue;
    }
    const smallest = collapsed.indexOf(Math.min(...collapsed));
    const key = [...collapsed.slice(smallest), ...collapsed.slice(0, smallest)].join(',');
    if (seenFaces.has(key)) return false;
    seenFaces.add(key);
    collapsed.forEach((start, index) => {
      const end = collapsed[(index + 1) % collapsed.length];
      const edgeKey = start < end ? `${start},${end}` : `${end},${start}`;
      const count = (edgeUse.get(edgeKey) ?? 0) + 1;
      if (count > 2) edgeUse.set(edgeKey, count);
      else edgeUse.set(edgeKey, count);
    });
  }
  return [...edgeUse.values()].every(count => count <= 2);
}

function heapPush(heap, candidate) {
  let index = heap.length;
  heap.push(candidate);
  while (index) {
    const parent = Math.floor((index - 1) / 2);
    const other = heap[parent];
    if (other.cost < candidate.cost || (other.cost === candidate.cost && other.edge <= candidate.edge)) break;
    heap[index] = other;
    index = parent;
  }
  heap[index] = candidate;
}

function heapPop(heap) {
  const best = heap[0];
  const last = heap.pop();
  if (heap.length) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1, right = left + 1;
      if (left >= heap.length) break;
      const child = right < heap.length && (heap[right].cost < heap[left].cost ||
        (heap[right].cost === heap[left].cost && heap[right].edge < heap[left].edge)) ? right : left;
      if (heap[child].cost > last.cost || (heap[child].cost === last.cost && heap[child].edge >= last.edge)) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
  }
  return best;
}

function decimateCollapse(mesh, ratio) {
  const target = Math.floor(faceTriangleCount(mesh) * ratio + 1e-9);
  let result = mesh;
  let quadrics = collapseQuadrics(result);
  while (faceTriangleCount(result) > target) {
    const heap = [];
    for (const [edge, [a, b]] of result.edges) {
      if (!result.facesOfEdge(edge).size) continue;
      const candidate = collapseCandidate(result, a, b, quadrics);
      heapPush(heap, { a, b, ...candidate, edge });
    }
    let best = null;
    while (heap.length) {
      const candidate = heapPop(heap);
      if (collapseIsValid(result, candidate.a, candidate.b)) {
        best = candidate;
        break;
      }
    }
    if (!best) break;

    const merged = sumQuadrics(quadrics.get(best.a), quadrics.get(best.b));
    const collapsed = collapseEdge(result, best.a, best.b, best.point);
    const nextQuadrics = new Map();
    for (const vertex of result.verts.keys()) {
      if (vertex === best.b) continue;
      nextQuadrics.set(collapsed.remap.get(vertex), vertex === best.a ? merged : quadrics.get(vertex));
    }
    result = collapsed.mesh;
    quadrics = nextQuadrics;
  }
  return result;
}

function joinFaces(mesh, angle_limit) {
  const join = new Map();
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const [a, b] = [...faces];
    const na = faceNormal(mesh, a), nb = faceNormal(mesh, b);
    const angle = Math.acos(Math.max(-1, Math.min(1, na.reduce((sum, value, axis) => sum + value * nb[axis], 0))));
    if (angle <= angle_limit) {
      if (!join.has(a)) join.set(a, new Set());
      if (!join.has(b)) join.set(b, new Set());
      join.get(a).add(b);
      join.get(b).add(a);
    }
  }

  const components = [];
  const unseen = new Set(mesh.faces.keys());
  while (unseen.size) {
    const start = unseen.values().next().value;
    const component = new Set([start]);
    const queue = [start];
    unseen.delete(start);
    while (queue.length) {
      for (const other of join.get(queue.pop()) ?? []) {
        if (unseen.delete(other)) {
          component.add(other);
          queue.push(other);
        }
      }
    }
    components.push(component);
  }

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  for (const point of mesh.verts.values()) result.addVert(point);
  const faceComponent = new Map();
  components.forEach((component, index) => component.forEach(face => faceComponent.set(face, index)));
  for (const component of components) {
    const boundary = [];
    for (const faceId of component) {
      const face = mesh.faces.get(faceId);
      face.forEach((a, i) => {
        const b = face[(i + 1) % face.length];
        const edge = mesh.edgeBetween(a, b);
        const around = [...mesh.facesOfEdge(edge)];
        if (around.length !== 2 || faceComponent.get(around.find(id => id !== faceId)) !== faceComponent.get(faceId)) {
          boundary.push([a, b]);
        }
      });
    }
    const outgoing = new Map(boundary.map(([a, b]) => [a, b]));
    const cycle = [];
    if (boundary.length) {
      const start = boundary[0][0];
      let current = start;
      const seen = new Set();
      while (!seen.has(current) && outgoing.has(current)) {
        seen.add(current);
        cycle.push(current);
        current = outgoing.get(current);
      }
      if (current === start) cycle.push(start);
    }
    if (cycle.length < 4 || cycle.at(-1) !== cycle[0]) {
      // A malformed or holed region cannot be represented by a single polygon.
      for (const faceId of component) {
        const face = mesh.faces.get(faceId);
        result.addFace(face, mesh.materialIndices.get(faceId) ?? 0);
      }
    } else if (cycle.length >= 3) {
      const material = mesh.materialIndices.get(component.values().next().value) ?? 0;
      result.addFace(cycle.slice(0, -1), material);
    }
  }
  for (const [edge, [a, b]] of mesh.edges) {
    if (!mesh.facesOfEdge(edge).size) result.addEdge(a, b);
  }
  return result;
}

function unsubdivideOnce(mesh) {
  const center = [...mesh.verts.keys()].find(vertex => {
    const edges = mesh.vertexEdges.get(vertex);
    if (edges.size !== 4) return false;
    const faces = new Set([...edges].flatMap(edge => [...mesh.facesOfEdge(edge)]));
    return faces.size === 4 && [...faces].every(face => mesh.faces.get(face).length === 4);
  });
  if (center === undefined) return mesh;

  const around = new Set([...mesh.vertexEdges.get(center)].flatMap(edge => [...mesh.facesOfEdge(edge)]));
  const next = new Map();
  const triangles = [];
  for (const faceId of around) {
    const face = mesh.faces.get(faceId);
    const at = face.indexOf(center);
    const before = face[(at + face.length - 1) % face.length];
    const after = face[(at + 1) % face.length];
    next.set(after, before);
    triangles.push({ cycle: face.filter(vertex => vertex !== center), material: mesh.materialIndices.get(faceId) ?? 0 });
  }
  const centerCycle = [];
  const start = next.keys().next().value;
  let current = start;
  const seen = new Set();
  while (next.has(current) && !seen.has(current)) {
    seen.add(current);
    centerCycle.push(current);
    current = next.get(current);
  }
  if (current !== start || centerCycle.length !== 4 || triangles.some(face => face.cycle.length !== 3)) return mesh;

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const remap = new Map();
  for (const [id, point] of mesh.verts) if (id !== center) remap.set(id, result.addVert(point));
  for (const [faceId, face] of mesh.faces) {
    if (around.has(faceId)) continue;
    result.addFace(face.map(id => remap.get(id)), mesh.materialIndices.get(faceId) ?? 0);
  }
  for (const face of triangles) result.addFace(face.cycle.map(id => remap.get(id)), face.material);
  const centerMaterial = triangles[0]?.material ?? 0;
  result.addFace(centerCycle.map(id => remap.get(id)), centerMaterial);
  for (const [edgeId, [a, b]] of mesh.edges) {
    if (!mesh.facesOfEdge(edgeId).size && a !== center && b !== center) result.addEdge(remap.get(a), remap.get(b));
  }
  return result;
}

export function evaluateDecimate(mesh, { decimate_type, ratio, use_collapse_triangulate, angle_limit, delimit, iterations }) {
  if (!['COLLAPSE', 'DISSOLVE', 'UNSUBDIV'].includes(decimate_type)) throw new RangeError('Invalid Decimate mode');
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1 || typeof use_collapse_triangulate !== 'boolean' ||
      !Number.isFinite(angle_limit) || angle_limit < 0 || !Array.isArray(delimit) ||
      !Number.isInteger(iterations) || iterations < 0) throw new RangeError('Invalid Decimate settings');
  if (decimate_type === 'DISSOLVE') return joinFaces(mesh, angle_limit);
  if (decimate_type === 'UNSUBDIV') {
    let result = mesh;
    for (let iteration = 0; iteration < iterations; iteration++) result = unsubdivideOnce(result);
    return result;
  }
  return decimateCollapse(mesh, ratio);
}
