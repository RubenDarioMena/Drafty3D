import { Mesh } from '../mesh.js';
import { cross, faceNormalInto, unit } from '../ops/geometry.js';

export const bevelDefaults = Object.freeze({ amount: 0.1, segments: 1, angle: 30, clamp_overlap: true });
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const difference = (a, b) => a.map((x, i) => x - b[i]);

const mix = (a, b, t) => a.map((x, d) => x + t * (b[d] - x));
const mean = points => points[0].map((_, d) => points.reduce((s, p) => s + p[d], 0) / points.length);

// Blender's find_profile_fullness for the circular edge profile.
function circleFullness(segments) {
  const fullness = [0, 0.559, 0.642, 0.551, 0.646, 0.624, 0.646, 0.619, 0.647, 0.639, 0.647];
  return fullness[segments - 1] ?? (segments % 2
    ? 2.3635 * 0.5 + 0.000152 * segments - 0.606
    : 2.4506 * 0.5 - 0.000003 * segments - 0.6266);
}

function centerWeight(n) {
  // Sabin's extraordinary-vertex coefficient in Blender's cubic_subdiv.
  if (n === 3) return 0.06524758;
  const c = Math.cos(Math.PI / n), q = c * c;
  const root = Math.cbrt(9 * c + Math.sqrt(3 * (64 * q ** 3 - 144 * q ** 2 + 135 * q - 27)));
  const k = root / Math.cbrt(9) - (4 * q - 3) / (Math.cbrt(3) * root);
  return (c * k + 2 * q - 1) / (k * k * (1 + c * k));
}

function edgeProfile(a, b, origin, axis, segments) {
  // The profile control is the closest point on the bevel edge to the rail chord.
  const chord = unit(difference(b, a)), offset = difference(a, origin);
  const normal = cross(chord, axis), denominator = dot(normal, normal);
  const along = denominator ? dot(cross(chord, offset), normal) / denominator : 0;
  const control = origin.map((x, d) => x + along * axis[d]);
  const sample = t => control.map((x, d) => x + (1 - Math.sin(t * Math.PI / 2)) * (a[d] - x)
    + (1 - Math.cos(t * Math.PI / 2)) * (b[d] - x));
  const size = Math.max(4, 2 ** Math.ceil(Math.log2(segments)));
  const points = Array.from({ length: size + 1 }, (_, i) => sample(i / size));
  // interp_vmesh maps normalized chord lengths on the requested profile to
  // fractional indices on the power-of-two profile before bilinear sampling.
  function fractions(count) {
    const lengths = [0];
    let prev = a;
    for (let i = 1; i <= count; i++) {
      const p = sample(i / count);
      lengths.push(lengths.at(-1) + Math.hypot(...difference(p, prev)));
      prev = p;
    }
    return lengths.map((x, i) => lengths.at(-1) ? x / lengths.at(-1) : i / count);
  }
  const source = fractions(size);
  let j = 1;
  const indices = fractions(segments).map((t, i) => {
    if (2 * i === segments) return size / 2;
    while (j < size && source[j] < t) j++;
    return j - 1 + (t - source[j - 1]) / (source[j] - source[j - 1] || 1);
  });
  return { points, indices, sample, size };
}

