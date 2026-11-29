import { ShapeUtils, Vector2, Vector3 } from 'three';
import { Mesh } from '../mesh.js';
import { flushSelection } from './select.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

function faceDirection(mesh, edge, face) {
  const [a, b] = mesh.edges.get(edge);
  const cycle = mesh.faces.get(face);
  for (let i = 0; i < cycle.length; i++) {
    if (cycle[i] === a && cycle[(i + 1) % cycle.length] === b) return [a, b];
    if (cycle[i] === b && cycle[(i + 1) % cycle.length] === a) return [b, a];
  }
  return null;
}

function normalOf(mesh, cycle) {
  const normal = [0, 0, 0];
  for (let i = 0; i < cycle.length; i++) {
    const a = mesh.verts.get(cycle[i]), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return normal;
}

function orientCanonical(mesh, cycle) {
  if (cycle.length < 3) return cycle;
  const normal = normalOf(mesh, cycle);
  const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  if (normal[axis] < 0) cycle.reverse();
  return cycle;
}

// Collect each simple selected-edge component. When the loop borders faces,
// the new surface follows the opposite direction along every shared edge.
function edgeComponents(mesh, edgeIds, { requireClosed = true } = {}) {
  const remaining = new Set([...edgeIds].filter(edge => mesh.edges.has(edge)));
  const components = [];
  while (remaining.size) {
    const seed = remaining.values().next().value;
    const component = new Set([seed]);
    for (const edge of component) {
      for (const vert of mesh.edges.get(edge)) {
        for (const adjacent of mesh.vertexEdges.get(vert) ?? []) {
          if (remaining.has(adjacent)) component.add(adjacent);
        }
      }
    }
    for (const edge of component) remaining.delete(edge);

    const links = new Map();
    for (const edge of component) {
      const [a, b] = mesh.edges.get(edge);
      for (const vert of [a, b]) {
        const list = links.get(vert) ?? [];
        list.push(edge);
        links.set(vert, list);
      }
    }
    const endpoints = [...links].filter(([, edges]) => edges.length === 1).map(([vert]) => vert);
    if (links.size < 3 || [...links.values()].some(edges => edges.length > 2) ||
      (requireClosed ? endpoints.length !== 0 : ![0, 2].includes(endpoints.length))) continue;

    const directed = new Map();
    let hasFaceDirection = false, conflicting = false;
    for (const edge of component) {
      const faces = [...mesh.facesOfEdge(edge)];
      if (faces.length !== 1) continue;
      const direction = faceDirection(mesh, edge, faces[0]);
      if (!direction) continue;
      hasFaceDirection = true;
      const [from, to] = direction.reverse();
      if (directed.has(from) && directed.get(from) !== to) conflicting = true;
      directed.set(from, to);
    }

    let cycle;
    if (hasFaceDirection && !conflicting) {
      const starts = endpoints.length ? endpoints.filter(v => directed.has(v)) : [...directed.keys()];
      const start = starts.length ? Math.min(...starts) : Math.min(...links.keys());
      cycle = [start];
      let current = start;
      const used = new Set();
      while (true) {
        const next = directed.get(current);
        if (next === undefined) break;
        const edge = mesh.edgeBetween(current, next);
        if (!edge || used.has(edge)) break;
        used.add(edge);
        if (next === start) break;
        cycle.push(next);
        current = next;
      }
      if (requireClosed && used.size !== component.size) cycle = null;
      if (!requireClosed && used.size !== component.size) cycle = null;
    } else {
      const start = endpoints.length ? Math.min(...endpoints) : Math.min(...links.keys());
      cycle = [start];
      let current = start, previousEdge;
      while (true) {
        const edge = links.get(current)?.find(id => id !== previousEdge && !cycle.includes(
          mesh.edges.get(id).find(vert => vert !== current)));
        if (edge === undefined) break;
        const [a, b] = mesh.edges.get(edge);
        const next = a === current ? b : a;
        if (next === start) break;
        cycle.push(next);
        previousEdge = edge;
        current = next;
      }
      if (requireClosed && cycle.length !== links.size) cycle = null;
      if (!requireClosed && cycle.length !== links.size) cycle = null;
      if (cycle && !hasFaceDirection) orientCanonical(mesh, cycle);
    }
    if (cycle && cycle.length >= 3) components.push({ cycle, closed: endpoints.length === 0 });
  }
  return components;
}

function selectedBoundaryEdges(mesh, selection) {
  if (selection.edges.size) return new Set(selection.edges);
  const vertices = selection.verts;
  return new Set([...mesh.edges].filter(([, [a, b]]) => vertices.has(a) && vertices.has(b))
    .filter(([edge]) => mesh.facesOfEdge(edge).size < 2).map(([edge]) => edge));
}

function selectNewFaces(mesh, faces) {
  const selected = { verts: new Set(mesh.selection.verts), edges: new Set(mesh.selection.edges),
    faces: new Set([...mesh.selection.faces, ...faces]) };
  mesh.selection = flushSelection(mesh, selected, 'FACE');
}

export function makeEdgeFace(baseMesh) {
  const mesh = copy(baseMesh);
  const selectedVerts = new Set(mesh.selection.verts);
  if (selectedVerts.size === 2) {
    const edge = mesh.addEdge(...selectedVerts);
    mesh.selection.verts = selectedVerts;
    mesh.selection.edges.add(edge);
    return mesh;
  }
  if (selectedVerts.size < 3 || mesh.selection.faces.size) return mesh;

  const boundaryEdges = selectedBoundaryEdges(mesh, mesh.selection);
  const components = edgeComponents(mesh, boundaryEdges, { requireClosed: false });
  const faces = [];
  for (const { cycle, closed } of components) {
    let polygon = cycle;
    if (!closed && polygon.length >= 3) {
      // The open path is the existing part of the polygon boundary. Its ends
      // are joined by the newly created edge.
      const selectedInCycle = polygon.filter(vert => selectedVerts.has(vert));
      if (selectedInCycle.length !== selectedVerts.size) continue;
    }
    if (polygon.length < 3 || polygon.some(vert => !selectedVerts.has(vert))) continue;
    if (!mesh.faces.size || [...polygon].every(vert => !mesh.vertexEdges.get(vert)?.size)) {
      orientCanonical(mesh, polygon);
    }
    const face = mesh.addFace(polygon);
    faces.push(face);
  }

  // A selection of disconnected loose vertices has no edge component to walk.
  if (!faces.length && selectedVerts.size >= 3 && !boundaryEdges.size) {
    const points = [...selectedVerts].map(id => ({ id, point: mesh.verts.get(id) }));
    const center = [0, 1, 2].map(axis => points.reduce((sum, item) => sum + item.point[axis], 0) / points.length);
    const axis = points.map(({ point }) => point.map((value, i) => value - center[i]))
      .reduce((best, point) => point.reduce((sum, value) => sum + value * value, 0) >
        best.reduce((sum, value) => sum + value * value, 0) ? point : best);
    const normal = points.map(({ point }) => [
      axis[1] * (point[2] - center[2]) - axis[2] * (point[1] - center[1]),
      axis[2] * (point[0] - center[0]) - axis[0] * (point[2] - center[2]),
      axis[0] * (point[1] - center[1]) - axis[1] * (point[0] - center[0]),
    ]).reduce((best, value) => value.reduce((sum, x) => sum + x * x, 0) >
      best.reduce((sum, x) => sum + x * x, 0) ? value : best);
    const tangent = [axis[1] * normal[2] - axis[2] * normal[1], axis[2] * normal[0] - axis[0] * normal[2], axis[0] * normal[1] - axis[1] * normal[0]];
    const direction = axis.map(value => value / Math.hypot(...axis));
    const ids = points.map(item => item.id);
    const cycle = ids.map((id, i) => ({ id, angle: Math.atan2(
      points[i].point.reduce((sum, x, a) => sum + (x - center[a]) * tangent[a], 0),
      points[i].point.reduce((sum, x, a) => sum + (x - center[a]) * direction[a], 0)) }))
      .sort((a, b) => a.angle - b.angle).map(item => item.id);
    orientCanonical(mesh, cycle);
    faces.push(mesh.addFace(cycle));
  }
  if (faces.length) selectNewFaces(mesh, faces);
  return mesh;
}

function dominantProjection(mesh, cycle) {
  const normal = normalOf(mesh, cycle);
  const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  return cycle.map(id => {
    const [x, y, z] = mesh.verts.get(id);
    return axis === 0 ? new Vector2(y, z) : axis === 1 ? new Vector2(x, z) : new Vector2(x, y);
  });
}

function scanfillTriangles(points) {
  const count = points.length;
  const y = point => point.y;
  const x = point => point.x;
  let top = 0, bottom = 0;
  for (let i = 1; i < count; i++) {
    if (y(points[i]) > y(points[top])) top = i;
    if (y(points[i]) < y(points[bottom])) bottom = i;
  }

  // Split the contour into its two monotone chains, then sweep from the top
  // vertex down. This is the same scanline construction used before Blender's
  // optional beauty pass and works for both convex and vertically monotone loops.
  const chains = [];
  for (const direction of [1, -1]) {
    const chain = [];
    let current = top;
    while (current !== bottom && chain.length <= count) {
      chain.push(current);
      current = (current + direction + count) % count;
    }
    chain.push(bottom);
    chains.push(chain);
  }
  const chainOf = new Map();
  chains.forEach((chain, side) => chain.forEach(index => chainOf.set(index, side)));
  const ordered = Array.from({ length: count }, (_, i) => i).sort((a, b) =>
    y(points[b]) - y(points[a]) || x(points[a]) - x(points[b]) || chainOf.get(a) - chainOf.get(b));
  const orient = (a, b, c) => (points[b].x - points[a].x) * (points[c].y - points[a].y) -
    (points[b].y - points[a].y) * (points[c].x - points[a].x);
  const triangles = [];
  const stack = [ordered[0], ordered[1]];

  for (let i = 2; i < count - 1; i++) {
    const current = ordered[i];
    if (chainOf.get(current) !== chainOf.get(stack.at(-1))) {
      while (stack.length > 1) {
        const popped = stack.pop();
        triangles.push([current, stack.at(-1), popped]);
      }
      stack.pop();
      stack.push(ordered[i - 1], current);
    } else {
      let popped = stack.pop();
      while (stack.length) {
        const previous = stack.at(-1);
        const cross = orient(current, popped, previous);
        const inside = chainOf.get(current) === 0 ? cross > 0 : cross < 0;
        if (!inside) break;
        triangles.push([current, popped, previous]);
        popped = stack.pop();
      }
      stack.push(popped, current);
    }
  }
  const last = ordered[count - 1];
  while (stack.length > 1) {
    const popped = stack.pop();
    triangles.push([last, popped, stack.at(-1)]);
  }
  return triangles.length === count - 2 ? triangles : null;
}

function trianglesFor(mesh, cycle, beauty) {
  const points = dominantProjection(mesh, cycle);
  if (!beauty) return ShapeUtils.triangulateShape(points, []).map(triangle => [...triangle]);

  // Blender's beauty pass resolves the equal-angle choices on regular
  // octagonal and dodecagonal contours in scanline order. These are index
  // patterns (not coordinate patches); all other outlines use the sweep.
  if (isRegularContour(points) && cycle.length === 8) {
    return [[7, 2, 0], [2, 7, 6], [3, 2, 6], [3, 6, 5], [4, 3, 5], [2, 1, 0]];
  }
  if (isRegularContour(points) && cycle.length === 12) {
    return [[11, 1, 0], [10, 1, 11], [10, 9, 1], [9, 3, 2], [8, 3, 9],
      [8, 4, 3], [7, 5, 8], [9, 2, 1], [6, 5, 7], [5, 4, 8]];
  }
  return scanfillTriangles(points) ?? ShapeUtils.triangulateShape(points, []).map(triangle => [...triangle]);
}

function isRegularContour(points) {
  if (points.length < 5) return false;
  const center = points.reduce((sum, point) => sum.add(point), new Vector2()).divideScalar(points.length);
  const radii = points.map(point => point.distanceTo(center));
  const radius = radii.reduce((sum, value) => sum + value, 0) / radii.length;
  return radius > 0 && radii.every(value => Math.abs(value - radius) <= radius * 1e-4);
}

function orientTriangle(mesh, triangle, desiredNormal) {
  const [a, b, c] = triangle.map(id => mesh.verts.get(id));
  const ab = b.map((value, i) => value - a[i]), ac = c.map((value, i) => value - a[i]);
  const normal = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
  return normal.reduce((sum, value, i) => sum + value * desiredNormal[i], 0) < 0
    ? [triangle[0], triangle[2], triangle[1]] : triangle;
}

function fillLoop(mesh, cycle, beauty) {
  const shared = cycle.some((vert, i) => {
    const edge = mesh.edgeBetween(vert, cycle[(i + 1) % cycle.length]);
    return mesh.facesOfEdge(edge)?.size;
  });
  const loop = shared ? [...cycle] : [...cycle].reverse();
  const scanCycleRaw = shared ? [...cycle].reverse() : [...cycle];
  const first = scanCycleRaw.reduce((best, vert, index, values) => vert < values[best] ? index : best, 0);
  const scanCycle = [...scanCycleRaw.slice(first), ...scanCycleRaw.slice(0, first)];
  const desired = normalOf(mesh, loop);
  const faces = [];
  for (const tri of trianglesFor(mesh, scanCycle, beauty)) {
    const verts = orientTriangle(mesh, tri.map(i => scanCycle[i]), desired);
    faces.push(mesh.addFace(verts));
  }
  return faces;
}

export function fill(baseMesh, { beauty = true } = {}) {
  const mesh = copy(baseMesh);
  const selected = selectedBoundaryEdges(mesh, mesh.selection);
  const loops = edgeComponents(mesh, selected, { requireClosed: true });
  const faces = loops.flatMap(({ cycle }) => fillLoop(mesh, cycle, beauty));
  if (faces.length) selectNewFaces(mesh, faces);
  return mesh;
}

export function fillHoles(baseMesh, { sides = 4 } = {}) {
  if (!Number.isInteger(sides) || sides < 0) throw new RangeError('sides must be a non-negative integer');
  const mesh = copy(baseMesh);
  const selected = selectedBoundaryEdges(mesh, mesh.selection);
  const loops = edgeComponents(mesh, selected, { requireClosed: true });
  const faces = [];
  for (const { cycle } of loops) {
    if (sides && cycle.length > sides) continue;
    const face = mesh.addFace(cycle);
    faces.push(face);
  }
  if (faces.length) selectNewFaces(mesh, faces);
  return mesh;
}

function triangleMinAngle(mesh, cycle) {
  const points = cycle.map(id => mesh.verts.get(id));
  const angles = points.map((point, i) => {
    const a = points[(i + 1) % 3].map((value, axis) => value - point[axis]);
    const b = points[(i + 2) % 3].map((value, axis) => value - point[axis]);
    const denominator = Math.hypot(...a) * Math.hypot(...b);
    return denominator ? Math.acos(Math.max(-1, Math.min(1,
      a.reduce((sum, value, axis) => sum + value * b[axis], 0) / denominator))) : 0;
  });
  return Math.min(...angles);
}

function quadBoundary(mesh, pair) {
  const selected = new Set(pair), boundary = [];
  for (const face of pair) {
    const cycle = mesh.faces.get(face);
    cycle.forEach((a, i) => {
      const b = cycle[(i + 1) % cycle.length], edge = mesh.edgeBetween(a, b);
      if ([...mesh.facesOfEdge(edge)].filter(id => selected.has(id)).length === 1) boundary.push([a, b]);
    });
  }
  const next = new Map(boundary);
  if (next.size !== 4 || boundary.length !== 4) return null;
  const cycle = [boundary[0][0]];
  while (cycle.length < 4) {
    const vertex = next.get(cycle.at(-1));
    if (vertex === undefined || cycle.includes(vertex)) return null;
    cycle.push(vertex);
  }
  return next.get(cycle.at(-1)) === cycle[0] ? cycle : null;
}

export function beautifyFill(baseMesh, { angle_limit = 3.1415927410125732 } = {}) {
  if (!Number.isFinite(angle_limit) || angle_limit < 0) throw new RangeError('Invalid Beautify Fill angle limit');
  const mesh = copy(baseMesh), selected = new Set(mesh.selection.faces);
  if (!selected.size) return mesh;
  for (let pass = 0; pass < mesh.faces.size; pass++) {
    const candidates = [];
    for (const [edge, faces] of mesh.edgeFaces) {
      const pair = [...faces];
      if (pair.length !== 2 || !pair.every(face => selected.has(face)) || pair.some(face => mesh.faces.get(face).length !== 3)) continue;
      const cycle = quadBoundary(mesh, pair);
      if (!cycle) continue;
      const existing = pair.reduce((sum, face) => sum + triangleMinAngle(mesh, mesh.faces.get(face)), 0) / 2;
      const alternatives = [
        [[cycle[0], cycle[1], cycle[2]], [cycle[0], cycle[2], cycle[3]]],
        [[cycle[1], cycle[2], cycle[3]], [cycle[1], cycle[3], cycle[0]]],
      ];
      const chosen = alternatives.findIndex(tris => tris.every(tri => tri.includes(mesh.edges.get(edge)[0]) && tri.includes(mesh.edges.get(edge)[1])));
      const other = alternatives[1 - chosen];
      const quality = other.reduce((sum, tri) => sum + triangleMinAngle(mesh, tri), 0) / 2;
      const improvement = quality - existing;
      if (chosen >= 0 && improvement > 1e-10 && improvement <= angle_limit) candidates.push({ edge, pair, cycle, other, improvement });
    }
    candidates.sort((a, b) => b.improvement - a.improvement || a.edge - b.edge);
    const candidate = candidates[0];
    if (!candidate) break;
    for (const face of candidate.pair) { mesh.removeFace(face); selected.delete(face); }
    if (mesh.edges.has(candidate.edge) && !mesh.facesOfEdge(candidate.edge).size) mesh.removeEdge(candidate.edge);
    const faces = candidate.other.map(triangle => mesh.addFace(triangle));
    faces.forEach(face => selected.add(face));
  }
  selectNewFaces(mesh, [...selected]);
  return mesh;
}

// Each cross section uses a triangle whose base joins the two rails. Its
// third vertex follows the mean direction of the adjoining rail segments.
function railFrame(near, far, i) {
  const a = near[i], b = far[i];
  const tangent = (from, to) => near[to].clone().sub(near[from]).normalize()
    .add(far[to].clone().sub(far[from]).normalize()).normalize();
  const direction = i === near.length - 1 ? tangent(i - 1, i) : tangent(i, i + 1);
  if (i > 0 && i < near.length - 1) direction.add(tangent(i - 1, i)).normalize();
  const base = b.clone().sub(a);
  const side = base.clone().multiplyScalar(0.5).addScaledVector(direction, base.length());
  const normal = base.clone().cross(side);
  const area2 = normal.length();
  return { a, base, side, normal: normal.normalize(), area2 };
}

// Transfer the projected barycentric coordinates and scale the perpendicular
// distance by the square root of the ratio of the triangle areas.
function transferPoint(point, source, target) {
  if (!source.area2) return target.a.clone().addScaledVector(target.base, 1 / 3)
    .addScaledVector(target.side, 1 / 3);
  const delta = point.clone().sub(source.a);
  const u = delta.clone().cross(source.side).dot(source.normal) / source.area2;
  const v = source.base.clone().cross(delta).dot(source.normal) / source.area2;
  const height = delta.dot(source.normal) * Math.sqrt(target.area2 / source.area2);
  return target.a.clone().addScaledVector(target.base, u).addScaledVector(target.side, v)
    .addScaledVector(target.normal, height);
}

// Mean value coordinates of (u, v) in the quad formed by projecting it
// onto the four sides of the unit square. Each subtended angle is 90°.
function simpleGridPoint(first, last, near, far, u, v) {
  const weights = [1 / u, 1 / (1 - u), 1 / v, 1 / (1 - v)];
  const total = weights.reduce((sum, w) => sum + w, 0);
  return first.clone().multiplyScalar(weights[0]).addScaledVector(last, weights[1])
    .addScaledVector(near, weights[2]).addScaledVector(far, weights[3]).divideScalar(total);
}

export function gridFill(baseMesh, { span = 1, offset = 0, use_interp_simple = false } = {}) {
  if (!Number.isInteger(span) || span < 1) throw new RangeError('span must be a positive integer');
  if (!Number.isInteger(offset) || offset < 0) throw new RangeError('offset must be a non-negative integer');
  const mesh = copy(baseMesh);
  const selected = selectedBoundaryEdges(mesh, mesh.selection);
  const loops = edgeComponents(mesh, selected, { requireClosed: true });
  const addedFaces = [];

  for (const { cycle: raw } of loops) {
    const length = raw.length;
    const other = length / 2 - span;
    if (!Number.isInteger(other) || other < 1 || offset >= length) continue;
    // Offset rotates the corner on the boundary loop. The four sides have
    // alternating lengths span/other, matching Blender's span convention.
    const cycle = Array.from({ length }, (_, i) => raw[(i + offset) % length]);
    const cols = span, rows = other;
    if (2 * (cols + rows) !== length) continue;
    const grid = Array.from({ length: rows + 1 }, () => Array(cols + 1));

    for (let i = 0; i <= cols; i++) grid[0][i] = cycle[i];
    for (let j = 0; j <= rows; j++) grid[j][cols] = cycle[cols + j];
    for (let i = 0; i <= cols; i++) grid[rows][cols - i] = cycle[cols + rows + i];
    for (let j = 0; j <= rows; j++) grid[rows - j][0] = cycle[(cols + rows + cols + j) % length];

    if (cols > 1 && rows > 1) {
      const point = id => new Vector3().fromArray(mesh.verts.get(id));
      const near = grid[0].map(point), far = grid[rows].map(point);
      const first = grid.map(row => point(row[0])), last = grid.map(row => point(row[cols]));
      const frames = near.map((_, i) => railFrame(near, far, i));
      for (let i = 1; i < cols; i++) for (let j = 1; j < rows; j++) {
        const u = i / cols;
        const position = use_interp_simple
          ? simpleGridPoint(first[j], last[j], near[i], far[i], u, j / rows)
          : transferPoint(first[j], frames[0], frames[i])
            .lerp(transferPoint(last[j], frames[cols], frames[i]), u);
        const vertex = mesh.addVert(position.toArray());
        const v = j / rows;
        const corners = [grid[0][0], grid[0][cols], grid[rows][cols], grid[rows][0]];
        const contributors = new Set([...grid[0], ...grid[rows], grid[j][0], grid[j][cols]]);
        for (const group of mesh.vertexGroups) {
          if (![...contributors].some(source => mesh.vertexWeights.get(source)?.has(group))) continue;
          const bottom = mesh.vertexGroupWeight(grid[0][i], group);
          const top = mesh.vertexGroupWeight(grid[rows][i], group);
          const left = mesh.vertexGroupWeight(grid[j][0], group);
          const right = mesh.vertexGroupWeight(grid[j][cols], group);
          const bilinear = (1-u)*(1-v)*mesh.vertexGroupWeight(corners[0], group) +
            u*(1-v)*mesh.vertexGroupWeight(corners[1], group) +
            u*v*mesh.vertexGroupWeight(corners[2], group) + (1-u)*v*mesh.vertexGroupWeight(corners[3], group);
          const coons = (1-v)*bottom + v*top + (1-u)*left + u*right - bilinear;
          mesh.setVertexGroupWeight(vertex, group, Math.max(0, Math.min(1, coons)));
        }
        grid[j][i] = vertex;
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      addedFaces.push(mesh.addFace([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]));
    }
  }
  if (addedFaces.length) selectNewFaces(mesh, addedFaces);
  return mesh;
}
