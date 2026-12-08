import { buildTriangleBVH, traversePlaneTriangles } from './bvh.js';
import { formatNumber } from './diagnose.js';
import { cutByPlane, loadTriangle } from './triangle-geometry.js';

// Search neighboring cells as well, so welding does not depend on which side
// of a cell boundary a computed endpoint falls.
function pointWelder(points, u, v, bounds, tolerance) {
  const cells = new Map();
  const squaredTolerance = tolerance * tolerance;
  return point => {
    const x = Math.floor((point[u] - bounds[u]) / tolerance);
    const y = Math.floor((point[v] - bounds[v]) / tolerance);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const id of cells.get(`${x + i},${y + j}`) ?? []) {
        const p = points[id];
        if ((p[u] - point[u]) ** 2 + (p[v] - point[v]) ** 2 <= squaredTolerance) return id;
      }
    }
    const key = `${x},${y}`, id = points.length;
    points.push(point);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(id);
    return id;
  };
}

function stitch(points, segments, u, v) {
  const adjacent = points.map(() => []);
  let perimeter = 0;
  for (const edge of segments.values()) {
    if (!edge.crossing && !edge.coplanar) continue;
    const { a, b } = edge, p = points[a], q = points[b];
    perimeter += Math.hypot(p[u] - q[u], p[v] - q[v]);
    adjacent[a].push(edge);
    adjacent[b].push(edge);
  }

  const paths = [];
  function trace(start, edge) {
    const path = [points[start]];
    let current = start;
    while (edge && !edge.used) {
      edge.used = true;
      current = edge.a === current ? edge.b : edge.a;
      if (current === start) break;
      path.push(points[current]);
      const neighbors = adjacent[current];
      if (neighbors.length !== 2) break;
      edge = neighbors[0].used ? neighbors[1] : neighbors[0];
    }
    paths.push({ path, cycle: current === start });
  }

  let closed = true;
  for (let i = 0; i < adjacent.length; i++) {
    const edges = adjacent[i];
    if (!edges.length || edges.length === 2) continue;
    closed = false;
    for (const edge of edges) if (!edge.used) trace(i, edge);
  }
  for (let i = 0; i < adjacent.length; i++) {
    for (const edge of adjacent[i]) if (!edge.used) trace(i, edge);
  }
  return { paths, perimeter, closed };
}

function measureLoop(path, u, v) {
  const origin = path[0];
  let minU = origin[u], maxU = origin[u], minV = origin[v], maxV = origin[v], twiceArea = 0;
  for (let i = 1; i < path.length; i++) {
    const point = path[i], previous = path[i - 1];
    minU = Math.min(minU, point[u]); maxU = Math.max(maxU, point[u]);
    minV = Math.min(minV, point[v]); maxV = Math.max(maxV, point[v]);
    twiceArea += (previous[u] - origin[u]) * (point[v] - origin[v]) -
      (previous[v] - origin[v]) * (point[u] - origin[u]);
  }
  return { path, area: twiceArea / 2, minU, maxU, minV, maxV };
}

function encloses(outer, inner, u, v) {
  if (outer.minU > inner.minU || outer.maxU < inner.maxU ||
      outer.minV > inner.minV || outer.maxV < inner.maxV) return false;
  const [a, b] = inner.path;
  const x = a[u] + (b[u] - a[u]) / 2, y = a[v] + (b[v] - a[v]) / 2;
  let inside = false;
  let previous = outer.path.at(-1);
  for (const point of outer.path) {
    if ((point[v] > y) !== (previous[v] > y) &&
        x - point[u] < (previous[u] - point[u]) * ((y - point[v]) / (previous[v] - point[v]))) inside = !inside;
    previous = point;
  }
  return inside;
}

function orientLoops(paths, u, v) {
  const loops = paths.filter(({ cycle }) => cycle).map(({ path }) => measureLoop(path, u, v));
  // Depth parity gives positive outer contours and negative holes, even if
  // the source winding is reversed. Islands within holes are positive again.
  let area = 0;
  for (const loop of loops) {
    let sign = 1;
    for (const outer of loops) {
      if (Math.abs(outer.area) > Math.abs(loop.area) && encloses(outer, loop, u, v)) sign = -sign;
    }
    if (sign * loop.area < 0) loop.path.reverse();
    area += sign * Math.abs(loop.area);
  }
  return area;
}

/**
 * Slice a mesh in its input coordinates. Each contour is an array of XYZ
 * points, with implicit closure for cycles. Open paths contribute perimeter
 * only. Outer cycles wind counterclockwise looking from the positive axis.
 */
export function section(mesh, { axis = 'z', value } = {}) {
  const normal = ['x', 'y', 'z'].indexOf(axis);
  if (normal < 0 || !Number.isFinite(value)) throw new RangeError('Section requires an axis x, y or z and a finite value');
  const tree = buildTriangleBVH(mesh), b = tree.boxes;
  if (!tree.nodeCount) return { loops: [], area: 0, perimeter: 0, closed: true };
  const u = (normal + 1) % 3, v = (normal + 2) % 3;
  const planeEpsilon = Number.EPSILON * Math.max(
    32 * (b[normal + 3] - b[normal]), 2 * Math.abs(b[normal]), 2 * Math.abs(b[normal + 3]));
  const diagonal = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
  const tolerance = Math.max(diagonal * 1e-8,
    2 * Number.EPSILON * Math.max(Math.abs(b[u]), Math.abs(b[u + 3]), Math.abs(b[v]), Math.abs(b[v + 3])),
    Number.MIN_VALUE);
  const points = [], segments = new Map();
  const weld = pointWelder(points, u, v, b, tolerance);
  function endpoint(buffer, offset) {
    const point = Array.from(buffer.subarray(offset, offset + 3));
    point[normal] = value;
    return weld(point);
  }
  function add(a, b, coplanar) {
    if (a === b) return;
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let edge = segments.get(key);
    if (!edge) segments.set(key, edge = { a, b, coplanar: false, crossing: false });
    if (coplanar) edge.coplanar = !edge.coplanar;
    else edge.crossing = true;
  }

  const triangle = new Float64Array(9), distances = new Float64Array(3), cut = new Float64Array(6);
  traversePlaneTriangles(tree, normal, value - planeEpsilon, value + planeEpsilon, index => {
    loadTriangle(tree, index, triangle);
    for (let i = 0; i < 3; i++) {
      const distance = triangle[3 * i + normal] - value;
      distances[i] = Math.abs(distance) <= planeEpsilon ? 0 : distance;
    }
    if (!distances[0] && !distances[1] && !distances[2]) {
      // Cancel interior edges of coplanar patches. Adjacent noncoplanar
      // triangles can also contribute the same boundary segment.
      const a = endpoint(triangle, 0), b = endpoint(triangle, 3), c = endpoint(triangle, 6);
      add(a, b, true); add(b, c, true); add(c, a, true);
    } else if (cutByPlane(triangle, distances, cut) === 2) {
      add(endpoint(cut, 0), endpoint(cut, 3), false);
    }
  });
  const { paths, perimeter, closed } = stitch(points, segments, u, v);
  const area = orientLoops(paths, u, v);
  return { loops: paths.map(({ path }) => path), area, perimeter, closed };
}

/** One line for CLI and MCP output. */
export function formatSection(name, axis, value, { loops, area, perimeter }) {
  return `section ${name} ${axis}=${formatNumber(value)}: loops=${loops.length} area=${formatNumber(area)} perimeter=${formatNumber(perimeter)}`;
}
