import { edgeChains } from './edge-loop-topology.js';

const f32 = Math.fround;
const axes = [0, 1, 2];

// Extend both ends of the first selected edge in mesh order. The disk walk
// starts from its second endpoint, which also determines the phase of Relax.
function distance(a, b) {
  const [x, y, z] = axes.map(axis => f32(a[axis] - b[axis]));
  return f32(Math.sqrt(f32(f32(f32(x * x) + f32(y * y)) + f32(z * z))));
}

function cumulativeLengths(points) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(f32(lengths[i - 1] + distance(points[i], points[i - 1])));
  return lengths;
}

function solveTridiagonal(lower, diagonal, upper, rhs) {
  const factors = [], result = [];
  let pivot = diagonal[0];
  result[0] = f32(rhs[0] / pivot);
  for (let i = 1; i < diagonal.length; i++) {
    factors[i] = f32(upper[i - 1] / pivot);
    pivot = f32(diagonal[i] - f32(lower[i] * factors[i]));
    result[i] = f32(f32(rhs[i] - f32(lower[i] * result[i - 1])) / pivot);
  }
  for (let i = result.length - 2; i >= 0; i--) result[i] = f32(result[i] - f32(factors[i + 1] * result[i + 1]));
  return result;
}

function splineCurvature(values, intervals, closed) {
  const size = values.length - Number(closed);
  const slope = intervals.map((width, i) => f32(f32(values[i + 1] - values[i]) / width));
  const lower = [], diagonal = [], upper = [], rhs = [];
  for (let i = 0; i < size; i++) {
    const prev = (i + size - 1) % size;
    const endpoint = !closed && (i === 0 || i === size - 1);
    lower[i] = endpoint ? 0 : intervals[prev];
    upper[i] = endpoint ? 0 : intervals[i];
    diagonal[i] = endpoint ? 1 : f32(2 * f32(lower[i] + upper[i]));
    rhs[i] = endpoint ? 0 : f32(3 * f32(slope[i] - slope[prev]));
  }
  if (!closed) return solveTridiagonal(lower, diagonal, upper, rhs);

  // Reduce the cyclic tridiagonal system to two ordinary solves.
  const last = size - 1;
  const corner = lower[0], gamma = -diagonal[0];
  diagonal[0] = f32(diagonal[0] - gamma);
  diagonal[last] = f32(diagonal[last] - f32(f32(corner * corner) / gamma));
  const result = solveTridiagonal(lower, diagonal, upper, rhs);
  const correction = Array(size).fill(0);
  correction[0] = gamma;
  correction[last] = corner;
  const response = solveTridiagonal(lower, diagonal, upper, correction);
  const ratio = f32(corner / gamma);
  const scale = f32(f32(result[0] + f32(ratio * result[last])) /
    f32(f32(1 + response[0]) + f32(ratio * response[last])));
  const curvature = result.map((value, i) => f32(value - f32(scale * response[i])));
  return [...curvature, curvature[0]];
}

function interpolator(points, lengths, interpolation, closed) {
  const intervals = lengths.slice(1).map((length, i) => f32(length - lengths[i]));
  const cubic = interpolation === 'CUBIC' && points.length >= 3 &&
    intervals.every(width => width > 0);
  const coefficients = cubic ? axes.map(axis => {
    const values = points.map(point => point[axis]);
    const c = splineCurvature(values, intervals, closed);
    return intervals.map((width, i) => {
      const slope = f32(f32(values[i + 1] - values[i]) / width);
      const b = f32(slope - f32(f32(width * f32(c[i + 1] + f32(2 * c[i]))) / 3));
      const d = f32(f32(c[i + 1] - c[i]) / f32(3 * width));
      return [b, c[i], d];
    });
  }) : null;

  let segment = 0;
  return length => {
    while (segment < intervals.length - 1 && lengths[segment + 1] < length) segment++;
    const width = intervals[segment];
    const offset = f32(length - lengths[segment]);
    const factor = width ? f32(offset / width) : 0;
    if (!coefficients) return axes.map(axis => f32(
      f32(points[segment][axis] * f32(1 - factor)) + f32(points[segment + 1][axis] * factor)));
    return axes.map(axis => {
      const [b, c, d] = coefficients[axis][segment];
      return f32(points[segment][axis] + f32(offset * f32(b + f32(offset * f32(c + f32(offset * d))))));
    });
  };
}

function relaxPhases(vertices, closed) {
  return [0, 1].map(phase => {
    // A closed chain with odd length wraps the second phase across its seam.
    const wraps = closed && phase === vertices.length % 2;
    const sequence = wraps ? [vertices.at(-1), ...vertices, vertices[0]] : [...vertices];
    const samples = sequence.map((vertex, index) => ({
      vertex,
      knot: index % 2 === (closed ? 0 : phase),
      moves: index % 2 !== (closed ? 0 : phase),
    }));
    if (closed) {
      if (wraps && vertices.length % 2 === 0) samples.pop();
      if (samples.at(-1).vertex !== samples[0].vertex) {
        samples.push({ ...samples[0] });
      }
    } else {
      samples[0].moves = samples.at(-1).moves = false;
    }
    return samples;
  });
}

export function relaxEdgeLoops(base, { iterations = 1, even_spacing = true, interpolation = 'CUBIC' } = {}) {
  const mesh = base.copy();
  for (const { vertices, closed } of edgeChains(mesh, mesh.selection.edges)) {
    const phases = relaxPhases(vertices, closed);
    for (let iteration = 0; iteration < iterations; iteration++) for (const phase of phases) {
      const points = phase.map(({ vertex }) => mesh.verts.get(vertex).map(f32));
      const lengths = cumulativeLengths(points);
      const knots = phase.flatMap((sample, index) => sample.knot ? [index] : []);
      if (knots.length < 2) continue;
      const knotLengths = knots.map(index => lengths[index]);
      const sampleAt = interpolator(knots.map(index => points[index]), knotLengths, interpolation, closed);
      let knot = 0;
      for (let index = 0; index < phase.length; index++) {
        if (phase[index].knot) knot++;
        if (!phase[index].moves) continue;
        const length = even_spacing ? f32(f32(knotLengths[knot - 1] + knotLengths[knot]) * 0.5) : lengths[index];
        const target = sampleAt(length);
        mesh.verts.set(phase[index].vertex, points[index].map((value, axis) => f32(f32(value + target[axis]) * 0.5)));
      }
    }
  }
  return mesh;
}

export function spaceEdgeLoops(base, { factor = 1, interpolation = 'CUBIC', lock = [false, false, false] } = {}) {
  const mesh = base.copy();
  if (!factor) return mesh;
  for (const { vertices, closed } of edgeChains(mesh, mesh.selection.edges)) {
    const points = vertices.map(vertex => mesh.verts.get(vertex).map(f32));
    if (closed) points.push(points[0]);
    const lengths = cumulativeLengths(points);
    const total = lengths.at(-1);
    if (!total) continue;
    const sampleAt = interpolator(points, lengths, interpolation, closed);
    const step = f32(total / (points.length - 1));
    for (let i = 1; i < points.length - 1; i++) {
      const target = sampleAt(f32(step * i));
      const original = mesh.verts.get(vertices[i]);
      mesh.verts.set(vertices[i], original.map((value, axis) =>
        lock[axis] ? value : f32(f32(points[i][axis] * f32(1 - factor)) + f32(target[axis] * factor))));
    }
  }
  return mesh;
}
