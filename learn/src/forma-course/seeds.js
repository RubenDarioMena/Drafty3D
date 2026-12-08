// The starting objects of the Level 3 (Modifiers) lessons, built exactly as
// learn/pipeline/blender/lesson.py and build.py build them in Blender. A modifier result depends on
// the cage (Subdivision on quads is not Subdivision on triangles), so these are ported instead of
// rebuilt from the lesson glb, which only holds triangles. tests/forma-course.test.mjs checks every
// seed against the glb Blender exported.

const SIDES = { '-x': 0, '+x': 1, '-y': 2, '+y': 3, '-z': 4, '+z': 5 };
// Port of lesson.py::blocks: six quads per box, corner k has x from bit 4, y from bit 2, z from bit 1.
const BOX_LOOPS = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];

class Builder {
  constructor() { this.verts = []; this.faces = []; }
  vert(point) { this.verts.push(point.map(v => Math.fround(v))); return this.verts.length - 1; }
  face(loop) { this.faces.push(loop); }
  mesh() { return { verts: this.verts, faces: this.faces }; }
}

/** lesson.py::blocks: axis-aligned boxes, `open` names the sides left without a face. */
export function blocks(boxes) {
  const b = new Builder();
  for (const [low, high, open = []] of boxes) {
    const ids = Array.from({ length: 8 }, (_, k) => b.vert(low.map((x, i) => (k & (4 >> i) ? high[i] : x))));
    BOX_LOOPS.forEach((loop, side) => {
      if (!open.some(name => SIDES[name] === side)) b.face(loop.map(k => ids[k]));
    });
  }
  return b.mesh();
}

// Blender's circle primitive starts at +Y and turns counter-clockwise (bmo_create_circle).
const ringAngle = (i, n, turn = 0) => Math.PI / 2 + turn + (2 * Math.PI * i) / n;

/** Rings of `n` corners at the given heights, side quads between them and optional n-gon caps. */
function tube(n, radius, heights, { bottom = true, top = true, turn = 0 } = {}) {
  const b = new Builder();
  const rings = heights.map(z => Array.from({ length: n }, (_, i) => {
    const t = ringAngle(i, n, turn);
    return b.vert([radius * Math.cos(t), radius * Math.sin(t), z]);
  }));
  if (bottom) b.face(rings[0].toReversed());
  for (let j = 1; j < rings.length; j++) {
    const [low, high] = [rings[j - 1], rings[j]];
    low.forEach((v, i) => b.face([v, low[(i + 1) % n], high[(i + 1) % n], high[i]]));
  }
  if (top) b.face(rings.at(-1));
  return b.mesh();
}

/** lesson.py::open_cylinder: a cylinder standing on the floor without its top face. */
export const openCylinder = (radius, height, n) => tube(n, radius, [0, height], { top: false });

/** lesson.py::column: a prism on the floor cut into `cuts + 1` even rings (squares turned onto a side). */
export function column(radius, height, sides, cuts, caps = true) {
  const heights = Array.from({ length: cuts + 2 }, (_, j) => (height * j) / (cuts + 1));
  return tube(sides, radius, heights, { bottom: caps, top: caps, turn: sides === 4 ? Math.PI / 4 : 0 });
}

/** lesson.py::prism: a closed XZ profile pushed back along +Y, normals outward. */
export function prism(profile, depth) {
  const b = new Builder();
  const front = profile.map(([x, z]) => b.vert([x, -depth / 2, z]));
  const back = profile.map(([x, z]) => b.vert([x, depth / 2, z]));
  const area = profile.reduce((sum, [x, z], i) => { const [u, w] = profile[(i + 1) % profile.length]; return sum + x * w - u * z; }, 0);
  const [f, k] = area < 0 ? [front.toReversed(), back.toReversed()] : [front, back];
  b.face(f);
  b.face(k.toReversed());
  f.forEach((v, i) => { const j = (i + 1) % f.length; b.face([v, k[i], k[j], f[j]]); });
  return b.mesh();
}

/** lesson.py::strip: a board from the origin back along -Y, cut into rings for the Curve modifier. */
export function strip(length, width, thickness, cuts) {
  const b = new Builder();
  const levels = Array.from({ length: cuts + 2 }, (_, j) => (-length * j) / (cuts + 1));
  const corners = [[-width / 2, 0], [width / 2, 0], [width / 2, thickness], [-width / 2, thickness]];
  const rings = levels.map(y => corners.map(([x, z]) => b.vert([x, y, z])));
  b.face(rings[0].toReversed());
  for (let j = 1; j < rings.length; j++) {
    const [near, far] = [rings[j - 1], rings[j]];
    near.forEach((v, i) => b.face([v, near[(i + 1) % 4], far[(i + 1) % 4], far[i]]));
  }
  b.face(rings.at(-1));
  return b.mesh();
}

/** bpy.ops.mesh.primitive_cylinder_add with N-gon caps, centred on the origin. */
export const cylinder = (n, radius, depth) => tube(n, radius, [-depth / 2, depth / 2]);

/**
 * The Bézier splines of the Curve lessons (build.py's bezier_curve and the default Bézier circle), as
 * the Curve modifier reads them. Same construction as tests/modifiers-deform.test.mjs.
 */
