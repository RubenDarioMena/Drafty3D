import { Mesh, copyVertexGroupWeights } from '../mesh.js';
import { cross, faceNormal, unit } from './geometry.js';

function cornerVertex(mesh, source, point) {
  const vertex = mesh.addVert(point);
  copyVertexGroupWeights(mesh, source, vertex);
  return vertex;
}

// Walk the oriented face corners around a vertex, starting at a selected edge.
// Each corner runs from its incoming spoke to its outgoing spoke.
function faceFan(mesh, vertex, start) {
  const corners = new Map();
  for (const spoke of mesh.vertexEdges.get(vertex)) {
    for (const face of mesh.facesOfEdge(spoke)) {
      const cycle = mesh.faces.get(face);
      const i = cycle.indexOf(vertex);
      const previous = cycle[(i + cycle.length - 1) % cycle.length];
      const next = cycle[(i + 1) % cycle.length];
      corners.set(mesh.edgeBetween(previous, vertex), { face, next: mesh.edgeBetween(vertex, next) });
    }
  }
  const fan = [];
  let spoke = start;
  do {
    const corner = corners.get(spoke);
    if (!corner || fan.length >= corners.size) throw new RangeError('Expected a closed face fan');
    const neighbor = mesh.edges.get(spoke).find(v => v !== vertex);
    const origin = mesh.verts.get(vertex);
    const direction = unit(Array.from(mesh.verts.get(neighbor), (x, i) => x - origin[i]));
    fan.push({ spoke, face: corner.face, direction });
    spoke = corner.next;
  } while (spoke !== start);
  if (fan.length !== mesh.vertexEdges.get(vertex).size) throw new RangeError('Expected a manifold vertex');
  return fan;
}

// A quadrant of x^r + y^r = 1. Its diagonal coordinate is sqrt(profile).
// As in find_even_superellipse_chords, use symmetry and equal Euclidean
// chords. Bisect the common length until the two half-rows meet.
function profileSpacing(profile, count) {
  if (profile === 0.5) return t => [Math.sin(t * Math.PI / 2), Math.cos(t * Math.PI / 2)];
  const exponent = -2 / Math.log2(profile);
  const diagonal = Math.sqrt(profile);
  const height = x => (1 - x ** exponent) ** (1 / exponent);
  // Each bisection resolves the 52 fraction bits of a double.
  const precision = 52;
  const half = Math.floor(count / 2);
  const row = Array(count + 1);
  row[0] = [0, 1];
  row[count] = [1, 0];
  if (count % 2 === 0) row[half] = [diagonal, diagonal];
  const steps = Math.floor((count - 1) / 2);
  let low = 0, high = Math.SQRT2;
  for (let i = 0; i < precision; i++) {
    const chord = (low + high) / 2;
    let x = 0, y = 1;
    for (let k = 1; k <= steps; k++) {
      let left = x, right = Math.min(diagonal, x + chord);
      for (let j = 0; j < precision; j++) {
        const mid = (left + right) / 2;
        if (Math.hypot(mid - x, height(mid) - y) < chord) left = mid;
        else right = mid;
      }
      x = (left + right) / 2;
      y = height(x);
      row[k] = [x, y];
      row[count - k] = [y, x];
    }
    const gap = count % 2 ? Math.SQRT2 * (y - x) : Math.hypot(diagonal - x, diagonal - y);
    if (gap > chord) low = chord;
    else high = chord;
  }
  return t => row[Math.round(t * count)];
}

function profileRow(mesh, origin, a, b, segments, spacing, source) {
  const first = mesh.verts.get(a), last = mesh.verts.get(b);
  const row = [a];
  for (let k = 1; k < segments; k++) {
    const [u, v] = spacing(k / segments);
    row.push(cornerVertex(mesh, source, origin.map((x, i) => x + (1 - u) * (first[i] - x)
      + (1 - v) * (last[i] - x))));
  }
  return [...row, b];
}

