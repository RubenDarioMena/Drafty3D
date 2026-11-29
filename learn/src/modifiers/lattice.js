export const latticeDefaults = Object.freeze({ object: null, strength: 1 });

const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);

function linearWeights(t, count) {
  const clamped = Math.max(0, Math.min(count - 1, t));
  const low = Math.floor(clamped), high = Math.min(count - 1, low + 1);
  const fraction = clamped - low;
  return [[low, 1 - fraction], [high, fraction]];
}

function bsplineWeights(t, count) {
  const index = Math.floor(t), fraction = t - index;
  const f2 = fraction*fraction, f3 = f2*fraction;
  const basis = [(1 - 3*fraction + 3*f2 - f3) / 6,
    (4 - 6*f2 + 3*f3) / 6,
    (1 + 3*fraction + 3*f2 - 3*f3) / 6,
    f3 / 6];
  const indices = [index - 1, index, index + 1, index + 2].map(value => Math.max(0, Math.min(count - 1, value)));
  const combined = new Map();
  indices.forEach((value, i) => combined.set(value, (combined.get(value) ?? 0) + basis[i]));
  return [...combined];
}

function clone(mesh) {
  return Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
}

export function evaluateLattice(mesh, { object, strength, targets }) {
  if (!Number.isFinite(strength) || strength < 0) throw new RangeError('Invalid Lattice strength');
  if (object == null || !mesh.verts.size || !strength) return mesh;
  const lattice = targets?.find(item => item.name === object)?.lattice;
  if (!lattice) throw new RangeError('Missing Lattice object for ' + object);
  const { dimensions, points, bounds, scale = [1, 1, 1] } = lattice;
  if (!Array.isArray(dimensions) || dimensions.length !== 3 || dimensions.some(n => !Number.isInteger(n) || n < 2) ||
      !Array.isArray(points) || points.length !== dimensions[0]*dimensions[1]*dimensions[2] ||
      !['KEY_LINEAR', 'KEY_BSPLINE'].includes(lattice.interpolation)) {
    throw new RangeError('Invalid Lattice object');
  }
  const result = clone(mesh), [nx, ny, nz] = dimensions;
  const low = bounds?.map(axis => axis[0]) ?? [-1, -1, -1];
  const high = bounds?.map(axis => axis[1]) ?? [1, 1, 1];
  const index = (i, j, k) => k*nx*ny + j*nx + i;
  for (const [id, input] of mesh.verts) {
    const point = Array.from(input);
    const parameters = [nx, ny, nz].map((count, axis) =>
      (point[axis] / scale[axis] - low[axis]) / (high[axis] - low[axis]) * (count - 1));
    const weightFunction = lattice.interpolation === 'KEY_LINEAR' ? linearWeights : bsplineWeights;
    const axes = parameters.map((value, axis) => weightFunction(value, dimensions[axis]));
    const displacement = [0, 0, 0];
    for (const [i, wi] of axes[0]) for (const [j, wj] of axes[1]) for (const [k, wk] of axes[2]) {
      const rest = [0, 1, 2].map(axis => low[axis] + (high[axis] - low[axis]) * [i, j, k][axis] / (dimensions[axis] - 1));
      const delta = subtract(points[index(i, j, k)], rest);
      for (let axis = 0; axis < 3; axis++) displacement[axis] += delta[axis] * wi * wj * wk * scale[axis];
    }
    result.verts.set(id, new Float64Array(add(point, displacement.map(value => value * strength))));
  }
  return result;
}