function subdivideCorner(profiles, segments, center) {
  const n = profiles.length, size = profiles[0].size;
  const makeGrids = h => profiles.map(() => Array.from({ length: h + 1 }, () => Array(h + 1)));
  let h = 1, grids = makeGrids(h);
  function fillBoundary(compensate) {
    const step = 1 / (2 * h);
    function position(profile, index) {
      const t = index * step, p = profile.sample(t);
      if (!compensate || index === 0 || index === 2 * h) return p;
      // Undo the cubic boundary mask before averaging the interior face points.
      return mix(p, mean([profile.sample(t - step), profile.sample(t + step)]), -1 / 3);
    }
    grids.forEach((grid, k) => {
      const previous = profiles[(k + n - 1) % n];
      for (let i = 0; i <= h; i++) {
        grid[i][0] = position(profiles[k], i);
        grid[0][i] = position(previous, 2 * h - i);
      }
    });
  }
  grids.forEach(grid => { grid[1][1] = center; });
  const weight = centerWeight(n);
  // Each boundary pole owns a square sector. Refine all face points first,
  // then edge points, then vertices so adjacent sectors use the same stencil.
  while (2 * h < size) {
    fillBoundary(true);
    const limit = 2 * h, next = makeGrids(limit);
    function at(k, i, j) {
      if (i > limit) return next[(k + 1) % n][j][2 * limit - i];
      if (j > limit) return next[(k + n - 1) % n][2 * limit - j][i];
      return next[k][i][j];
    }
    for (let k = 0; k < n; k++) {
      const g = grids[k];
      for (let i = 1; i <= h; i++) for (let j = 1; j <= h; j++) {
        next[k][2 * i - 1][2 * j - 1] = mean([g[i][j], g[i - 1][j], g[i][j - 1], g[i - 1][j - 1]]);
      }
    }
    for (let k = 0; k < n; k++) {
      const g = grids[k];
      for (let i = 1; i <= h; i++) for (let j = 1; j <= h; j++) {
        const u = 2 * i, v = 2 * j;
        next[k][u][v - 1] = mean([g[i][j], g[i][j - 1], at(k, u - 1, v - 1), at(k, u + 1, v - 1)]);
        next[k][u - 1][v] = mean([g[i][j], g[i - 1][j], at(k, u - 1, v - 1), at(k, u - 1, v + 1)]);
      }
    }
    const edgeCenter = mean(next.map(g => g[limit][limit - 1]));
    const faceCenter = mean(next.map(g => g[limit - 1][limit - 1]));
    const middle = edgeCenter.map((x, d) => x + weight * (grids[0][h][h][d] - faceCenter[d]));
    for (let k = 0; k < n; k++) {
      for (let i = 1; i <= h; i++) for (let j = 1; j <= h; j++) {
        const u = 2 * i, v = 2 * j;
        if (i === h && j === h) next[k][u][v] = middle;
        else {
          const edges = mean([at(k, u - 1, v), at(k, u + 1, v), at(k, u, v - 1), at(k, u, v + 1)]);
          const faces = mean([at(k, u - 1, v - 1), at(k, u + 1, v - 1), at(k, u - 1, v + 1), at(k, u + 1, v + 1)]);
          next[k][u][v] = edges.map((x, d) => x + (grids[k][i][j][d] - faces[d]) / 4);
        }
      }
    }
    grids = next;
    h = limit;
  }
  fillBoundary(false);
  return (k, i, j) => {
    // Even grids share their last row with the next sector's last column.
    // Sample that seam in a single frame, including when chord lengths differ.
    if (2 * i === segments && i !== j) {
      k = (k + 1) % n;
      [i, j] = [j, i];
    }
    const u = profiles[k].indices[i], v = size - profiles[(k + n - 1) % n].indices[segments - j];
    const g = grids[k], a = Math.floor(u), b = Math.floor(v), c = Math.ceil(u), d = Math.ceil(v);
    return mix(mix(g[a][b], g[c][b], u - a), mix(g[a][d], g[c][d], u - a), v - b);
  };
}

// The trihedral specialization refines an octant, then projects its samples
// to the unit sphere before transforming them into the frame of the rails.
function cornerProfile(segments) {
  const size = 2 ** Math.ceil(Math.log2(segments));
  const indices = Array.from({ length: segments + 1 }, (_, i) => size * i / segments);
  const profiles = [0, 1, 2].map(k => ({
    size, indices,
    sample(t) {
      const p = [0, 0, 0];
      p[k] = Math.cos(t * Math.PI / 2);
      p[(k + 1) % 3] = Math.sin(t * Math.PI / 2);
      return p;
    },
  }));
  const sample = subdivideCorner(profiles, segments, Array(3).fill(0.80829036));
  return (i, j) => unit(sample(0, i, j));
}

function addCornerFaces(result, cycle, segments, sample, addPoint) {
  const half = Math.floor(segments / 2), count = cycle.length / segments;
  const grids = Array.from({ length: count }, (_, k) => {
    const grid = [];
    for (let i = 0; i <= half; i++) {
      grid[i] = [];
      for (let j = 0; j <= half; j++) {
        if (!j) grid[i][j] = cycle[k * segments + i];
        else if (!i) grid[i][j] = cycle[(k * segments - j + cycle.length) % cycle.length];
        else grid[i][j] = addPoint(sample(k, i, j));
        if (i && j) result.addFace([grid[i - 1][j - 1], grid[i][j - 1], grid[i][j], grid[i - 1][j]]);
      }
    }
    return grid;
  });
  if (segments % 2) {
    // Bridge the last rows and close their inner tips with one n-gon.
    grids.forEach((grid, k) => {
      const next = grids[(k + 1) % count];
      for (let j = 0; j < half; j++) {
        result.addFace([grid[half][j], next[j][half], next[j + 1][half], grid[half][j + 1]]);
      }
    });
    result.addFace(grids.map(grid => grid[half][half]));
  }
}