// Offset the face sector between successive beveled spokes. A common face
// uses the intersection of its offset lines. Otherwise slide along the rails.
function offsetSector(mesh, origin, fan, start, end, offset, corners, source) {
  const at = i => fan[i % fan.length];
  const add = (direction, distance) => cornerVertex(mesh, source, origin.map((x, i) => x + distance * direction[i]));
  const a = at(start), b = at(end);
  if (end === start + 1) {
    const bisector = unit(a.direction.map((x, i) => x + b.direction[i]));
    const id = add(bisector, offset / Math.hypot(...cross(a.direction, bisector)));
    corners.set(a.face, [id]);
    return [id];
  }
  const rails = [];
  for (let i = start + 1; i < end; i++) {
    const rail = at(i);
    const bevel = i === start + 1 ? a : i === end - 1 ? b : null;
    const sine = bevel ? Math.hypot(...cross(bevel.direction, rail.direction)) : 1;
    rails.push(add(rail.direction, offset / sine));
  }
  corners.set(a.face, [rails[0]]);
  for (let i = 1; i < rails.length; i++) corners.set(at(start + i).face, rails.slice(i - 1, i + 1));
  corners.set(at(end - 1).face, [rails.at(-1)]);
  return rails;
}

const sidesOfCorner = [0, 1, 2];
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const mean = (...points) => points[0].map((_, i) =>
  points.reduce((sum, point) => sum + point[i], 0) / points.length);
const mix = (a, b, t) => a.map((v, i) => v + t * (b[i] - v));

// Three square grids meet at the extraordinary vertex. Crossing the right
// or upper seam rotates the coordinates into the neighboring pole's grid.
function cornerGrid(half) {
  const sectors = Array.from({ length: 3 }, () => []);
  function location(side, x, y) {
    if (x === half && y === half) side = 0;
    else if (x >= half) [side, x, y] = [(side + 1) % 3, y, 2 * half - x];
    else if (y > half) [side, x, y] = [(side + 2) % 3, 2 * half - y, x];
    return [sectors[side], y * (half + 1) + x];
  }
  return { half,
    get(side, x, y) {
      const [sector, index] = location(side, x, y);
      return sector[index];
    },
    set(side, x, y, point) {
      const [sector, index] = location(side, x, y);
      sector[index] = point;
    },
  };
}

function cubicSubdiv(coarse, profile) {
  const half = 2 * coarse.half;
  const fine = cornerGrid(half);
  // Convert interpolating profile samples to cubic control points before
  // averaging the interior. Restore the exact boundary after subdivision.
  for (const side of sidesOfCorner) {
    for (const parity of [0, 1]) {
      for (let k = parity; k <= 2 * half; k += 2) {
        let p = profile(side, k / (2 * half));
        if (k && k < 2 * half) {
          const a = parity ? fine.get(side, k - 1, 0) : coarse.get(side, k / 2 - 1, 0);
          const b = parity ? fine.get(side, k + 1, 0) : coarse.get(side, k / 2 + 1, 0);
          p = p.map((v, i) => v - (a[i] + b[i] - 2 * v) / 6);
        }
        fine.set(side, k, 0, p);
      }
    }
  }
  // Blender copies the corrected half-row into the coarse sector. The
  // neighboring sector owns the other half and retains its sampled profile.
  for (const side of sidesOfCorner) {
    for (let k = 0; k <= coarse.half; k++) coarse.set(side, k, 0, fine.get(side, 2 * k, 0));
  }

  // Face points, then edge points, then updated vertices. Each stencil
  // reads the completed preceding pass across all three sectors.
  for (const side of sidesOfCorner) {
    for (let y = 0; y < coarse.half; y++) {
      for (let x = 0; x < coarse.half; x++) {
        fine.set(side, 2 * x + 1, 2 * y + 1, mean(coarse.get(side, x, y), coarse.get(side, x + 1, y),
          coarse.get(side, x, y + 1), coarse.get(side, x + 1, y + 1)));
      }
    }
  }
  for (const side of sidesOfCorner) {
    for (let y = 1; y <= half; y++) {
      for (let x = 1; x < half; x++) {
        if ((x + y) % 2 === 0) continue;
        const dx = x % 2, dy = y % 2;
        fine.set(side, x, y, mean(coarse.get(side, (x - dx) / 2, (y - dy) / 2),
          coarse.get(side, (x + dx) / 2, (y + dy) / 2), fine.get(side, x - dy, y - dx),
          fine.get(side, x + dy, y + dx)));
      }
    }
  }
  for (const side of sidesOfCorner) {
    for (let y = 2; y <= half; y += 2) {
      for (let x = 2; x < half; x += 2) {
        const edges = mean(fine.get(side, x - 1, y), fine.get(side, x + 1, y),
          fine.get(side, x, y - 1), fine.get(side, x, y + 1));
        const faces = mean(fine.get(side, x - 1, y - 1), fine.get(side, x + 1, y - 1),
          fine.get(side, x - 1, y + 1), fine.get(side, x + 1, y + 1));
        const old = coarse.get(side, x / 2, y / 2);
        fine.set(side, x, y, edges.map((v, i) => v + (old[i] - faces[i]) / 4));
      }
    }
  }
  const faces = mean(...sidesOfCorner.map(s => fine.get(s, half - 1, half - 1)));
  const edges = mean(...sidesOfCorner.map(s => fine.get(s, half - 1, half)));
  const old = coarse.get(0, coarse.half, coarse.half);
  // Sabin's extraordinary-vertex coefficient for valence three (Blender's gamma table).
  fine.set(0, half, half, edges.map((v, i) => v + 0.06524758 * (old[i] - faces[i])));
  for (const side of sidesOfCorner) {
    for (let k = 0; k < 2 * half; k++) fine.set(side, k, 0, profile(side, k / (2 * half)));
  }
  return fine;
}

