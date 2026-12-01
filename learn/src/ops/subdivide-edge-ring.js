import { cross, faceNormal, unit } from './geometry.js';
import { edgeChains, lerp, splitEdge, splitFace } from './edge-loop-topology.js';

const f32 = Math.fround;
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const add = (a, b) => a.map((value, axis) => value + b[axis]);
const scale = (a, factor) => a.map(value => value * factor);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);

function loopCenter(points) {
  let center = [0, 0, 0], total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const length = Math.hypot(...sub(a, b));
    center = add(center, scale(add(a, b), length));
    total += length;
  }
  return total ? scale(center, 0.5 / total) : center;
}

function loopNormal(points, direction) {
  const normal = points.reduce((sum, point, i) => add(sum, cross(point, points[(i + 1) % points.length])), [0, 0, 0]);
  if (Math.hypot(...normal) > 1e-10) return unit(normal);
  const aligned = points.reduce((sum, point, i) => {
    const edge = sub(points[(i + 1) % points.length], point);
    return add(sum, cross(cross(edge, direction), edge));
  }, [0, 0, 0]);
  return Math.hypot(...aligned) > 1e-10 ? unit(aligned) : [0, 0, 1];
}

function bezierSamples(a, b, normalA, normalB, smoothness, divisions) {
  const between = sub(b, a), normalCross = cross(normalA, normalB);
  const crease = dot(normalA, normalB);
  // Blender's handle-length correction blends the opposed-tangent case
  // into the circular-arc handle length as the end tangents approach 90°.
  const arcHandle = f32(1.3333330154418945);
  const ratio = crease < 0 ? (1 + crease) * arcHandle - crease * 0.75 : arcHandle;
  const crossLengthSquared = dot(normalCross, normalCross);
  const along = crossLengthSquared > 2 ** -23
    ? sub(between, scale(normalCross, dot(normalCross, between) / crossLengthSquared)) : between;
  const handle = Math.hypot(...along) * 0.5 * ratio * smoothness;
  const controlA = add(a, scale(normalA, handle));
  const controlB = add(b, scale(normalB, handle));
  // Forward differences reproduce the sampling of the Blender curve utility.
  return a.map((start, axis) => {
    const end = b[axis], p = f32(controlA[axis]), q = f32(controlB[axis]);
    const step = f32(1 / divisions), two = f32(step * step), three = f32(two * step);
    const c1 = f32(3 * f32(p - start));
    const c2 = f32(3 * f32(f32(start - f32(2 * p)) + q));
    const c3 = f32(f32(end - start) + f32(3 * f32(p - q)));
    const d1 = f32(step * c1), d2 = f32(two * c2), d3 = f32(three * c3);
    let value = f32(start), delta = f32(f32(d1 + d2) + d3), change = f32(f32(2 * d2) + f32(6 * d3));
    const acceleration = f32(6 * d3);
    return Array.from({ length: divisions + 1 }, () => {
      const sample = value;
      value = f32(value + delta);
      delta = f32(delta + change);
      change = f32(change + acceleration);
      return sample;
    });
  });
}

function profile(shape, factor, t) {
  const value = 1 - 2 * Math.abs(0.5 - t);
  const falloff = {
    SMOOTH: () => value * value * (3 - 2 * value),
    SPHERE: () => Math.sqrt(value * (2 - value)),
    ROOT: () => Math.sqrt(value),
    INVERSE_SQUARE: () => value * (2 - value),
    SHARP: () => value * value,
    LINEAR: () => value,
  };
  return 1 + factor * falloff[shape]();
}

function transport(vector, from, to) {
  const axis = cross(from, to);
  const cosine = dot(from, to);
  if (cosine <= -1 + 1e-10) return vector;
  const perpendicular = cross(axis, vector);
  return add(add(vector, perpendicular), scale(cross(axis, perpendicular), 1 / (1 + cosine)));
}

