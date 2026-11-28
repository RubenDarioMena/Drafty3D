import { Mesh } from '../mesh.js';
import { cross, faceNormal, unit } from './geometry.js';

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

// The circular profile is mapped onto the two offset rails in local space.
function profileRow(mesh, origin, a, b, segments) {
  const first = mesh.verts.get(a), last = mesh.verts.get(b);
  const row = [a];
  for (let k = 1; k < segments; k++) {
    const angle = Math.PI * k / (2 * segments);
    row.push(mesh.addVert(origin.map((x, i) => x + (1 - Math.sin(angle)) * (first[i] - x)
      + (1 - Math.cos(angle)) * (last[i] - x))));
  }
  return [...row, b];
}

// Offset the face sector between successive beveled spokes. A common face
// uses the intersection of its offset lines. Otherwise slide along the rails.
function offsetSector(mesh, origin, fan, start, end, offset, corners) {
  const at = i => fan[i % fan.length];
  const add = (direction, distance) => mesh.addVert(origin.map((x, i) => x + distance * direction[i]));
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

// Sample the quadrant on the next power-of-two subdivision, interpolate the
// chord, then project back to the circle. At three segments the corner and
// the free end of the same bevel strip have slightly different profiles.
function cornerArc(k, segments) {
  const divisions = 2 ** Math.ceil(Math.log2(segments));
  const t = k * divisions / segments;
  const step = Math.PI / (2 * divisions);
  const a = Math.floor(t) * step, b = a + step;
  const f = t - Math.floor(t);
  return unit([(1 - f) * Math.cos(a) + f * Math.cos(b), (1 - f) * Math.sin(a) + f * Math.sin(b)]);
}

function triCorner(mesh, origin, fan, corners, segments) {
  // Walk each profile from its named face to the preceding face in the fan.
  // This gives both the strip endpoints and the outward winding of the patch.
  const spokes = [fan[0], fan[2], fan[1]];
  const poles = spokes.map(({ face }) => corners.get(face)[0]);
  const points = poles.map(id => mesh.verts.get(id));
  // Each inward offset contributes to two face poles. Half their summed
  // displacements locates the center of the rounded octant in this frame.
  const center = origin.map((x, axis) => x + points.reduce((sum, p) => sum + (p[axis] - x), 0) / 2);
  const axes = points.map(p => p.map((x, axis) => x - center[axis]));
  function addPoint(side, a, b, c) {
    const next = axes[(side + 1) % 3], prev = axes[(side + 2) % 3];
    return mesh.addVert(center.map((x, i) => x + a * axes[side][i] + b * next[i] + c * prev[i]));
  }

  const rows = new Map();
  let sides = spokes.map(({ spoke, face }, side) => {
    const row = [poles[side]];
    for (let k = 1; k < segments; k++) {
      const [a, b] = cornerArc(k, segments);
      row.push(addPoint(side, a, b, 0));
    }
    row.push(poles[(side + 1) % 3]);
    rows.set(spoke, { from: face, row });
    return row;
  });

  // Each ADJ ring consumes one segment at either end of each side. Even
  // subdivisions meet at a single vertex, odd ones leave a central triangle.
  const patches = [];
  for (let n = segments; n >= 2; n -= 2) {
    let inner;
    if (n === 2) {
      const d = 1 / Math.sqrt(3);
      const id = addPoint(0, d, d, d);
      inner = [[id], [id], [id]];
    } else {
      const depth = (segments - n) / 2 + 1;
      // The three-segment ADJ interior has one symmetric orbit on the unit
      // sphere. Its two equal components are measured from the Blender mesh.
      // For finer rings, approximate their latitude between pole and center.
      const h = segments === 3 ? 0.47821 : Math.sin(depth * Math.PI / (2 * segments)) * Math.sqrt(2 / 3);
      const radius = Math.sqrt(1 - h * h);
      const start = Math.asin(h / radius);
      const ringPoles = sides.map((_, i) => addPoint(i, Math.sqrt(1 - 2 * h * h), h, h));
      inner = ringPoles.map((id, i) => {
        const row = [id];
        for (let k = 1; k < n - 2; k++) {
          const angle = start + (Math.PI / 2 - 2 * start) * k / (n - 2);
          row.push(addPoint(i, radius * Math.cos(angle), radius * Math.sin(angle), h));
        }
        return [...row, ringPoles[(i + 1) % 3]];
      });
    }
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

function bevelVertex(mesh, base, vertex, selected, offset, segments) {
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
      offsetSector(mesh, origin, fan, start, end, offset, corners);
    }

    if (fan.length === 3) return triCorner(mesh, origin, fan, corners, segments);

    for (const i of starts) {
      const after = corners.get(fan[i].face)?.[0];
      const before = corners.get(fan[(i + fan.length - 1) % fan.length].face)?.at(-1);
      if (after === undefined || before === undefined) throw new RangeError('Expected a closed face fan');
      const row = profileRow(mesh, origin, after, before, segments);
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
  const first = offsetSector(mesh, origin, fan, 0, split, offset, corners);
  const second = split === fan.length ? first : offsetSector(mesh, origin, fan, split, fan.length, offset, corners);
  const row = profileRow(mesh, origin, first[0], second.at(-1), segments);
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
  if (profile !== 0.5 || offsetType !== 'OFFSET' || affect !== 'EDGES') {
    throw new RangeError('Expected a circular edge bevel with offset width');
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
  const vertices = new Map();
  const changedFaces = new Set();
  for (const [v, spokes] of incident) {
    const bevel = bevelVertex(mesh, baseMesh, v, spokes, effectiveOffset, segments);
    vertices.set(v, bevel);
    for (const face of bevel.corners.keys()) changedFaces.add(face);
  }
  for (const face of changedFaces) mesh.removeFace(face);
  for (const v of vertices.keys()) {
    for (const edge of mesh.vertexEdges.get(v)) mesh.removeEdge(edge);
    mesh.removeVert(v);
  }
  for (const face of changedFaces) {
    mesh.addFace(baseMesh.faces.get(face).flatMap(v => vertices.get(v)?.corners.get(face) ?? [v]));
  }
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  function addSelectedFace(cycle) {
    mesh.selection.faces.add(mesh.addFace(cycle));
    cycle.forEach((v, i) => {
      mesh.selection.verts.add(v);
      mesh.selection.edges.add(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]));
    });
  }
  for (const { cap, patches = [] } of vertices.values()) {
    if (cap) addSelectedFace(cap);
    for (const patch of patches) addSelectedFace(patch);
  }
  for (const edge of selected) {
    const [face] = baseMesh.facesOfEdge(edge);
    const cycle = baseMesh.faces.get(face);
    const i = cycle.findIndex((v, j) => baseMesh.edgeBetween(v, cycle[(j + 1) % cycle.length]) === edge);
    const [a, b] = [cycle[i], cycle[(i + 1) % cycle.length]].map(v => {
      const { from, row } = vertices.get(v).rows.get(edge);
      return from === face ? row : row.toReversed();
    });
    for (let k = 0; k < segments; k++) addSelectedFace([b[k], a[k], a[k + 1], b[k + 1]]);
  }
  return mesh;
}