function cubeCorner(base, spokes) {
  const normals = spokes.map(s => faceNormal(base, s.face));
  const angles = normals.map((n, i) => {
    const next = normals[(i + 1) % 3];
    return Math.atan2(dot(spokes[i].direction, cross(n, next)), dot(n, next));
  });
  return angles.every(a => Math.abs(a) > Math.PI / 4 && Math.abs(a) < 3 * Math.PI / 4)
    && Math.abs(Math.abs(angles.reduce((sum, a) => sum + a, 0)) - 3 * Math.PI / 2) <= Math.PI / 4;
}

function cubeCornerCage(origin, points, segments, shape) {
  // The affine frame maps the three unit axes to the face poles and (1, 1, 1)
  // to the original vertex. Snap to the superellipsoid before changing frames.
  const center = origin.map((x, i) => x + points.reduce((sum, p) => sum + (p[i] - x), 0) / 2);
  const axes = points.map(p => p.map((v, i) => v - center[i]));
  return {
    profile(side, t, spacing = shape.subdiv) {
      const p = [0, 0, 0];
      [p[(side + 1) % 3], p[side]] = spacing(t);
      return p;
    },
    // make_cube_corner_adj_vmesh raises the convex seed before subdivision.
    center: Array(3).fill((segments > 2 ? 1.4 : 1) / Math.sqrt(3)),
    position(p) {
      // Scale by the largest coordinate before taking powers for box-like profiles.
      const peak = Math.max(...p);
      const length = shape.profile === 0.5 ? Math.hypot(...p) : peak *
        p.reduce((sum, x) => sum + (Math.max(0, x) / peak) ** shape.exponent, 0) ** (1 / shape.exponent);
      const weights = p.map(x => Math.max(0, x) / length);
      return center.map((c, i) => c + axes.reduce((sum, axis, j) => sum + axis[i] * weights[j], 0));
    },
  };
}

function adjCornerCage(origin, points, spokes, segments, shape) {
  // set_profile_params uses the closest point on the bevel edge to the
  // chord between poles as the intersection of the two profile tangents.
  const middles = spokes.map(({ direction }, i) => {
    const start = points[i];
    const chord = unit(points[(i + 1) % 3].map((v, j) => v - start[j]));
    const delta = start.map((v, j) => v - origin[j]);
    const cosine = dot(direction, chord);
    const t = (dot(delta, direction) - cosine * dot(delta, chord)) / (1 - cosine * cosine);
    return origin.map((v, j) => v + t * direction[j]);
  });
  // find_profile_fullness in bmesh_bevel.cc supplies these circular-profile
  // control-cage weights, indexed by segment count, followed by its parity rule.
  const table = [0, .559, .642, .551, .646, .624, .646, .619, .647, .639, .647];
  const fullness = shape.profile === 0.5 && segments <= table.length ? table[segments - 1]
    : (segments % 2 ? 2.3635 * shape.profile + .000152 * segments - .606
      : 2.4506 * shape.profile - .000003 * segments - .6266);
  return {
    profile(i, t, spacing = shape.subdiv) {
      const [u, v] = spacing(t);
      const a = points[i], b = points[(i + 1) % 3];
      return middles[i].map((m, j) => m + (1 - u) * (a[j] - m)
        + (1 - v) * (b[j] - m));
    },
    center: mix(mean(...points), origin, fullness),
    position: p => p,
  };
}

