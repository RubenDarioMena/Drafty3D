import { Mesh } from './mesh.js';

const INTERPOLATION = new Map([
  ['KEY_LINEAR', 'LINEAR'], ['LINEAR', 'LINEAR'],
  ['KEY_CARDINAL', 'CARDINAL'], ['CARDINAL', 'CARDINAL'],
  ['KEY_BSPLINE', 'BSPLINE'], ['BSPLINE', 'BSPLINE'],
  ['KEY_CATMULL_ROM', 'CATMULL_ROM'], ['CATMULL_ROM', 'CATMULL_ROM'],
]);

function assertMesh(mesh) {
  if (!(mesh instanceof Mesh)) throw new TypeError('Shape keys require a Mesh');
}

function uniqueName(mesh, requested) {
  const base = String(requested || `Key ${Math.max(1, mesh.shapeKeys.length)}`).slice(0, 63);
  let name = base, suffix = 1;
  while (mesh.shapeKeys.some(key => key.name === name)) {
    const ending = `.${String(suffix++).padStart(3, '0')}`;
    name = base.slice(0, 63 - ending.length) + ending;
  }
  return name;
}

function keyCoordinates(mesh, source = mesh.verts) {
  return new Map([...mesh.verts.keys()].map(id => [id, new Float64Array(source.get(id) ?? mesh.verts.get(id))]));
}

function makeBlock(mesh, name, coordinates, fields = {}) {
  return {
    name: uniqueName(mesh, name),
    coordinates: keyCoordinates(mesh, coordinates),
    value: fields.value ?? 1,
    slider_min: fields.slider_min ?? 0,
    slider_max: fields.slider_max ?? 1,
    relative_key: fields.relative_key ?? mesh.shapeKeys[0]?.name ?? name,
    vertex_group: fields.vertex_group ?? '',
    mute: Boolean(fields.mute ?? false),
    interpolation: fields.interpolation ?? 'KEY_LINEAR',
    frame: fields.frame ?? mesh.shapeKeys.length * 10,
  };
}

function basisIndex(mesh) {
  return mesh.shapeKeys.length ? 0 : -1;
}

function relativeBlock(mesh, key) {
  return mesh.shapeKeys.find(candidate => candidate.name === key.relative_key) ?? mesh.shapeKeys[basisIndex(mesh)];
}

function linearPoint(a, b, t) { return a.map((value, axis) => value + (b[axis] - value) * t); }

