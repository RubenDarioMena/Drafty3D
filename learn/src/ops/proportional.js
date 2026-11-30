import { translate } from './transform.js';
import { ShapeUtils, Vector2 } from 'three';

const falloffs = {
  SMOOTH: t => t * t * (3 - 2 * t),
  SPHERE: t => Math.sqrt(t * (2 - t)),
  ROOT: Math.sqrt,
  SHARP: t => t * t,
  LINEAR: t => t,
  CONSTANT: () => 1,
};

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const distance = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));

function meshTriangles(mesh, positions) {
  const triangles = [];
  for (const cycle of mesh.faces.values()) {
    if (cycle.length < 3) continue;
    if (cycle.length === 4) {
      // Refine across both interior routes so a quad does not inherit an
      // arbitrary diagonal from its vertex order.
      triangles.push([cycle[0], cycle[1], cycle[2]], [cycle[0], cycle[2], cycle[3]],
        [cycle[0], cycle[1], cycle[3]], [cycle[1], cycle[2], cycle[3]]);
      continue;
    }
    const points = cycle.map(id => positions.get(id));
    const origin = points[0];
    const normal = [0, 0, 0];
    for (let index = 1; index + 1 < points.length; index++) {
      const a = points[index].map((value, axis) => value - origin[axis]);
      const b = points[index + 1].map((value, axis) => value - origin[axis]);
      normal[0] += a[1] * b[2] - a[2] * b[1];
      normal[1] += a[2] * b[0] - a[0] * b[2];
      normal[2] += a[0] * b[1] - a[1] * b[0];
    }
    const axis = [0, 1, 2].reduce((first, second) =>
      Math.abs(normal[first]) >= Math.abs(normal[second]) ? first : second);
    const outline = points.map(point => new Vector2(point[(axis + 1) % 3], point[(axis + 2) % 3]));
    for (const triangle of ShapeUtils.triangulateShape(outline, [])) {
      const ids = triangle.map(index => cycle[index]);
      if (ids.length === 3 && distance(positions.get(ids[0]), positions.get(ids[1])) &&
          distance(positions.get(ids[1]), positions.get(ids[2]))) triangles.push(ids);
    }
  }
  return triangles;
}

function updateAcrossTriangle(triangle, target, distances, positions) {
  const [aId, bId] = triangle.filter(id => id !== target);
  const a = positions.get(aId), b = positions.get(bId), point = positions.get(target);
  const da = distances.get(aId), db = distances.get(bId);
  let best = Math.min(da + distance(a, point), db + distance(b, point));
  const edge = b.map((value, axis) => value - a[axis]);
  const length = Math.hypot(...edge);
  if (!length || Math.abs(da - db) >= length) return best;
  const unit = edge.map(value => value / length);
  const offset = point.map((value, axis) => value - a[axis]);
  const x = dot(offset, unit);
  const hSquared = Math.max(0, dot(offset, offset) - x * x);
  const sourceX = (da * da - db * db + length * length) / (2 * length);
  const sourceHSquared = da * da - sourceX * sourceX;
  if (sourceHSquared < 0 || sourceX < 0 || sourceX > length) return best;
  const candidate = Math.hypot(x - sourceX, Math.sqrt(hSquared) + Math.sqrt(sourceHSquared));
  if (candidate >= Math.max(da, db)) best = Math.min(best, candidate);
  return best;
}