// Match normalized cumulative chord lengths on each sampled boundary.
// The two adjacent profiles give the coordinates for bilinear interpolation.
function profileParameters(profile, side, divisions, segments, target) {
  function lengths(count, spacing) {
    const result = [0];
    let previous = profile(side, 0);
    for (let i = 1; i <= count; i++) {
      const p = profile(side, i / count, spacing);
      result.push(result[i - 1] + Math.hypot(...p.map((v, j) => v - previous[j])));
      previous = p;
    }
    return result.map(length => length / result[count]);
  }
  const source = lengths(divisions);
  let i = 1;
  return lengths(segments, target).map(t => {
    while (i < divisions && source[i] < t) i++;
    return i - 1 + (t - source[i - 1]) / (source[i] - source[i - 1]);
  });
}

function triCorner(mesh, base, origin, fan, corners, segments, shape, source) {
  // Walk from each named face to the preceding face for outward winding.
  const spokes = [fan[0], fan[2], fan[1]];
  const poles = spokes.map(({ face }) => corners.get(face)[0]);
  if (segments === 1) {
    const rows = new Map(spokes.map(({ spoke, face }, i) =>
      [spoke, { from: face, row: [poles[i], poles[(i + 1) % 3]] }]));
    return { corners, rows, patches: [poles] };
  }
  const points = poles.map(id => mesh.verts.get(id));
  const spherical = cubeCorner(base, spokes);
  const cage = spherical ? cubeCornerCage(origin, points, segments, shape)
    : adjCornerCage(origin, points, spokes, segments, shape);
  let grid = cornerGrid(1);
  for (const side of sidesOfCorner) {
    grid.set(side, 0, 0, cage.profile(side, 0));
    grid.set(side, 1, 0, cage.profile(side, 0.5));
  }
  grid.set(0, 1, 1, cage.center);
  // The general ADJ cage always takes at least one cubic subdivision step.
  const refinementTarget = spherical ? segments : Math.max(4, segments);
  while (2 * grid.half < refinementTarget) grid = cubicSubdiv(grid, cage.profile);
  const divisions = 2 * grid.half;
  const parameters = spokes.map((_, side) => (spherical && shape.profile === 0.5) || divisions === segments
    ? Array.from({ length: segments + 1 }, (_, k) => k * divisions / segments)
    : profileParameters(cage.profile, side, divisions, segments, shape.target));

  function sample(side, k, depth) {
    if (k > segments / 2) [side, k, depth] = [(side + 1) % 3, depth, segments - k];
    const x = parameters[side][k];
    const y = divisions - parameters[(side + 2) % 3][segments - depth];
    const i = Math.floor(x), j = Math.floor(y);
    const u = x - i, v = y - j;
    const at = dy => u ? mix(grid.get(side, i, j + dy), grid.get(side, i + 1, j + dy), u)
      : grid.get(side, i, j + dy);
    return cornerVertex(mesh, source, cage.position(v ? mix(at(0), at(1), v) : at(0)));
  }
  const rows = new Map();
  let sides = spokes.map(({ spoke, face }, side) => {
    const row = [poles[side]];
    for (let k = 1; k < segments; k++) row.push(sample(side, k, 0));
    row.push(poles[(side + 1) % 3]);
    rows.set(spoke, { from: face, row });
    return row;
  });

  const patches = [];
  for (let n = segments; n >= 2; n -= 2) {
    const depth = (segments - n) / 2 + 1;
    const ringPoles = n === 2 ? Array(3).fill(cornerVertex(mesh, source, cage.position(grid.get(0, grid.half, grid.half))))
      : spokes.map((_, i) => sample(i, depth, depth));
    const inner = ringPoles.map((id, i) => {
      const row = [id];
      for (let k = 1; k < n - 2; k++) row.push(sample(i, depth + k, depth));
      if (n > 2) row.push(ringPoles[(i + 1) % 3]);
      return row;
    });
    sides.forEach((side, i) => {
      patches.push([side[0], side[1], inner[i][0], sides[(i + 2) % 3][n - 1]]);
      for (let k = 1; k < n - 1; k++) {
        patches.push([side[k], side[k + 1], inner[i][k], inner[i][k - 1]]);
      }
    });
    sides = inner;
  }
  if (segments % 2) patches.push(sides.map(side => side[0]));
  return { corners, rows, patches };
}

