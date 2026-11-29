const UV_EPSILON = 1e-5;
const sameUV = (a, b) => Math.abs(a[0] - b[0]) <= UV_EPSILON && Math.abs(a[1] - b[1]) <= UV_EPSILON;

function activeLayer(mesh) {
  if (!(mesh.uvLayers instanceof Map)) mesh.uvLayers = new Map();
  let name = mesh.activeUVLayer;
  if (!name || !mesh.uvLayers.has(name)) {
    name ||= 'UVMap';
    mesh.activeUVLayer = name;
    mesh.uvLayers.set(name, new Map());
  }
  return mesh.uvLayers.get(name);
}

function boundaryLoops(mesh) {
  const boundary = new Map();
  for (const [edge, incident] of mesh.edgeFaces) {
    if (incident.size !== 1) continue;
    const [a, b] = mesh.edges.get(edge);
    if (!boundary.has(a)) boundary.set(a, new Set());
    if (!boundary.has(b)) boundary.set(b, new Set());
    boundary.get(a).add(b); boundary.get(b).add(a);
  }
  const loops = [], visited = new Set();
  for (const start of boundary.keys()) {
    if (visited.has(start)) continue;
    const loop = [], queue = [start]; visited.add(start);
    while (queue.length) {
      const vertex = queue.shift(); loop.push(vertex);
      for (const neighbor of boundary.get(vertex)) if (!visited.has(neighbor)) {
        visited.add(neighbor); queue.push(neighbor);
      }
    }
    if (loop.length > 2 && loop.every(vertex => boundary.get(vertex).size === 2)) loops.push(loop);
  }
  return loops;
}

function isInteriorBoundary(mesh, loop) {
  const points = [...mesh.verts.values()];
  const bounds = [0, 1, 2].map(axis => [Math.min(...points.map(point => point[axis])), Math.max(...points.map(point => point[axis]))]);
  const activeAxes = bounds.flatMap(([min, max], axis) => max - min > UV_EPSILON ? [axis] : []);
  // An enclosed loop sits inside the mesh bounds on every non-flat axis.
  return loop.every(vertex => {
    const point = mesh.verts.get(vertex);
    return activeAxes.every(axis => Math.abs(point[axis] - bounds[axis][0]) > UV_EPSILON &&
      Math.abs(point[axis] - bounds[axis][1]) > UV_EPSILON);
  });
}

/** Smooth UV stretch with Jacobi relaxation over continuous UV vertices.
 * Pins are fixed boundary conditions; `blend` mixes the relaxed result with
 * the current map and `iterations` controls the number of passes.
 */
export function minimizeStretch(mesh, options = {}) {
  const fillHoles = Boolean(options.fill_holes ?? options.fillHoles ?? true);
  const blend = Number(options.blend ?? 0);
  const iterations = Number(options.iterations ?? 0);
  if (!Number.isFinite(blend) || blend < 0 || blend > 1) throw new RangeError('Stretch blend must be between 0 and 1');
  if (!Number.isInteger(iterations) || iterations < 0) throw new RangeError('Stretch iterations must be a non-negative integer');
  const layer = activeLayer(mesh);
  const nodes = [], byVertex = new Map(), constraints = new Map();
  const getNode = (vertex, uv, faceId, corner) => {
    let candidates = byVertex.get(vertex);
    if (!candidates) byVertex.set(vertex, candidates = []);
    let node = candidates.find(candidate => sameUV(candidate.uv, uv));
    if (!node) {
      node = { id: nodes.length, vertex, uv: uv.slice(), refs: [], pinned: false };
      candidates.push(node); nodes.push(node);
    }
    const flags = mesh.uvPins?.get(faceId) ?? [];
    node.pinned ||= Boolean(flags[corner]);
    node.refs.push({ faceId, corner });
    return node;
  };
  const addConstraint = (left, right, geometryLength) => {
    if (left === right) return;
    const a = Math.min(left.id, right.id), b = Math.max(left.id, right.id);
    const key = `${a}:${b}`;
    const constraint = constraints.get(key) ?? { left: nodes[a], right: nodes[b], geometryLength: 0, samples: 0 };
    constraint.geometryLength += geometryLength;
    constraint.samples++;
    constraints.set(key, constraint);
  };
  for (const [faceId, face] of mesh.faces) {
    const uvs = layer.get(faceId);
    if (!uvs || uvs.length !== face.length) continue;
    const corners = face.map((vertex, corner) => getNode(vertex, uvs[corner], faceId, corner));
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i], b = corners[(i + 1) % corners.length];
      const p = mesh.verts.get(face[i]), q = mesh.verts.get(face[(i + 1) % face.length]);
      addConstraint(a, b, Math.hypot(...p.map((value, axis) => value - q[axis])));
    }
  }

  if (fillHoles) {
    for (const loop of boundaryLoops(mesh).filter(value => isInteriorBoundary(mesh, value))) {
      const ringNodes = loop.flatMap(vertex => byVertex.get(vertex) ?? []);
      // Virtual diagonals approximate the C parametrizer's filled-hole chart.
      for (let i = 0; i < ringNodes.length; i++) for (let j = i + 2; j < ringNodes.length; j++) {
        if (i === 0 && j === ringNodes.length - 1) continue;
        const a = mesh.verts.get(ringNodes[i].vertex), b = mesh.verts.get(ringNodes[j].vertex);
        addConstraint(ringNodes[i], ringNodes[j], Math.hypot(...a.map((value, axis) => value - b[axis])));
      }
    }
  }

  const edges = [...constraints.values()].map(edge => ({ ...edge, geometryLength: edge.geometryLength / edge.samples }));
  const geometryLength = edges.reduce((sum, edge) => sum + edge.geometryLength, 0);
  const uvLength = edges.reduce((sum, edge) => sum + Math.hypot(edge.left.uv[0] - edge.right.uv[0], edge.left.uv[1] - edge.right.uv[1]), 0);
  const uvPerGeometryUnit = geometryLength > 0 ? uvLength / geometryLength : 1;
  for (const edge of edges) edge.targetLength = edge.geometryLength * uvPerGeometryUnit;
  const relaxation = 0.5 * (1 - blend);
  for (let pass = 0; pass < iterations; pass++) {
    const forces = nodes.map(() => [0, 0]), degrees = nodes.map(() => 0);
    for (const edge of edges) {
      const dx = edge.right.uv[0] - edge.left.uv[0], dy = edge.right.uv[1] - edge.left.uv[1];
      const distance = Math.hypot(dx, dy);
      if (distance < 1e-12) continue;
      const correction = relaxation * 0.5 * (distance - edge.targetLength) / distance;
      forces[edge.left.id][0] += dx * correction;
      forces[edge.left.id][1] += dy * correction;
      forces[edge.right.id][0] -= dx * correction;
      forces[edge.right.id][1] -= dy * correction;
      degrees[edge.left.id]++; degrees[edge.right.id]++;
    }
    nodes.forEach((node, index) => {
      if (node.pinned || !degrees[index]) return;
      node.uv[0] += forces[index][0] / degrees[index];
      node.uv[1] += forces[index][1] / degrees[index];
    });
  }
  for (const node of nodes) for (const ref of node.refs) {
    const values = layer.get(ref.faceId);
    values[ref.corner] = node.uv.slice();
  }
  return mesh;
}

export const minimize_stretch = minimizeStretch;