// Loop Slide constrains the meeting point of two bevels to the intervening
// edge. Match the two ends of each offset rail, with Blender's 0.2 weight
// on deviations from the requested width (adjust_the_cycle_or_chain).
function reconcileRails(mesh, selected, offsets) {
  const slides = new Map(), byFace = new Map();
  for (const [f, cycle] of mesh.faces) {
    cycle.forEach((v, i) => {
      const a = mesh.edgeBetween(v, cycle.at(i - 1));
      const b = mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]);
      if (selected.has(a) === selected.has(b)) return;
      const edge = selected.has(a) ? a : b, rail = edge === a ? b : a;
      const key = [v, rail].join();
      const direction = offsets.get(f)[i];
      if (!Math.hypot(...direction)) return;
      if (!slides.has(key)) slides.set(key, { distance: 1, terms: [] });
      const slide = slides.get(key);
      const term = { sine: 1 / Math.hypot(...direction), slide, direction };
      slide.terms.push(term);
      byFace.set([f, edge, v].join(), term);
    });
  }
  for (const e of selected) {
    const [a, b] = mesh.edges.get(e);
    for (const f of mesh.facesOfEdge(e)) {
      const first = byFace.get([f, e, a].join()), last = byFace.get([f, e, b].join());
      if (first && last) {
        first.other = last;
        last.other = first;
      }
    }
  }
  const widthWeight = 0.2 ** 2;
  for (let iteration = 0; iteration < 300; iteration++) {
    let change = 0;
    for (const slide of slides.values()) {
      let weight = 0, target = 0;
      for (const { sine, other } of slide.terms) {
        weight += sine * sine * (1 + widthWeight);
        target += sine * (widthWeight + (other ? other.sine * other.slide.distance : 1));
      }
      const distance = target / weight;
      change = Math.max(change, Math.abs(distance - slide.distance));
      slide.distance = distance;
    }
    if (change < 1e-12) break;
  }
  for (const { distance, terms } of slides.values()) {
    for (const { sine, direction } of terms) {
      for (let i = 0; i < 3; i++) direction[i] *= sine * distance;
    }
  }
}