function bevelVertex(mesh, base, vertex, selected, offset, segments, shape) {
  const origin = base.verts.get(vertex);
  const fan = faceFan(base, vertex, selected[0]);
  const corners = new Map();
  const rows = new Map();
  if (selected.length >= 3) {
    const selectedSpokes = new Set(selected);
    const starts = fan.flatMap((spoke, i) => selectedSpokes.has(spoke.spoke) ? [i] : []);
    if (starts.length !== selected.length) throw new RangeError('Expected distinct bevel edges');

    // Build each face sector between selected spokes. The sector also records
    // the two rails at an unselected spoke when a bevel run crosses that face.
    for (let i = 0; i < starts.length; i++) {
      const start = starts[i];
      const end = i + 1 < starts.length ? starts[i + 1] : starts[0] + fan.length;
      offsetSector(mesh, origin, fan, start, end, offset, corners, vertex);
    }

    if (fan.length === 3) return triCorner(mesh, base, origin, fan, corners, segments, shape, vertex);

    for (const i of starts) {
      const after = corners.get(fan[i].face)?.[0];
      const before = corners.get(fan[(i + fan.length - 1) % fan.length].face)?.at(-1);
      if (after === undefined || before === undefined) throw new RangeError('Expected a closed face fan');
      const row = profileRow(mesh, origin, after, before, segments, shape.target, vertex);
      rows.set(fan[i].spoke, { from: fan[i].face, row });
    }

    let patches = [];
    if (starts.length === fan.length) {
      // Higher-valence all-edge corners have a single closed boundary. A
      // center fan keeps that boundary manifold while preserving each edge row.
      const boundary = [rows.get(fan[0].spoke).row[0]];
      for (let i = 1; i < fan.length; i++) {
        boundary.push(...rows.get(fan[i].spoke).row.toReversed().slice(1));
      }
      boundary.push(...rows.get(fan[0].spoke).row.toReversed().slice(1, -1));
      const center = mesh.addVert(boundary.reduce((sum, id) =>
        sum.map((x, axis) => x + mesh.verts.get(id)[axis] / boundary.length), [0, 0, 0]));
      copyVertexGroupWeights(mesh, vertex, center);
      patches = boundary.map((id, i) => [center, id, boundary[(i + 1) % boundary.length]]);

      const outward = unit(fan.map(({ face }) => faceNormal(base, face))
        .reduce((sum, normal) => sum.map((x, axis) => x + normal[axis]), [0, 0, 0]));
      const first = patches[0];
      const a = mesh.verts.get(first[0]), b = mesh.verts.get(first[1]), c = mesh.verts.get(first[2]);
      if (cross(b.map((x, axis) => x - a[axis]), c.map((x, axis) => x - a[axis]))
        .reduce((sum, x, axis) => sum + x * outward[axis], 0) < 0) {
        patches = patches.map(face => face.toReversed());
      }
    }
    return { corners, rows, patches };
  }

  const split = selected.length === 2 ? fan.findIndex(s => s.spoke === selected[1]) : fan.length;
  if (selected.length === 2 && (split > 2 || fan.length - split > 2)) {
    throw new RangeError('Expected at most one rail between beveled edges');
  }
  const first = offsetSector(mesh, origin, fan, 0, split, offset, corners, vertex);
  const second = split === fan.length ? first : offsetSector(mesh, origin, fan, split, fan.length, offset, corners, vertex);
  const row = profileRow(mesh, origin, first[0], second.at(-1), segments, shape.target, vertex);
  // Store each row in the direction from the named face to the opposite face.
  rows.set(fan[0].spoke, { from: fan[0].face, row });
  let cap;
  if (split < fan.length) {
    rows.set(fan[split].spoke, { from: fan[split].face, row: row.toReversed() });
  } else if (first.length === 2) {
    corners.set(fan[1].face, row);
  } else {
    cap = [...row, ...first.slice(1, -1).reverse()];
  }
  return { corners, rows, cap };
}