// Blender's connected proportional distance starts with edge propagation and
// then relaxes the wavefront through each face, so paths may cross face
// interiors instead of being constrained to the edge graph.
export function connectedDistances(mesh, seeds, worldPositions) {
  const triangles = meshTriangles(mesh, worldPositions);
  const trianglesByVertex = new Map([...mesh.verts.keys()].map(id => [id, new Set()]));
  triangles.forEach((triangle, index) => triangle.forEach(id => trianglesByVertex.get(id)?.add(index)));
  const distances = new Map([...mesh.verts.keys()].map(id => [id, Infinity]));
  const edgeNeighbors = new Map([...mesh.verts.keys()].map(id => [id, []]));
  for (const [a, b] of mesh.edges.values()) {
    const length = distance(worldPositions.get(a), worldPositions.get(b));
    edgeNeighbors.get(a)?.push([b, length]);
    edgeNeighbors.get(b)?.push([a, length]);
  }
  // Blender first propagates distance through BMEdges. This also gives the
  // face solver finite values at the two corners opposite a selected vertex.
  const frontier = [];
  const push = (id, value) => {
    let index = frontier.push([id, value]) - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (frontier[parent][1] <= value) break;
      frontier[index] = frontier[parent]; index = parent;
    }
    frontier[index] = [id, value];
  };
  const pop = () => {
    const first = frontier[0], last = frontier.pop();
    if (frontier.length) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1, right = left + 1;
        if (left >= frontier.length) break;
        const child = right < frontier.length && frontier[right][1] < frontier[left][1] ? right : left;
        if (frontier[child][1] >= last[1]) break;
        frontier[index] = frontier[child]; index = child;
      }
      frontier[index] = last;
    }
    return first;
  };
  for (const seed of seeds) if (distances.has(seed)) {
    distances.set(seed, 0);
    push(seed, 0);
  }
  while (frontier.length) {
    const [id, current] = pop();
    if (current !== distances.get(id)) continue;
    for (const [neighbor, length] of edgeNeighbors.get(id) ?? []) {
      const candidate = current + length;
      if (candidate < distances.get(neighbor)) {
        distances.set(neighbor, candidate);
        push(neighbor, candidate);
      }
    }
  }

  // A planar component has an exact Euclidean geodesic. Keep that exact
  // solution instead of introducing a triangulation-dependent approximation.
  const componentByVertex = new Map();
  let componentId = 0;
  for (const start of mesh.verts.keys()) {
    if (componentByVertex.has(start)) continue;
    const queue = [start];
    componentByVertex.set(start, componentId);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      for (const [neighbor] of edgeNeighbors.get(queue[cursor]) ?? []) {
        if (!componentByVertex.has(neighbor)) {
          componentByVertex.set(neighbor, componentId);
          queue.push(neighbor);
        }
      }
    }
    componentId++;
  }
  const verticesByComponent = new Map();
  for (const [id, component] of componentByVertex) {
    const vertices = verticesByComponent.get(component) ?? [];
    vertices.push(id);
    verticesByComponent.set(component, vertices);
  }
  const planarComponents = new Set();
  const epsilon = Number.EPSILON * 64;
  for (const [component, ids] of verticesByComponent) {
    const origin = worldPositions.get(ids[0]);
    let firstAxis = null, normal = null;
    for (const id of ids.slice(1)) {
      const offset = worldPositions.get(id).map((value, k) => value - origin[k]);
      if (!firstAxis) {
        if (Math.hypot(...offset) > epsilon) firstAxis = offset;
        continue;
      }
      const cross = [firstAxis[1] * offset[2] - firstAxis[2] * offset[1],
        firstAxis[2] * offset[0] - firstAxis[0] * offset[2],
        firstAxis[0] * offset[1] - firstAxis[1] * offset[0]];
      const length = Math.hypot(...cross);
      if (length > epsilon * Math.hypot(...firstAxis) * Math.hypot(...offset)) {
        normal = cross.map(value => value / length);
        break;
      }
    }
    if (!normal) {
      planarComponents.add(component);
      continue;
    }
    if (ids.every(id => Math.abs(dot(worldPositions.get(id).map((value, k) => value - origin[k]), normal)) <=
      epsilon * Math.max(1, ...worldPositions.get(id).map(Math.abs)))) planarComponents.add(component);
  }
  for (const [component, ids] of verticesByComponent) if (planarComponents.has(component)) {
    const componentSeeds = [...seeds].filter(seed => componentByVertex.get(seed) === component);
    for (const id of ids) distances.set(id, Math.min(...componentSeeds.map(seed =>
      distance(worldPositions.get(id), worldPositions.get(seed)))));
  }

  const queue = [], queued = new Set();
  const enqueue = index => {
    if (!queued.has(index)) { queued.add(index); queue.push(index); }
  };
  triangles.forEach((triangle, index) => {
    if (!planarComponents.has(componentByVertex.get(triangle[0]))) enqueue(index);
  });

  let cursor = 0;
  while (cursor < queue.length) {
    const index = queue[cursor++];
    queued.delete(index);
    const triangle = triangles[index];
    let changed = false;
    for (const target of triangle) {
      const sources = triangle.filter(id => id !== target);
      if (sources.some(id => !Number.isFinite(distances.get(id)))) continue;
      const candidate = updateAcrossTriangle(triangle, target, distances, worldPositions);
      const current = distances.get(target);
      if (!Number.isFinite(current) || candidate < current - Number.EPSILON * 16 * Math.max(1, current)) {
        distances.set(target, candidate);
        changed = true;
        for (const neighbor of trianglesByVertex.get(target) ?? []) enqueue(neighbor);
      }
    }
    if (changed) for (const id of triangle) {
      for (const neighbor of trianglesByVertex.get(id) ?? []) enqueue(neighbor);
    }
  }
  return distances;
}

export function proportionalTranslate(base, { value, radius = 1, falloff = 'SMOOTH',
  constraintAxis, enabled = true, connected = false, connectedOnly = connected } = {}) {
  const mesh = translate(base, { value, constraintAxis });
  if (!enabled) return mesh;
  if (!Object.hasOwn(falloffs, falloff)) throw new RangeError('Unsupported proportional falloff');
  if (!Number.isFinite(radius) || radius <= 0) throw new RangeError('Invalid proportional radius');
  const selected = new Set(base.selection.verts);
  for (const kind of ['edges', 'faces']) {
    for (const id of base.selection[kind]) for (const v of base[kind].get(id)) selected.add(v);
  }
  if (!selected.size) return mesh;

  const first = selected.values().next().value;
  const offset = mesh.verts.get(first).map((x, i) => x - base.verts.get(first)[i]);
  const scale = base.transform?.scale ?? [1, 1, 1];
  const worldPositions = new Map([...base.verts].map(([id, point]) => [id,
    point.map((value, axis) => value * scale[axis])]));
  const distances = connectedOnly ? connectedDistances(base, selected, worldPositions) : null;
  for (const [v, point] of base.verts) {
    if (selected.has(v)) continue;
    let separation = distances?.get(v) ?? Infinity;
    if (!connectedOnly) for (const source of selected) {
      separation = Math.min(separation, distance(worldPositions.get(v), worldPositions.get(source)));
    }
    if (separation > radius) continue;
    const weight = falloffs[falloff](1 - separation / radius);
    mesh.verts.get(v).set(point.map((x, i) => x + offset[i] * weight));
  }
  return mesh;
}
