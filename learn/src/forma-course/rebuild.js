// Rebuilds Blender's polygons from the triangles of a lesson glb, so a lesson's starting objects can
// be loaded into the Forma engine. The glb exporter splits every quad and n-gon into triangles and
// every vertex by its normal: this welds the corners again and joins coplanar neighbours back into
// one polygon. It is exact for the primitives the scene lessons start from (cubes, cylinders, cones,
// spheres, planes). A flat region that Blender kept as several faces (a subdivided grid) comes back
// as one polygon, so lessons that edit a mesh take its topology from the recorded Edit Mode cage
// instead (see scene.js).

const key = point => point.map(value => Math.round(value * 1e5)).join(',');

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

/**
 * Welds coincident corners and joins coplanar neighbouring triangles into polygons.
 * @param {number[][][]} triangles - [[x, y, z] ×3] per triangle, in any space.
 * @returns {{ verts: number[][], faces: number[][] }}
 */
export function polygonsFromTriangles(triangles, { angle = 1e-5, distance = 1e-4 } = {}) {
  const verts = [];
  const ids = new Map();
  const weld = point => {
    const k = key(point);
    if (!ids.has(k)) { ids.set(k, verts.length); verts.push([...point]); }
    return ids.get(k);
  };
  const tris = [];
  for (const triangle of triangles) {
    const corners = triangle.map(weld);
    if (new Set(corners).size < 3) continue;
    const [a, b, c] = corners.map(i => verts[i]);
    const n = cross(sub(b, a), sub(c, a));
    const length = Math.hypot(...n);
    if (length < 1e-14) continue;
    const normal = n.map(v => v / length);
    tris.push({ corners, normal, offset: dot(normal, a) });
  }
  // Undirected edge → triangles that use it.
  const edgeKey = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  const byEdge = new Map();
  tris.forEach((tri, index) => {
    for (let i = 0; i < 3; i++) {
      const k = edgeKey(tri.corners[i], tri.corners[(i + 1) % 3]);
      if (!byEdge.has(k)) byEdge.set(k, []);
      byEdge.get(k).push(index);
    }
  });
  const parent = tris.map((_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const pair of byEdge.values()) {
    if (pair.length !== 2) continue;
    const [a, b] = pair.map(i => tris[i]);
    if (1 - dot(a.normal, b.normal) < angle && Math.abs(a.offset - b.offset) < distance) parent[find(pair[0])] = find(pair[1]);
  }
  const groups = new Map();
  tris.forEach((_, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  });
  const faces = [];
  for (const members of groups.values()) {
    const loop = members.length > 1 ? boundaryLoop(members.map(i => tris[i].corners)) : null;
    if (loop) faces.push(loop);
    else for (const i of members) faces.push(tris[i].corners);
  }
  return compact(verts, faces);
}

/** The single outer boundary of a disk of triangles, in their winding order; null if it has holes or pinches. */
function boundaryLoop(triangles) {
  const directed = new Map();
  for (const corners of triangles) {
    for (let i = 0; i < 3; i++) {
      const a = corners[i], b = corners[(i + 1) % 3];
      const reverse = `${b},${a}`;
      if (directed.has(reverse)) directed.delete(reverse);
      else directed.set(`${a},${b}`, [a, b]);
    }
  }
  const next = new Map();
  for (const [a, b] of directed.values()) {
    if (next.has(a)) return null;
    next.set(a, b);
  }
  const start = next.keys().next().value;
  if (start === undefined) return null;
  const loop = [start];
  for (let v = next.get(start); v !== start; v = next.get(v)) {
    if (v === undefined || loop.length > next.size) return null;
    loop.push(v);
  }
  return loop.length === next.size ? loop : null;
}

function compact(verts, faces) {
  const used = new Map();
  const out = [];
  const remap = i => {
    if (!used.has(i)) { used.set(i, out.length); out.push(verts[i]); }
    return used.get(i);
  };
  return { verts: out, faces: faces.map(face => face.map(remap)) };
}
