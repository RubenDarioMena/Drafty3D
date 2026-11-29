export const laplacianSmoothDefaults = Object.freeze({
  iterations: 1,
  lambda_factor: 0.01,
  lambda_border: 0.01,
  use_volume_preserve: true,
  use_normalized: true,
  use_x: true,
  use_y: true,
  use_z: true,
});

const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value*b[axis], 0);
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];

function cotangentWeights(mesh) {
  const weights = new Map([...mesh.edges.keys()].map(id => [id, 0]));
  for (const face of mesh.faces.values()) {
    for (let i = 1; i + 1 < face.length; i++) {
      const ids = [face[0], face[i], face[i + 1]];
      const points = ids.map(id => mesh.verts.get(id));
      for (let corner = 0; corner < 3; corner++) {
        const a = points[(corner + 1) % 3], b = points[(corner + 2) % 3], c = points[corner];
        const va = sub(a, c), vb = sub(b, c);
        const crossLength = Math.hypot(...cross(va, vb));
        if (!crossLength) continue;
        const cotangent = dot(va, vb) / crossLength;
        const edgeId = mesh.edgeBetween(ids[(corner + 1) % 3], ids[(corner + 2) % 3]);
        weights.set(edgeId, weights.get(edgeId) + cotangent);
      }
    }
  }
  return weights;
}

function signedVolume(mesh, positions) {
  let volume = 0;
  for (const face of mesh.faces.values()) {
    const a = positions.get(face[0]);
    for (let i = 1; i + 1 < face.length; i++) {
      const b = positions.get(face[i]), c = positions.get(face[i + 1]);
      volume += a[0]*(b[1]*c[2] - b[2]*c[1]) + a[1]*(b[2]*c[0] - b[0]*c[2]) + a[2]*(b[0]*c[1] - b[1]*c[0]);
    }
  }
  return volume / 6;
}

function clone(mesh) {
  return Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
}

export function evaluateLaplacianSmooth(mesh, { iterations, lambda_factor, lambda_border, use_volume_preserve,
  use_normalized, use_x, use_y, use_z }) {
  if (!Number.isInteger(iterations) || iterations < 0 || !Number.isFinite(lambda_factor) ||
      !Number.isFinite(lambda_border) || [use_volume_preserve, use_normalized, use_x, use_y, use_z]
        .some(value => typeof value !== 'boolean')) throw new RangeError('Invalid Laplacian Smooth settings');
  if (!iterations || !mesh.verts.size || (!lambda_factor && !lambda_border)) return mesh;
  const enabled = [use_x, use_y, use_z];
  const weights = cotangentWeights(mesh);
  const boundary = new Set();
  for (const [edgeId, edge] of mesh.edges) if (mesh.edgeFaces.get(edgeId)?.size === 1) edge.forEach(id => boundary.add(id));
  const original = new Map([...mesh.verts].map(([id, point]) => [id, Array.from(point)]));
  const originalVolume = signedVolume(mesh, original);
  let positions = new Map([...original].map(([id, point]) => [id, point.slice()]));
  for (let iteration = 0; iteration < iterations; iteration++) {
    const next = new Map();
    for (const [id, point] of positions) {
      const incident = [...mesh.vertexEdges.get(id)];
      if (!incident.length) { next.set(id, point); continue; }
      const lambda = boundary.has(id) ? lambda_border : lambda_factor;
      let totalWeight = 0;
      const laplace = [0, 0, 0];
      for (const edgeId of incident) {
        const [a, b] = mesh.edges.get(edgeId), otherId = a === id ? b : a;
        const weight = weights.get(edgeId);
        if (!Number.isFinite(weight)) continue;
        totalWeight += weight;
        const other = positions.get(otherId);
        for (let axis = 0; axis < 3; axis++) laplace[axis] += weight * (other[axis] - point[axis]);
      }
      if (use_normalized && Math.abs(totalWeight) > 1e-15) {
        for (let axis = 0; axis < 3; axis++) laplace[axis] /= totalWeight;
      }
      next.set(id, point.map((value, axis) => enabled[axis] ? value + lambda * laplace[axis] : value));
    }
    positions = next;
    if (use_volume_preserve && originalVolume && positions.size === mesh.verts.size) {
      const volume = signedVolume(mesh, positions);
      if (volume && Math.sign(volume) === Math.sign(originalVolume)) {
        const centroid = [0, 1, 2].map(axis => [...positions.values()].reduce((sum, p) => sum + p[axis], 0) / positions.size);
        const factor = Math.cbrt(Math.abs(originalVolume / volume));
        positions = new Map([...positions].map(([id, point]) => [id, point.map((value, axis) => centroid[axis] + (value - centroid[axis]) * factor)]));
      }
    }
  }
  const result = clone(mesh);
  for (const [id, point] of positions) result.verts.set(id, new Float64Array(point));
  return result;
}