export function authoredSpline(name) {
  const cyclic = name === 'Ring';
  const knots = cyclic ? [[-0.6, 0], [0, 0.6], [0.6, 0], [0, -0.6]] : [[0, 0], [0.6, 0.55], [1.2, 0.05], [1.8, 0.6]];
  const points = knots.map((co, i) => {
    const prev = knots[i - 1] ?? (cyclic ? knots.at(-1) : co.map((v, j) => 2 * v - knots[1][j]));
    const next = knots[i + 1] ?? (cyclic ? knots[0] : co.map((v, j) => 2 * v - prev[j]));
    const a = co.map((v, j) => v - prev[j]), b = next.map((v, j) => v - co[j]);
    const la = Math.hypot(...a), lb = Math.hypot(...b);
    const dir = a.map((v, j) => v / la + b[j] / lb);
    const handle = length => [...co.map((v, j) => v + (length * dir[j]) / (2.5614 * Math.hypot(...dir))), 0];
    return { co: [...co, 0], left: handle(-la), right: handle(lb) };
  });
  return { points, resolution: 12, cyclic, meshToCurve: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] };
}

/** A helper drawn as Blender's wireframe segments (pairs of world points) as an edge-only mesh. */
export function wireFromSegments(segments) {
  const b = new Builder();
  const ids = new Map();
  const edges = [];
  const id = point => {
    const k = point.join(',');
    if (!ids.has(k)) ids.set(k, b.vert(point));
    return ids.get(k);
  };
  for (let i = 0; i + 1 < segments.length; i += 2) {
    const [a, c] = [id(segments[i]), id(segments[i + 1])];
    if (a !== c) edges.push([a, c]);
  }
  return { verts: b.verts, faces: [], edges };
}

const curveLength = segments => {
  let length = 0;
  for (let i = 0; i + 1 < segments.length; i += 2) length += Math.hypot(...segments[i].map((v, j) => v - segments[i + 1][j]));
  return Math.round(length * 1000) / 1000;
};

const helperSegments = (timeline, name) => timeline.helpers?.find(helper => helper.name === name)?.segments ?? [];

/**
 * The objects a Modifiers lesson starts with: [{ name, mesh, location?, rotation? (degrees), smoothAngle?,
 * display?, spline? }], the lesson's own object first. Null for a lesson this file does not know.
 */
export function modifierSeeds(timeline) {
  const name = timeline.object;
  const one = (mesh, extra = {}) => [{ name, mesh, ...extra }];
  switch (timeline.example) {
    case 'cup': return one(openCylinder(0.4, 0.9, 16), { smoothAngle: 30 });
    case 'bowl': return one(openCylinder(0.6, 0.36, 16), { smoothAngle: 30 });
    case 'twisted-column': return one(column(0.26, 1.4, 4, 27), { smoothAngle: 30 });
    case 'twisted-candle': return one(column(0.17, 0.95, 6, 23), { smoothAngle: 30 });
    case 'mirror-table': return one(blocks([[[0, 0, 0.7], [0.55, 0.35, 0.76], ['-x', '-y']], [[0.45, 0.25, 0], [0.51, 0.31, 0.7], ['+z']]]));
    case 'mirror-bench': return one(blocks([[[0, 0, 0.4], [0.7, 0.2, 0.47], ['-x', '-y']], [[0.56, 0.07, 0], [0.64, 0.15, 0.4], ['+z']]]));
    case 'array-stairs': return one(blocks([[[0, -0.5, 0], [0.3, 0.5, 0.18]]]));
    case 'array-floating-steps': return one(blocks([[[0, -0.3, 0], [0.35, 0.3, 0.08]]]));
    case 'stack-block': return one(blocks([[[-0.5, -0.5, 0], [0.5, 0.5, 1]]]));
    case 'stack-cushion': return one(blocks([[[-0.5, -0.35, 0], [0.5, 0.35, 0.25]]]));
    case 'project-ladder': return one(blocks([[[0, -0.045, 0.08], [0.2, 0.045, 0.16], ['-x']], [[0.18, -0.06, 0], [0.3, 0.06, 0.25], ['-z', '+z']]]));
    case 'project-bookshelf': return one(blocks([[[0, -0.14, 0], [0.32, 0.14, 0.06], ['-x']], [[0.3, -0.15, 0], [0.38, 0.15, 0.32], ['-z', '+z']]]));
    case 'boolean-birdhouse': return [
      { name, mesh: prism([[-0.3, 0], [0.3, 0], [0.3, 0.5], [0, 0.75], [-0.3, 0.5]], 0.5) },
      { name: 'Door', mesh: cylinder(24, 0.1, 0.3), location: [0, -0.25, 0.36], rotation: [90, 0, 0], display: 'WIRE' },
    ];
    case 'boolean-lantern': return [
      { name, mesh: blocks([[[-0.2, -0.2, 0], [0.2, 0.2, 0.62]]]) },
      { name: 'Window', mesh: blocks([[[-0.11, -0.36, 0.2], [0.11, -0.08, 0.44]]]), display: 'WIRE' },
    ];
    case 'curve-garden-path':
    case 'curve-ring-track': {
      const ring = timeline.example === 'curve-ring-track';
      const helper = ring ? 'Ring' : 'Path';
      const segments = helperSegments(timeline, helper);
      const [width, thickness, cuts] = ring ? [0.22, 0.05, 63] : [0.3, 0.04, 47];
      return [
        { name, mesh: strip(curveLength(segments), width, thickness, cuts) },
        { name: helper, mesh: wireFromSegments(segments), spline: authoredSpline(helper), display: 'WIRE' },
      ];
    }
    default: return null;
  }
}
