import { Mesh } from '../mesh.js';
import { cross, faceNormalInto, unit } from '../ops/geometry.js';

export const bevelDefaults = Object.freeze({ amount: 0.1, segments: 1, angle: 30, clamp_overlap: true });
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const difference = (a, b) => a.map((x, i) => x - b[i]);

// Blender's tri_corner_adj_vmesh starts with three quads on an octant,
// cubically refines to a power of two, then resamples and projects to the
// sphere. Rotating one sector gives the other two.
function cornerProfile(segments) {
  const profile = t => [Math.cos(t), Math.sin(t), 0];
  const average = points => [0, 1, 2].map(d => points.reduce((s, p) => s + p[d], 0) / points.length);
  const grid = size => Array.from({ length: size + 1 }, () => Array(size + 1));
  let half = 1;
  let points = grid(half);
  // The circular profile uses Blender's cubic control height before projection.
  points[1][1] = Array(3).fill(0.80829036);
  function boundary(i, j) {
    const p = profile(Math.PI * (i + j) / (4 * half));
    return i ? p : [p[0], 0, p[1]];
  }
  while (2 * half < segments) {
    for (let i = 0; i <= half; i++) {
      const p = boundary(i, 0);
      // Compensate the cubic mask's smoothing of the circular boundary.
      const correction = i ? (1 - Math.cos(Math.PI / (4 * half))) / 3 : 0;
      points[i][0] = p.map(x => x * (1 + correction));
      points[0][i] = [points[i][0][0], 0, points[i][0][1]];
    }
    const next = grid(2 * half);
    function across(i, j) {
      if (i > 2 * half) {
        const [x, y, z] = next[4 * half - i][j];
        return [y, x, z];
      }
      if (j > 2 * half) {
        const [x, y, z] = next[i][4 * half - j];
        return [z, y, x];
      }
      return next[i][j];
    }
    for (let i = 1; i <= half; i++) {
      for (let j = 1; j <= half; j++) {
        next[2 * i - 1][2 * j - 1] = average([points[i][j], points[i - 1][j], points[i][j - 1], points[i - 1][j - 1]]);
      }
    }
    for (let i = 1; i <= half; i++) {
      for (let j = 1; j <= half; j++) {
        const u = 2 * i, v = 2 * j;
        next[u][v - 1] = average([points[i][j], points[i][j - 1], across(u - 1, v - 1), across(u + 1, v - 1)]);
        next[u - 1][v] = average([points[i][j], points[i - 1][j], across(u - 1, v - 1), across(u - 1, v + 1)]);
      }
    }
    for (let i = 1; i <= half; i++) {
      for (let j = 1; j <= half; j++) {
        const u = 2 * i, v = 2 * j;
        if (i === half && j === half) {
          const mean = p => (p[0] + p[1] + p[2]) / 3;
          // Extraordinary cubic mask for a three-valent center.
          const height = mean(across(u, v - 1)) + 0.06524758 * (points[i][j][0] - mean(across(u - 1, v - 1)));
          next[u][v] = Array(3).fill(height);
        } else {
          const edges = average([across(u - 1, v), across(u + 1, v), across(u, v - 1), across(u, v + 1)]);
          const faces = average([across(u - 1, v - 1), across(u - 1, v + 1), across(u + 1, v - 1), across(u + 1, v + 1)]);
          next[u][v] = edges.map((x, d) => x + (points[i][j][d] - faces[d]) / 4);
        }
      }
    }
    points = next;
    half *= 2;
  }
  for (let k = 0; k <= half; k++) {
    points[k][0] = boundary(k, 0);
    points[0][k] = boundary(0, k);
  }
  return (i, j) => {
    const u = i * 2 * half / segments, v = j * 2 * half / segments;
    const a = Math.floor(u), b = Math.floor(v), c = Math.ceil(u), d = Math.ceil(v);
    const mix = (x, y, t) => x.map((value, k) => value + (y[k] - value) * t);
    return unit(mix(mix(points[a][b], points[c][b], u - a), mix(points[a][d], points[c][d], u - a), v - b));
  };
}

function addCornerFaces(result, cycle, segments, center, profile, addPoint) {
  // Three square sectors share a spherical octant in the affine frame
  // defined by the offset rails. Odd segment counts leave a center triangle.
  const half = Math.floor(segments / 2);
  const axes = [0, 1, 2].map(k => difference(result.verts.get(cycle[k * segments]), center));
  const grids = axes.map((axis, k) => {
    const grid = [];
    for (let i = 0; i <= half; i++) {
      grid[i] = [];
      for (let j = 0; j <= half; j++) {
        if (!j) grid[i][j] = cycle[k * segments + i];
        else if (!i) grid[i][j] = cycle[(k * segments - j + 3 * segments) % (3 * segments)];
        else {
          const [c, a, b] = profile(i, j);
          grid[i][j] = addPoint(center.map((x, d) => x + c * axis[d]
            + a * axes[(k + 1) % 3][d] + b * axes[(k + 2) % 3][d]));
        }
        if (i && j) result.addFace([grid[i - 1][j - 1], grid[i][j - 1], grid[i][j], grid[i - 1][j]]);
      }
    }
    return grid;
  });
  if (segments % 2) {
    grids.forEach((grid, k) => {
      const next = grids[(k + 1) % 3];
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
  const triCorners = new Map();
  for (const [v, edges] of mesh.vertexEdges) {
    if (edges.size !== 3 || ![...edges].every(e => selected.has(e))) continue;
    const faceIds = new Set([...edges].flatMap(e => [...mesh.facesOfEdge(e)]));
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
      const row = [first];
      for (let k = 1; k < segments; k++) {
        const t = Math.PI * k / (2 * segments);

        if (center) {
          row.push(point(v, center.map((x, j) => x + Math.cos(t) * (a[j] - x)
            + Math.sin(t) * (b[j] - x))));
        } else {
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
  const hasTriCaps = [...capEdges.values()].some(rows => rows.length === 3);
  const profile = hasTriCaps && segments > 1 ? cornerProfile(segments) : null;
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
    if (segments === 1 || rows.length !== 3) {
      result.addFace(boundary);
      continue;
    }
    const origin = mesh.verts.get(v);
    const poles = [0, 1, 2].map(index => result.verts.get(cycle[index * segments]));
    const center = triCorners.get(v) ?? origin.map((x, i) =>
      (poles.reduce((sum, p) => sum + p[i], 0) - x) / 2);
    addCornerFaces(result, cycle, segments, center, profile, p => point(v, p));
  }
  return result;
}