export function evaluateBevel(mesh, { amount, segments, angle, clamp_overlap }) {
  if (!(amount >= 0 && Number.isFinite(amount)) || !Number.isInteger(segments) || segments < 1) {
    throw new RangeError('Invalid bevel width or segments');
  }
  if (!amount) return mesh;
  const normals = new Float64Array(mesh.faces.size * 3);
  const offsetsByFace = mesh.nextId.faces === mesh.faces.size ? null : new Map();
  const normalOffset = id => offsetsByFace ? offsetsByFace.get(id) : id * 3;
  let offset = 0;
  for (const id of mesh.faces.keys()) {
    offsetsByFace?.set(id, offset);
    faceNormalInto(mesh, id, normals, normalOffset(id));
    offset += 3;
  }
  const normalOf = id => { const at = normalOffset(id); return normals.subarray(at, at + 3); };
  const threshold = Math.cos(angle * Math.PI / 180);
  const selected = new Set();
  for (const [e, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const [a, b] = faces;
    const i = normalOffset(a), j = normalOffset(b);
    const cosine = (normals[i] * normals[j] + normals[i + 1] * normals[j + 1]) + normals[i + 2] * normals[j + 2];
    if (cosine < threshold) selected.add(e);
  }
  if (!selected.size) return mesh;
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const offsets = new Map();
  let width = amount;
  for (const [f, cycle] of mesh.faces) {
    const directions = cycle.map((v, i) => {
      const prev = cycle.at(i - 1), next = cycle[(i + 1) % cycle.length], p = mesh.verts.get(v);
      const a = unit(difference(mesh.verts.get(prev), p)), b = unit(difference(mesh.verts.get(next), p));
      const incoming = selected.has(mesh.edgeBetween(prev, v)), outgoing = selected.has(mesh.edgeBetween(v, next));
      if (!incoming && !outgoing) return [0, 0, 0];
      const sine = Math.hypot(...cross(a, b));
      if (!sine) {
        // Parallel rails have no intersection. A straight beveled run offsets
        // along the face, while an endpoint constrained to that rail stays put.
        const offset = normalOffset(f);
        return incoming && outgoing ? cross(normals.subarray(offset, offset + 3), b) : [0, 0, 0];
      }
      return a.map((x, j) => ((outgoing ? x : 0) + (incoming ? b[j] : 0)) / sine);
    });
    offsets.set(f, directions);
    if (clamp_overlap) cycle.forEach((v, i) => {
      const j = (i + 1) % cycle.length;
      const delta = difference(mesh.verts.get(cycle[j]), mesh.verts.get(v));
      const closing = dot(difference(directions[i], directions[j]), unit(delta));
      if (closing > 0) width = Math.min(width, Math.hypot(...delta) / closing);
    });
  }

  reconcileRails(mesh, selected, offsets);
  // Share rails across adjacent face corners, but keep coincident source vertices independent.
  const points = new Map(), corners = new Map(), capEdges = new Map();
  function point(v, position) {
    const key = v + '/' + position.map(x => Math.round(x * 1e10)).join(',');
    if (!points.has(key)) points.set(key, result.addVert(position));
    return points.get(key);
  }
  for (const [f, cycle] of mesh.faces) {
    const ids = cycle.map((v, i) => point(v, mesh.verts.get(v).map((x, j) => x + width * offsets.get(f)[i][j])));
    result.addFace(ids);
    corners.set(f, new Map(cycle.map((v, i) => [v, ids[i]])));
  }
  for (const [id, [a, b]] of mesh.edges) {
    if (!mesh.facesOfEdge(id).size) result.addEdge(point(a, mesh.verts.get(a)), point(b, mesh.verts.get(b)));
  }
  for (const [v, edges] of mesh.vertexEdges) {
    if (!edges.size) point(v, mesh.verts.get(v));
  }
  const triCorners = new Map(), profiles = new Map();
  let profile;
  for (const [v, edges] of mesh.vertexEdges) {
    if (edges.size !== 3 || ![...edges].every(e => selected.has(e))) continue;
    const faceIds = new Set([...edges].flatMap(e => [...mesh.facesOfEdge(e)]));
    // Blender's tri_corner_test admits three roughly right-angle dihedrals
    // whose signed sum is within 45 degrees of the octant's total.
    const angles = [...edges].map(e => {
      const [f, g] = mesh.facesOfEdge(e);
      const cosine = dot(normalOf(f), normalOf(g));
      const face = mesh.faces.get(f), [a, b] = mesh.edges.get(e);
      const forward = face[(face.indexOf(a) + 1) % face.length] === b;
      const direction = difference(mesh.verts.get(b), mesh.verts.get(a));
      const turn = dot(direction, cross(normalOf(f), normalOf(g)));
      return (forward ? 1 : -1) * Math.sign(turn) * Math.acos(Math.max(-1, Math.min(1, cosine)));
    });
    if (angles.some(a => Math.abs(a) <= Math.PI / 4 || Math.abs(a) >= 3 * Math.PI / 4)
      || Math.abs(Math.abs(angles.reduce((a, b) => a + b, 0)) - 3 * Math.PI / 2) > Math.PI / 4) continue;
    const rails = [...faceIds].map(f => result.verts.get(corners.get(f).get(v)));
    const origin = mesh.verts.get(v);
    const center = origin.map((x, i) => (rails.reduce((sum, p) => sum + p[i], 0) - x) / 2);
    triCorners.set(v, center);
  }
  for (const e of selected) {
    const [f, g] = mesh.facesOfEdge(e);
    const cycle = mesh.faces.get(f);
    const i = cycle.findIndex((v, j) => mesh.edgeBetween(v, cycle[(j + 1) % cycle.length]) === e);
    const ends = [cycle[i], cycle[(i + 1) % cycle.length]];
    const rows = ends.map((v, end) => {
      const first = corners.get(f).get(v), last = corners.get(g).get(v);
      const a = result.verts.get(first), b = result.verts.get(last), origin = mesh.verts.get(v);
      const axis = unit(difference(mesh.verts.get(ends[1 - end]), origin));
      const incidentBevelEdges = [...mesh.vertexEdges.get(v)].filter(edge => selected.has(edge));
      const overlapsAtVertex = incidentBevelEdges.length > 2 && incidentBevelEdges.some(edge => {
        const [one, two] = mesh.edges.get(edge);
        // Each endpoint contributes this width, so shorter rails overlap.
        return Math.hypot(...difference(mesh.verts.get(one), mesh.verts.get(two))) <= 2 * width;
      });
      const edgeLength = Math.hypot(...difference(mesh.verts.get(ends[0]), mesh.verts.get(ends[1])));
      let along;
      if (overlapsAtVertex && edgeLength <= 2 * width) {
        const railMidpoint = a.map((value, i) => (value + b[i]) / 2);
        // Project the overlap midpoint onto this bevel edge for loop slide.
        along = dot(difference(railMidpoint, origin), axis);
      } else if (incidentBevelEdges.length === 2 || overlapsAtVertex) along = 0;
      else along = dot(difference(a, origin), axis);
      const control = origin.map((x, j) => x + along * axis[j]);
      const center = triCorners.get(v);
      const adjacent = !center && segments > 1 && incidentBevelEdges.length >= 3
        && incidentBevelEdges.length === mesh.vertexEdges.get(v).size;
      const side = adjacent ? edgeProfile(a, b, origin, axis, segments) : null;
      if (side) {
        profiles.set([first, last].join(), side);
        profiles.set([last, first].join(), {
          size: side.size, indices: side.indices.toReversed().map(x => side.size - x),
          sample: t => side.sample(1 - t),
        });
      }
      const row = [first];
      for (let k = 1; k < segments; k++) {
        if (center) {
          profile ??= cornerProfile(segments);
          const [near, far] = profile(Math.min(k, segments - k), 0);
          const [c, s] = 2 * k <= segments ? [near, far] : [far, near];
          row.push(point(v, center.map((x, j) => x + c * (a[j] - x) + s * (b[j] - x))));
        } else if (side) {
          const u = side.indices[k];
          row.push(point(v, mix(side.points[Math.floor(u)], side.points[Math.ceil(u)], u - Math.floor(u))));
        } else {
          const t = Math.PI * k / (2 * segments);
          row.push(point(v, control.map((x, j) => x + (1 - Math.sin(t)) * (a[j] - x)
            + (1 - Math.cos(t)) * (b[j] - x))));
        }
      }
      row.push(last);
      if (!capEdges.has(v)) capEdges.set(v, []);
      capEdges.get(v).push(end ? row : row.toReversed());
      return row;
    });
    for (let k = 0; k < segments; k++) {
      // Coincident rails at an endpoint reduce the strip to a triangle or line.
      const cycle = [...new Set([rows[1][k], rows[0][k], rows[0][k + 1], rows[1][k + 1]])];
      if (cycle.length >= 3) result.addFace(cycle);
    }
  }
  for (const [v, rows] of capEdges) {
    if (rows.length < 3) continue;
    const unused = rows.slice();
    const cycle = unused.shift().slice();
    let closed = true;
    while (cycle.at(-1) !== cycle[0]) {
      const end = cycle.at(-1);
      const index = unused.findIndex(row => row[0] === end || row.at(-1) === end);
      if (index < 0 || cycle.length > rows.length * segments) { closed = false; break; }
      const [next] = unused.splice(index, 1);
      cycle.push(...(next[0] === end ? next : next.toReversed()).slice(1));
    }
    // Non-manifold fans may leave unpaired rails at this vertex.  Their edge
    // strips remain useful, but a cap face would be open or self-intersecting.
    const boundary = cycle.slice(0, -1);
    if (!closed || boundary.length < 3 || new Set(boundary).size !== boundary.length) continue;
    const poles = boundary.filter((_, i) => i % segments === 0);
    const sides = poles.map((id, k) => profiles.get([id, poles[(k + 1) % poles.length]].join()));
    const origin = mesh.verts.get(v);
    let sample;
    if (segments > 1 && poles.length >= 3 && sides.every(Boolean)) {
      const centroid = mean(poles.map(id => result.verts.get(id)));
      sample = subdivideCorner(sides, segments, mix(centroid, origin, circleFullness(segments)));
    } else if (segments > 1 && poles.length === 3) {
      const rails = poles.map(id => result.verts.get(id));
      const center = triCorners.get(v) ?? origin.map((x, i) => (rails.reduce((sum, p) => sum + p[i], 0) - x) / 2);
      const axes = rails.map(p => difference(p, center));
      profile ??= cornerProfile(segments);
      sample = (k, i, j) => {
        const [c, a, b] = profile(i, j);
        return center.map((x, d) => x + c * axes[k][d] + a * axes[(k + 1) % 3][d] + b * axes[(k + 2) % 3][d]);
      };
    }
    if (sample) addCornerFaces(result, boundary, segments, sample, p => point(v, p));
    else result.addFace(boundary);
  }
  return result;
}