function ringPositions(base, rungs, railA, railB, faces, options) {
  const divisions = options.number_cuts + 1, { interpolation, smoothness, profile_shape_factor, profile_shape } = options;
  const pointsA = railA.map(vertex => Array.from(base.verts.get(vertex), f32));
  const pointsB = railB.map(vertex => Array.from(base.verts.get(vertex), f32));
  const centerA = loopCenter(pointsA), centerB = loopCenter(pointsB);
  const direction = unit(sub(centerB, centerA));
  const orient = (normal, toward) => dot(normal, toward) < 0 ? scale(normal, -1) : normal;
  const normalA = orient(loopNormal(pointsA, direction), direction);
  const normalB = orient(loopNormal(pointsB, direction), scale(direction, -1));
  const path = interpolation === 'LINEAR' ? null : bezierSamples(centerA, centerB, normalA, normalB, smoothness, divisions);
  const centers = Array.from({ length: divisions + 1 }, (_, i) =>
    path ? path.map(axis => axis[i]) : lerp(centerA, centerB, i / divisions));
  const tangents = [normalA];
  for (let i = 1; i < divisions; i++) {
    tangents.push(unit(add(unit(sub(centers[i], centers[i - 1])), unit(sub(centers[i + 1], centers[i])))));
  }
  tangents.push(scale(normalB, -1));
  const surfaceNormal = (rail, index, closed) => {
    const vertex = rail[index], inside = [0, 0, 0], outside = [0, 0, 0];
    for (const neighbor of [index ? rail[index - 1] : closed ? rail.at(-1) : undefined,
      index < rail.length - 1 ? rail[index + 1] : closed ? rail[0] : undefined]) {
      if (neighbor === undefined) continue;
      const edge = base.edgeBetween(vertex, neighbor);
      for (const face of base.facesOfEdge(edge)) {
        const cycle = base.faces.get(face), corner = cycle.indexOf(vertex);
        const outgoing = cycle[(corner + 1) % cycle.length] === neighbor;
        const segment = sub(base.verts.get(neighbor), base.verts.get(vertex));
        const tangent = unit(cross(faceNormal(base, face), outgoing ? segment : scale(segment, -1)));
        const normal = faces.has(face) ? inside : outside;
        tangent.forEach((value, axis) => { normal[axis] += value; });
      }
    }
    return Math.hypot(...outside) ? unit(scale(outside, -1)) : unit(inside);
  };
  const closed = faces.size === rungs.length;
  const samples = new Map();
  for (const [index, edge] of rungs.entries()) {
    const a = pointsA[index], b = pointsB[index];
    const curve = interpolation === 'SURFACE' ? bezierSamples(a, b, surfaceNormal(railA, index, closed),
      surfaceNormal(railB, index, closed), smoothness, divisions) : null;
    const fromA = [sub(a, centerA)], fromB = Array(divisions + 1);
    fromB[divisions] = sub(b, centerB);
    if (interpolation === 'PATH') for (let i = 1; i <= divisions; i++) {
      fromA[i] = transport(fromA[i - 1], tangents[i - 1], tangents[i]);
      const opposite = divisions - i;
      fromB[opposite] = transport(fromB[opposite + 1], tangents[opposite + 1], tangents[opposite]);
    }
    const positions = Array.from({ length: divisions - 1 }, (_, index) => {
      const i = index + 1, t = f32(i / divisions), radius = profile(profile_shape, profile_shape_factor, t);
      if (curve) return lerp(centers[i], curve.map(axis => axis[i]), radius);
      if (interpolation === 'PATH') return add(centers[i], scale(lerp(fromA[i], fromB[i], t), radius));
      return lerp(centers[i], lerp(a, b, t), radius);
    });
    samples.set(edge, base.edges.get(edge)[1] === railA[index] ? positions : positions.reverse());
  }
  return samples;
}

export function subdivideEdgeRing(base, {
  number_cuts = 10, interpolation = 'PATH', smoothness = 1, profile_shape_factor = 0, profile_shape = 'SMOOTH',
} = {}) {
  const options = { number_cuts, interpolation, smoothness, profile_shape_factor, profile_shape };
  const mesh = base.copy(), selected = new Set(base.selection.edges);
  if (!options.number_cuts || !selected.size) return mesh;
  const rails = new Set(), faces = new Set();
  for (const edge of selected) for (const face of base.facesOfEdge(edge)) {
    if (faces.has(face) || base.hidden.faces.has(face)) continue;
    const cycle = base.faces.get(face);
    if (cycle.length !== 4) continue;
    const edges = cycle.map((vertex, i) => base.edgeBetween(vertex, cycle[(i + 1) % cycle.length]));
    if (edges.filter(edge => selected.has(edge)).length !== 2 ||
      selected.has(edges[0]) !== selected.has(edges[2])) continue;
    faces.add(face);
    for (const side of edges) if (!selected.has(side)) rails.add(side);
  }

  const chains = edgeChains(base, rails);
  const chainOf = new Map();
  for (const chain of chains) for (const vertex of chain.vertices) chainOf.set(vertex, chain);
  const paired = new Set();
  for (const chain of chains) {
    if (paired.has(chain)) continue;
    const railA = chain.vertices, railB = [], rungs = [], stripFaces = new Set();
    for (const vertex of railA) {
      const rung = [...base.vertexEdges.get(vertex)].find(edge => selected.has(edge));
      if (rung === undefined) break;
      rungs.push(rung);
      railB.push(base.edges.get(rung).find(endpoint => endpoint !== vertex));
      for (const face of base.facesOfEdge(rung)) if (faces.has(face)) stripFaces.add(face);
    }
    const other = chainOf.get(railB[0]);
    if (!other || other === chain || paired.has(other) || rungs.length !== railA.length ||
      other.vertices.length !== railB.length || stripFaces.size < 1 ||
      railB.some(vertex => chainOf.get(vertex) !== other)) continue;
    paired.add(chain);
    paired.add(other);

    const positions = ringPositions(base, rungs, railA, railB, stripFaces, options);
    for (const rung of rungs.toReversed()) {
      const original = base.edges.get(rung);
      let from = original[1];
      for (const [index, point] of positions.get(rung).entries()) {
        const factor = 1 / (options.number_cuts + 1 - index);
        from = splitEdge(mesh, rung, from, factor, point.map(f32));
      }
    }
    for (let face of [...stripFaces].reverse()) {
      const cycle = mesh.faces.get(face);
      const rail = cycle.findIndex((vertex, i) => rails.has(mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length])));
      if (rail < 0) continue;
      let a = cycle[(rail + cycle.length - 1) % cycle.length], b = cycle[(rail + 2) % cycle.length];
      for (let i = 0; i < options.number_cuts; i++) {
        const split = splitFace(mesh, face, a, b);
        if (!split) break;
        if (mesh.faces.get(split.child).length >= mesh.faces.get(face).length) face = split.child;
        const remainder = mesh.faces.get(face), index = remainder.indexOf(a);
        const forward = remainder[(index + 1) % remainder.length] === b;
        a = remainder[(index + (forward ? remainder.length - 1 : 1)) % remainder.length];
        const atB = remainder.indexOf(b);
        b = remainder[(atB + (forward ? 1 : remainder.length - 1)) % remainder.length];
        if (!forward) [a, b] = [b, a];
      }
    }
  }
  return mesh;
}
