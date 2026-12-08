// Broad-phase bounds for the exact Boolean solver. Endpoints enclose the
// rational coordinates, including rounding from conversion and division.
const error = value => Math.abs(value) * (4 * Number.EPSILON) + 4 * Number.MIN_VALUE;
const lower = value => Number.isFinite(value) ? value - error(value) : -Infinity;
const upper = value => Number.isFinite(value) ? value + error(value) : Infinity;

const emptyBounds = () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
function include(bounds, other) {
  for (let axis = 0; axis < 3; axis++) {
    bounds[axis] = Math.min(bounds[axis], other[axis]);
    bounds[axis + 3] = Math.max(bounds[axis + 3], other[axis + 3]);
  }
}

const pointBoxes = new WeakMap();
export function pointBounds(p) {
  let bounds = pointBoxes.get(p);
  if (bounds) return bounds;
  const w = Number(p[3]);
  const coordinates = Number.isFinite(w) ? [Number(p[0])/w, Number(p[1])/w, Number(p[2])/w] : [NaN, NaN, NaN];
  bounds = [...coordinates.map(lower), ...coordinates.map(upper)];
  pointBoxes.set(p, bounds);
  return bounds;
}

const polygonBoxes = new WeakMap();
export function polygonBounds(points) {
  let bounds = polygonBoxes.get(points);
  if (!bounds) {
    bounds = emptyBounds();
    for (const p of points) include(bounds, pointBounds(p));
    polygonBoxes.set(points, bounds);
  }
  return bounds;
}

export function boxesOverlap(a, b) {
  for (let axis = 0; axis < 3; axis++) {
    if (a[axis + 3] < b[axis] || b[axis + 3] < a[axis]) return false;
  }
  return true;
}

function buildNode(entries) {
  const bounds = emptyBounds();
  for (const entry of entries) include(bounds, entry.bounds);
  if (entries.length <= 4) return { bounds, entries };

  let axis = 0;
  for (let i = 1; i < 3; i++) {
    if (bounds[i + 3] - bounds[i] > bounds[axis + 3] - bounds[axis]) axis = i;
  }
  const center = entry => (entry.bounds[axis] / 2 + entry.bounds[axis + 3] / 2) || 0;
  const ordered = entries.toSorted((a, b) => center(a) - center(b) || a.index - b.index);
  const middle = ordered.length >> 1;
  return { bounds, left: buildNode(ordered.slice(0, middle)), right: buildNode(ordered.slice(middle)) };
}

export function faceTree(faces) {
  const entries = faces.map((face, index) => ({ face, index, bounds: polygonBounds(face.points) }));
  return { faces, entries, root: buildNode(entries), parallel: new Map() };
}

function query(tree, intersects, extra = []) {
  const hits = extra.slice();
  const visit = node => {
    if (!intersects(node.bounds)) return;
    if (node.entries) {
      for (const entry of node.entries) if (intersects(entry.bounds)) hits.push(entry);
    } else {
      visit(node.left);
      visit(node.right);
    }
  };
  visit(tree.root);
  // Cuts and decisions on shared faces must be visited in input order.
  hits.sort((a, b) => a.index - b.index);
  return hits.filter((entry, i) => entry !== hits[i - 1]).map(entry => entry.face);
}

export function facesInBox(tree, bounds) {
  return query(tree, box => boxesOverlap(box, bounds));
}

export function facesAlongRay(tree, p, ray) {
  // The solver uses (1,k,k²). All three positive components must convert
  // exactly to doubles for the slab bounds below.
  if (ray[2] > Number.MAX_SAFE_INTEGER) return tree.faces;
  const direction = ray.map(Number), origin = pointBounds(p);
  const intersects = box => {
    let start = 0, end = Infinity;
    for (let axis = 0; axis < 3; axis++) {
      start = Math.max(start, lower((box[axis] - origin[axis + 3]) / direction[axis]));
      end = Math.min(end, upper((box[axis + 3] - origin[axis]) / direction[axis]));
      if (end < start) return false;
    }
    return true;
  };
  // A ray in a face plane can force an exact retry even if it misses the
  // polygon. Preserve those candidates along with the intersected boxes.
  let parallel = tree.parallel.get(ray[1]);
  if (!parallel) {
    parallel = tree.entries.filter(({ face: { plane } }) =>
      plane[0] + plane[1]*ray[1] + plane[2]*ray[2] === 0n);
    tree.parallel.set(ray[1], parallel);
  }
  return query(tree, intersects, parallel);
}