function cubicWeights(t, mode) {
  const t2 = t * t, t3 = t2 * t;
  if (mode === 'CARDINAL') {
    // Blender's KEY_CARDINAL basis uses its 0.71 cardinal tension weights.
    return [1.42 * t2 - 0.71 * t3 - 0.71 * t,
      1 + 1.29 * t3 - 2.29 * t2,
      0.71 * t + 1.58 * t2 - 1.29 * t3,
      0.71 * t3 - 0.71 * t2];
  }
  if (mode === 'CATMULL_ROM') {
    return [0.5 * (-t + 2 * t2 - t3), 0.5 * (2 - 5 * t2 + 3 * t3),
      0.5 * (t + 4 * t2 - 3 * t3), 0.5 * (-t2 + t3)];
  }
  return [(1 - t) ** 3 / 6, (3 * t3 - 6 * t2 + 4) / 6,
    (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6];
}

function cubicPoint(keys, index, t, mode, vertex) {
  const p0 = keys[Math.max(0, index - 1)].coordinates.get(vertex);
  const p1 = keys[index].coordinates.get(vertex);
  const p2 = keys[index + 1].coordinates.get(vertex);
  const p3 = keys[Math.min(keys.length - 1, index + 2)].coordinates.get(vertex);
  const weights = cubicWeights(t, mode);
  return [0, 1, 2].map(axis => p0[axis] * weights[0] + p1[axis] * weights[1] +
    p2[axis] * weights[2] + p3[axis] * weights[3]);
}

function absolutePoint(mesh, vertex, evalTime) {
  const keys = mesh.shapeKeys.filter(key => !key.mute).slice().sort((a, b) => a.frame - b.frame);
  if (!keys.length) return mesh.verts.get(vertex);
  if (keys.length === 1) return keys[0].coordinates.get(vertex);
  const time = Math.max(keys[0].frame, Math.min(evalTime, keys.at(-1).frame));
  let index = keys.findIndex((key, i) => i + 1 < keys.length && time <= keys[i + 1].frame);
  if (index < 0) index = keys.length - 2;
  const left = keys[index], right = keys[index + 1];
  const t = (time - left.frame) / (right.frame - left.frame);
  const mode = INTERPOLATION.get(left.interpolation) ?? 'LINEAR';
  return mode === 'LINEAR' ? linearPoint(left.coordinates.get(vertex), right.coordinates.get(vertex), t)
    : cubicPoint(keys, index, t, mode, vertex);
}

/** Return a copied mesh with its shape key mix written to vertex positions. */
export function evaluateShapeKeys(mesh, { eval_time = mesh.shapeEvalTime } = {}) {
  assertMesh(mesh);
  const result = mesh.copy();
  if (!result.shapeKeys.length) return result;
  if (!result.useRelative) {
    for (const vertex of result.verts.keys()) result.verts.set(vertex,
      new Float64Array(absolutePoint(result, vertex, eval_time)));
    return result;
  }
  const basis = result.shapeKeys[basisIndex(result)];
  for (const [vertex] of result.verts) {
    const base = basis.coordinates.get(vertex) ?? result.verts.get(vertex);
    const point = Array.from(base);
    for (const key of result.shapeKeys.slice(1)) {
      if (key.mute || !key.value) continue;
      const relative = relativeBlock(result, key);
      if (!relative) continue;
      const from = relative.coordinates.get(vertex) ?? base;
      const to = key.coordinates.get(vertex) ?? base;
      const groupWeight = key.vertex_group ? result.vertexGroupWeight(vertex, key.vertex_group) : 1;
      const weight = Math.max(key.slider_min, Math.min(key.value, key.slider_max)) * groupWeight;
      for (let axis = 0; axis < 3; axis++) point[axis] += (to[axis] - from[axis]) * weight;
    }
    result.verts.set(vertex, new Float64Array(point));
  }
  return result;
}

/** Morph weights which reproduce the current absolute-key evaluation. */
export function absoluteShapeWeights(mesh, evalTime = mesh.shapeEvalTime) {
  assertMesh(mesh);
  if (mesh.useRelative) return mesh.shapeKeys.slice(1).map(key =>
    Math.max(key.slider_min, Math.min(key.value, key.slider_max)));
  const keys = mesh.shapeKeys.filter(key => !key.mute).slice().sort((a, b) => a.frame - b.frame);
  const weights = new Map(mesh.shapeKeys.map(key => [key.name, 0]));
  if (!keys.length) return mesh.shapeKeys.slice(1).map(() => 0);
  if (keys.length === 1) weights.set(keys[0].name, 1);
  else {
    const time = Math.max(keys[0].frame, Math.min(evalTime, keys.at(-1).frame));
    let index = keys.findIndex((key, i) => i + 1 < keys.length && time <= keys[i + 1].frame);
    if (index < 0) index = keys.length - 2;
    const left = keys[index], right = keys[index + 1];
    const t = (time - left.frame) / (right.frame - left.frame);
    const mode = INTERPOLATION.get(left.interpolation) ?? 'LINEAR';
    if (mode === 'LINEAR') {
      weights.set(left.name, (weights.get(left.name) ?? 0) + 1 - t);
      weights.set(right.name, (weights.get(right.name) ?? 0) + t);
    } else {
      const controls = [keys[Math.max(0, index - 1)], left, right, keys[Math.min(keys.length - 1, index + 2)]];
      cubicWeights(t, mode).forEach((value, control) => {
        const name = controls[control].name;
        weights.set(name, (weights.get(name) ?? 0) + value);
      });
    }
  }
  return mesh.shapeKeys.slice(1).map(key => weights.get(key.name) ?? 0);
}

/** Blender's first shape_key_add creates only Basis; later calls add a block. */
export function shapeKeyAdd(mesh, { name, from_mix = false } = {}) {
  assertMesh(mesh);
  const result = mesh.copy();
  const source = from_mix ? evaluateShapeKeys(result).verts : result.verts;
  if (!result.shapeKeys.length) {
    const basis = makeBlock(result, name || 'Basis', source, { relative_key: name || 'Basis' });
    result.shapeKeys.push(basis);
    result.activeShapeKeyIndex = 0;
    return result;
  }
  const defaultName = name || `Key ${Math.max(1, result.shapeKeys.length)}`;
  const key = makeBlock(result, defaultName, source, { relative_key: result.shapeKeys[0].name });
  result.shapeKeys.push(key);
  result.activeShapeKeyIndex = result.shapeKeys.length - 1;
  return result;
}

export function shapeKeyRemove(mesh, { all = false, apply_mix = false } = {}) {
  assertMesh(mesh);
  const result = mesh.copy();
  if (!result.shapeKeys.length) return result;
  if (all && apply_mix) {
    const mixed = evaluateShapeKeys(result).verts;
    for (const [id, point] of mixed) result.verts.set(id, new Float64Array(point));
    result.shapeKeys = [];
    result.activeShapeKeyIndex = 0;
    return result;
  }
  if (all) {
    const basis = result.shapeKeys[0];
    for (const [id, point] of basis.coordinates) result.verts.set(id, new Float64Array(point));
    result.shapeKeys = [];
    result.activeShapeKeyIndex = 0;
    return result;
  }
  const index = Math.min(result.activeShapeKeyIndex, result.shapeKeys.length - 1);
  const [removed] = result.shapeKeys.splice(index, 1);
  if (index === 0 && result.shapeKeys.length) {
    const nextBasis = result.shapeKeys[0];
    for (const [id, point] of nextBasis.coordinates) result.verts.set(id, new Float64Array(point));
    for (const key of result.shapeKeys) if (key.relative_key === removed.name) key.relative_key = nextBasis.name;
    nextBasis.relative_key = nextBasis.name;
  } else {
    for (const key of result.shapeKeys) if (key.relative_key === removed.name) key.relative_key = result.shapeKeys[0].name;
  }
  result.activeShapeKeyIndex = Math.max(0, Math.min(index, result.shapeKeys.length - 1));
  return result;
}

export function shapeKeyMove(mesh, { type = 'UP' } = {}) {
  assertMesh(mesh);
  if (!['UP', 'DOWN', 'TOP', 'BOTTOM'].includes(type)) throw new RangeError('Invalid shape key move type');
  const result = mesh.copy();
  const index = result.activeShapeKeyIndex;
  const target = type === 'TOP' ? 1 : type === 'BOTTOM' ? result.shapeKeys.length - 1
    : index + (type === 'UP' ? -1 : 1);
  // Basis stays at zero; Blender's move operator also cancels a move onto the
  // final slot (BOTTOM and the last DOWN step are not accepted by the editor).
  if (type === 'BOTTOM' || index <= 0 || target <= 0 || target >= result.shapeKeys.length - 1) return result;
  [result.shapeKeys[index], result.shapeKeys[target]] = [result.shapeKeys[target], result.shapeKeys[index]];
  result.activeShapeKeyIndex = target;
  return result;
}

export function shapeKeyClear(mesh) {
  assertMesh(mesh);
  const result = mesh.copy();
  for (const key of result.shapeKeys) key.value = 0;
  return result;
}

export function shapeKeyRetime(mesh) {
  assertMesh(mesh);
  // Blender stores absolute-key timing in an animation curve for eval_time;
  // this mesh model has no animation action, so its operator is a no-op too.
  return mesh.copy();
}

function activeKey(mesh) {
  const key = mesh.shapeKeys[mesh.activeShapeKeyIndex];
  if (!key) throw new RangeError('No active shape key');
  return key;
}

function selectedVertices(mesh) {
  return [...mesh.selection.verts];
}

export function blendFromShape(mesh, { shape, blend = 1, add = true } = {}) {
  assertMesh(mesh);
  if (!Number.isFinite(blend) || typeof add !== 'boolean') throw new RangeError('Invalid blend-from-shape settings');
  const result = mesh.copy();
  const target = result.shapeKeys.find(key => key.name === shape);
  if (!target) throw new RangeError('Unknown shape key ' + shape);
  const active = activeKey(result);
  const basis = result.shapeKeys[0];
  for (const vertex of selectedVertices(result)) {
    const current = active.coordinates.get(vertex), targetPoint = target.coordinates.get(vertex);
    const basePoint = basis.coordinates.get(vertex);
    active.coordinates.set(vertex, new Float64Array(add
      ? current.map((value, axis) => value + blend * (targetPoint[axis] - basePoint[axis]))
      : linearPoint(current, targetPoint, blend)));
  }
  if (active === result.shapeKeys[0]) for (const vertex of selectedVertices(result)) {
    result.verts.set(vertex, new Float64Array(active.coordinates.get(vertex)));
  }
  return result;
}

export function shapePropagateToAll(mesh) {
  assertMesh(mesh);
  const result = mesh.copy();
  const active = activeKey(result);
  for (const key of result.shapeKeys) {
    if (key === active) continue;
    for (const vertex of selectedVertices(result)) key.coordinates.set(vertex,
      new Float64Array(active.coordinates.get(vertex)));
  }
  if (result.shapeKeys[0] !== active) for (const vertex of selectedVertices(result)) {
    result.verts.set(vertex, new Float64Array(result.shapeKeys[0].coordinates.get(vertex)));
  }
  return result;
}

export function shapeKeyMirror(mesh, { use_topology = false } = {}) {
  assertMesh(mesh);
  if (use_topology) throw new RangeError('Topology-based shape key mirroring is not implemented');
  const result = mesh.copy();
  const active = activeKey(result), basis = result.shapeKeys[0];
  const entries = [...basis.coordinates];
  const used = new Set();
  const tolerance = 1e-5;
  for (const [id, source] of entries) {
    if (used.has(id)) continue;
    const mirrored = [-source[0], source[1], source[2]];
    let match, distance = tolerance * tolerance;
    for (const [otherId, point] of entries) {
      if (used.has(otherId) && otherId !== id) continue;
      const candidate = (point[0] - mirrored[0]) ** 2 + (point[1] - mirrored[1]) ** 2 + (point[2] - mirrored[2]) ** 2;
      if (candidate <= distance) { distance = candidate; match = otherId; }
    }
    if (match === undefined) continue;
    const a = active.coordinates.get(id), b = active.coordinates.get(match);
    if (match === id) {
      used.add(id);
      continue;
    }
    active.coordinates.set(id, new Float64Array([-b[0], b[1], b[2]]));
    active.coordinates.set(match, new Float64Array([-a[0], a[1], a[2]]));
    used.add(id); used.add(match);
  }
  if (active === basis) for (const [id, point] of active.coordinates) result.verts.set(id, new Float64Array(point));
  return result;
}

/** Run a mesh edit against the active block, then restore the Basis geometry. */
export function editActiveShape(mesh, edit) {
  assertMesh(mesh);
  if (!mesh.shapeKeys.length) return edit(mesh.copy());
  const before = mesh.copy();
  const activeIndex = before.activeShapeKeyIndex;
  const active = before.shapeKeys[activeIndex];
  for (const [id, point] of active.coordinates) before.verts.set(id, new Float64Array(point));
  const result = edit(before);
  if (result.verts.size !== mesh.verts.size || [...mesh.verts.keys()].some(id => !result.verts.has(id))) {
    throw new RangeError('Topology-changing edits are not supported with shape keys');
  }
  const next = result.shapeKeys[activeIndex];
  for (const [id, point] of result.verts) next.coordinates.set(id, new Float64Array(point));
  if (activeIndex === 0) {
    for (const [id, point] of result.verts) result.shapeKeys[0].coordinates.set(id, new Float64Array(point));
  } else {
    for (const [id, point] of mesh.verts) result.verts.set(id, new Float64Array(point));
  }
  return result;
}

/** Add a key from a modifier result while retaining the input mesh topology. */
export function shapeKeyFromCoordinates(mesh, coordinates, name) {
  assertMesh(mesh);
  if (coordinates.size !== mesh.verts.size || [...mesh.verts.keys()].some(id => !coordinates.has(id))) {
    throw new RangeError('A modifier shape key must preserve vertex topology');
  }
  let result = mesh.copy();
  if (!result.shapeKeys.length) {
    result.shapeKeys.push(makeBlock(result, 'Basis', result.verts, { value: 0, relative_key: 'Basis' }));
    result.activeShapeKeyIndex = 0;
  }
  const key = makeBlock(result, name || 'Key', coordinates,
    { value: 0, relative_key: result.shapeKeys[0].name });
  result.shapeKeys.push(key);
  result.activeShapeKeyIndex = result.shapeKeys.length - 1;
  return result;
}