export function bevelEdges(baseMesh, { edges = baseMesh.selection.edges, offset = 0, segments = 1,
  profile = 0.5, offsetType = 'OFFSET', affect = 'EDGES', clampOverlap = true } = {}) {
  if (!Number.isFinite(profile) || profile < 0.5 || profile >= 1 || offsetType !== 'OFFSET' || affect !== 'EDGES') {
    throw new RangeError('Expected an offset edge bevel with profile in [0.5, 1)');
  }
  if (!Number.isFinite(offset) || offset < 0 || !Number.isInteger(segments) || segments < 1) {
    throw new RangeError('Invalid bevel width or segment count');
  }
  const mesh = Object.assign(new Mesh(), structuredClone(baseMesh));
  const selected = new Set(edges);
  if (!offset || !selected.size) return mesh;
  const incident = new Map();
  for (const edge of selected) {
    if (baseMesh.facesOfEdge(edge)?.size !== 2) throw new RangeError('Expected a two-sided edge');
    for (const v of baseMesh.edges.get(edge)) {
      if (!incident.has(v)) incident.set(v, []);
      incident.get(v).push(edge);
    }
  }
  const effectiveOffset = clampOverlap ? Math.min(offset, ...Array.from(selected, edge => {
    const [a, b] = baseMesh.edges.get(edge);
    return Math.hypot(...baseMesh.verts.get(a).map((x, axis) => x - baseMesh.verts.get(b)[axis])) / 2;
  })) : offset;
  const target = profileSpacing(profile, segments);
  const divisions = Math.max(4, 2 ** Math.ceil(Math.log2(segments)));
  // Subdivision reads every coarser boundary by striding the same dyadic row.
  const shape = { profile, exponent: -2 / Math.log2(profile), target,
    subdiv: divisions === segments ? target : profileSpacing(profile, divisions) };
  const vertices = new Map();
  const changedFaces = new Set();
  for (const [v, spokes] of incident) {
    const bevel = bevelVertex(mesh, baseMesh, v, spokes, effectiveOffset, segments, shape);
    vertices.set(v, bevel);
    for (const face of bevel.corners.keys()) changedFaces.add(face);
  }
  for (const face of changedFaces) mesh.removeFace(face);
  for (const v of vertices.keys()) {
    for (const edge of mesh.vertexEdges.get(v)) mesh.removeEdge(edge);
    mesh.removeVert(v);
  }
  for (const face of changedFaces) {
    const outputFace = mesh.addFace(baseMesh.faces.get(face).flatMap(v => vertices.get(v)?.corners.get(face) ?? [v]),
      baseMesh.materialIndices.get(face) ?? 0);
    if (baseMesh.smoothFaces.has(face)) mesh.smoothFaces.add(outputFace);
  }
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  function addSelectedFace(cycle, sourceFace) {
    const outputFace = mesh.addFace(cycle);
    if (baseMesh.smoothFaces.has(sourceFace)) mesh.smoothFaces.add(outputFace);
    mesh.selection.faces.add(outputFace);
    cycle.forEach((v, i) => {
      mesh.selection.verts.add(v);
      mesh.selection.edges.add(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]));
    });
  }
  for (const bevel of vertices.values()) {
    const sourceFace = bevel.corners.keys().next().value;
    if (bevel.cap) addSelectedFace(bevel.cap, sourceFace);
    for (const patch of bevel.patches ?? []) addSelectedFace(patch, sourceFace);
  }
  for (const edge of selected) {
    const [face] = baseMesh.facesOfEdge(edge);
    const cycle = baseMesh.faces.get(face);
    const i = cycle.findIndex((v, j) => baseMesh.edgeBetween(v, cycle[(j + 1) % cycle.length]) === edge);
    const [a, b] = [cycle[i], cycle[(i + 1) % cycle.length]].map(v => {
      const { from, row } = vertices.get(v).rows.get(edge);
      return from === face ? row : row.toReversed();
    });
    for (let k = 0; k < segments; k++) addSelectedFace([b[k], a[k], a[k + 1], b[k + 1]], face);
  }
  return mesh;
}
