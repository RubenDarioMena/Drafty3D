const kinds = ['verts', 'edges', 'faces'];
// Two 26-bit nonnegative vertex IDs fit exactly in a JavaScript Number. Keep
// arbitrary integer IDs correct with the string key used by older meshes.
const EDGE_KEY_BITS = 26;
const EDGE_KEY_LIMIT = 2 ** EDGE_KEY_BITS;
const key = (a, b) => {
  const low = Math.min(a, b), high = Math.max(a, b);
  return Number.isSafeInteger(low) && Number.isSafeInteger(high) && low >= 0 && high < EDGE_KEY_LIMIT
    ? low * EDGE_KEY_LIMIT + high : `${low},${high}`;
};
export const edgeKey = key;
const reservedPositions = new WeakMap();

// Blender XYZ Euler rotation applies X first, then Y, then Z.
function coordinates({ location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] }, inverse) {
  if (inverse && scale.includes(0)) throw new RangeError('Cannot invert zero scale');
  const angles = rotation.map(degrees => degrees * Math.PI / 180 * (inverse ? -1 : 1));
  const cos = angles.map(Math.cos);
  const sin = angles.map(Math.sin);
  const axes = inverse ? [2, 1, 0] : [0, 1, 2];
  return point => {
    const p = point.length === 3
      ? inverse ? [point[0] - location[0], point[1] - location[1], point[2] - location[2]]
        : [point[0] * scale[0], point[1] * scale[1], point[2] * scale[2]]
      : Array.from(point, (v, i) => inverse ? v - location[i] : v * scale[i]);
    for (const axis of axes) {
      const a = (axis + 1) % 3;
      const b = (axis + 2) % 3;
      const first = p[a], second = p[b];
      p[a] = cos[axis] * first - sin[axis] * second;
      p[b] = sin[axis] * first + cos[axis] * second;
    }
    for (let i = 0; i < p.length; i++) p[i] = inverse ? p[i] / scale[i] : p[i] + location[i];
    return p;
  };
}

export class Mesh {
  constructor({ vertexCapacity = 0, connectivity = 'full' } = {}) {
    if (vertexCapacity) reservedPositions.set(this, new Float64Array(vertexCapacity * 3));
    this._connectivity = connectivity;
    for (const kind of kinds) this[kind] = new Map();
    this.nextId = { verts: 0, edges: 0, faces: 0 };
    // Maps indices in the imported snapshot to stable IDs.
    this.indexMap = { verts: [], edges: [], faces: [] };
    this.vertexEdges = new Map();
    this.edgeFaces = new Map();
    this.edgeIds = new Map();
    this.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
    // UV values belong to face corners (loops), not vertices.  This preserves
    // discontinuities at seams while keeping ordinary topology indexed.
    this.uvLayers = new Map();
    this.activeUVLayer = null;
    // Values are normalized linear RGBA. POINT values are keyed by vertex ID;
    // CORNER values are per-face loop arrays. dataType retains Blender storage.
    this.colorAttributes = new Map();
    this.activeColorAttribute = null;
    this.renderColorAttribute = null;
    // UV editor selection and pins are per face corner, independent of mesh
    // element selection. These maps refer to the active UV layer.
    this.uvSelection = new Map();
    this.uvEdgeSelection = new Map();
    this.uvFaceSelection = new Set();
    this.uvFaceSelectionExplicit = false;
    this.uvPins = new Map();
    this.uvSelectionExplicit = false;
    this.uvEdgeSelectionExplicit = false;
    this.uvPinsExplicit = false;
    this.seams = new Set();
    this.sharpEdges = new Set();
    this.hidden = { verts: new Set(), edges: new Set(), faces: new Set() };
    this.uvHidden = new Map();
    this.edgeCreases = new Map();
    this.edgeBevelWeights = new Map();
    this.vertexCreases = new Map();
    this.faceStrengths = new Map();
    this.skinVertices = new Map();
    this.attributes = new Map();
    // Blender's sharp_face attribute is the inverse of polygon.use_smooth.
    // Only smooth faces are stored so the default remains Blender's flat face.
    this.smoothFaces = new Set();
    // Blender's INT16_2D custom_normal attribute, keyed by face and loop.
    // Each loop stores the two angular coordinates in its corner fan space.
    this.customNormals = new Map();
    // Optional original polygon ordering for deterministic Blender fan spaces
    // when a fixture stores polygons in a geometry-sorted order.
    this.normalSpaceFaceOrder = new Map();
    this.activeElement = null;
    // Vertex groups are object data: names and ordering live on the mesh,
    // while sparse maps on each vertex contain its assigned memberships.
    this.vertexGroups = [];
    this.activeVertexGroupIndex = 0;
    this.vertexWeights = new Map();
    // Blender polygon.material_index, keyed by stable face ID. The default slot is zero.
    this.materialIndices = new Map();
    this.materialIndicesExplicit = false;
    this.materialSlots = [];
    // Shape key coordinates are stored by stable vertex ID, just like the
    // vertex groups and other point-domain data.  The first block is Basis.
    this.shapeKeys = [];
    this.useRelative = true;
    this.activeShapeKeyIndex = 0;
    this.shapeEvalTime = 0;
  }

  get keyBlocks() { return this.shapeKeys; }
  get use_relative() { return this.useRelative; }
  set use_relative(value) { this.useRelative = Boolean(value); }
  get active_shape_key_index() { return this.activeShapeKeyIndex; }
  set active_shape_key_index(value) { this.activeShapeKeyIndex = value; }
  get eval_time() { return this.shapeEvalTime; }
  set eval_time(value) { this.shapeEvalTime = value; }

  addVert(point) {
    if (point.length !== 3 || !point.every(Number.isFinite)) throw new RangeError('Invalid vertex');
    const id = this.nextId.verts++;
    const positions = reservedPositions.get(this);
    const offset = id * 3;
    if (positions && offset < positions.length) {
      positions.set(point, offset);
      this.verts.set(id, positions.subarray(offset, offset + 3));
    } else this.verts.set(id, new Float64Array(point));
    if (this._connectivity === 'full') this.vertexEdges.set(id, new Set());
    for (const shapeKey of this.shapeKeys) shapeKey.coordinates.set(id, new Float64Array(point));
    return id;
  }

  addVertexGroup(name = 'Group') {
    if (typeof name !== 'string' || !name.trim()) throw new RangeError('Invalid vertex group name');
    const base = name.slice(0, 63);
    let unique = base;
    let suffix = 1;
    while (this.vertexGroups.includes(unique)) {
      const ending = '.' + String(suffix++).padStart(3, '0');
      unique = base.slice(0, 63 - ending.length) + ending;
    }
    this.vertexGroups.push(unique);
    this.activeVertexGroupIndex = this.vertexGroups.length - 1;
    return this.activeVertexGroupIndex;
  }

  removeVertexGroup(index = this.activeVertexGroupIndex) {
    if (!Number.isInteger(index) || index < 0 || index >= this.vertexGroups.length) throw new RangeError('Unknown vertex group');
    const [name] = this.vertexGroups.splice(index, 1);
    for (const weights of this.vertexWeights.values()) weights.delete(name);
    this.activeVertexGroupIndex = this.vertexGroups.length
      ? Math.min(this.activeVertexGroupIndex > index ? this.activeVertexGroupIndex - 1 : this.activeVertexGroupIndex, this.vertexGroups.length - 1)
      : 0;
    return name;
  }

  setVertexGroupWeight(vertex, group, weight) {
    if (!this.verts.has(vertex)) throw new RangeError('Unknown vertex');
    const name = Number.isInteger(group) ? this.vertexGroups[group] : group;
    if (!this.vertexGroups.includes(name)) throw new RangeError('Unknown vertex group');
    if (!Number.isFinite(weight) || weight < 0 || weight > 1) throw new RangeError('Vertex group weights must be between 0 and 1');
    let weights = this.vertexWeights.get(vertex);
    if (!weights) this.vertexWeights.set(vertex, weights = new Map());
    const stored = Math.fround(weight);
    weights.set(name, stored);
  }

  removeVertexGroupWeight(vertex, group) {
    const name = Number.isInteger(group) ? this.vertexGroups[group] : group;
    if (!this.verts.has(vertex)) throw new RangeError('Unknown vertex');
    if (!this.vertexGroups.includes(name)) throw new RangeError('Unknown vertex group');
    this.vertexWeights.get(vertex)?.delete(name);
  }

  vertexGroupWeight(vertex, group) {
    const name = Number.isInteger(group) ? this.vertexGroups[group] : group;
    return this.vertexWeights.get(vertex)?.get(name) ?? 0;
  }

  addEdge(a, b) {
    if (!this.verts.has(a) || !this.verts.has(b) || a === b) throw new RangeError('Invalid endpoints');
    return this._addEdge(a, b);
  }

  _addEdge(a, b) {
    const pair = key(a, b);
    const existing = this.edgeIds.get(pair);
    if (existing !== undefined) return existing;
    const id = this.nextId.edges++;
    this.edges.set(id, [a, b]);
    this.edgeIds.set(pair, id);
    if (this._connectivity === 'full') {
      this.edgeFaces.set(id, new Set());
      this.vertexEdges.get(a).add(id);
      this.vertexEdges.get(b).add(id);
    }
    return id;
  }

  addFace(cycle, materialIndex = 0, sourceFace = undefined) {
    return this._addFace(cycle, materialIndex, sourceFace, false, true);
  }

  addFaceOwned(cycle, materialIndex = 0, sourceFace = undefined) {
    return this._addFace(cycle, materialIndex, sourceFace, true, true);
  }

  addFaceGenerated(cycle, materialIndex = 0, sourceFace = undefined) {
    return this._addFace(cycle, materialIndex, sourceFace, true, false);
  }

  _addFace(cycle, materialIndex, sourceFace, takeOwnership, validateCycle) {
    if (cycle.length < 3) throw new RangeError('Invalid face cycle');
    if (validateCycle && cycle.length <= 8) {
      for (let i = 0; i < cycle.length; i++) {
        if (!this.verts.has(cycle[i])) throw new RangeError('Invalid face cycle');
        for (let j = 0; j < i; j++) if (cycle[i] === cycle[j]) throw new RangeError('Invalid face cycle');
      }
    } else if (validateCycle) {
      const unique = new Set();
      for (const vertex of cycle) {
        if (!this.verts.has(vertex) || unique.has(vertex)) throw new RangeError('Invalid face cycle');
        unique.add(vertex);
      }
    }
    if (!Number.isInteger(materialIndex) || materialIndex < 0) throw new RangeError('Invalid face material index');
    const id = this.nextId.faces++;
    const storedCycle = takeOwnership && Array.isArray(cycle) ? cycle : Array.from(cycle);
    this.faces.set(id, storedCycle);
    if (materialIndex || this.materialIndicesExplicit) this.materialIndices.set(id, materialIndex);
    if (this._connectivity !== 'faces') for (let i = 0; i < cycle.length; i++) {
      const edge = this._addEdge(cycle[i], cycle[(i + 1) % cycle.length]);
      if (this._connectivity === 'full') this.edgeFaces.get(edge).add(id);
    }
    if (sourceFace !== undefined && this.smoothFaces.has(sourceFace)) this.smoothFaces.add(id);
    return id;
  }

  inheritFaceAttributes(targetFace, sourceFace) {
    if (!this.faces.has(targetFace) || !this.faces.has(sourceFace)) throw new RangeError('Unknown face');
    this.setFaceSmooth(targetFace, this.smoothFaces.has(sourceFace));
  }

  setFaceSmooth(face, smooth = true) {
    if (!this.faces.has(face)) throw new RangeError('Unknown face');
    if (smooth) this.smoothFaces.add(face);
    else this.smoothFaces.delete(face);
  }

  // Remove one element at a time, from faces down to unused edges and vertices.
  removeFace(id) {
    const cycle = this.faces.get(id);
    if (!cycle) throw new RangeError('Unknown face');
    cycle.forEach((a, i) => {
      this.edgeFaces.get(this.edgeBetween(a, cycle[(i + 1) % cycle.length])).delete(id);
    });
    this.faces.delete(id);
    this.selection.faces.delete(id);
    this.smoothFaces.delete(id);
    this.customNormals.delete(id);
    this.materialIndices.delete(id);
    for (const layer of this.uvLayers.values()) layer.delete(id);
    for (const layer of this.colorAttributes.values()) {
      if (layer.domain === 'CORNER') layer.data.delete(id);
    }
    for (const layer of this.attributes.values()) if (layer.domain === 'FACE') layer.data.delete(id);
    this.uvSelection.delete(id);
    this.uvEdgeSelection.delete(id);
    this.uvPins.delete(id);
    this.uvHidden.delete(id);
    this.faceStrengths.delete(id);
    this.hidden.faces.delete(id);
  }

  copy() {
    return Object.assign(new Mesh(), structuredClone(this));
  }

  removeEdge(id) {
    if (this.edgeFaces.get(id)?.size !== 0) throw new RangeError('Expected an unused edge');
    const [a, b] = this.edges.get(id);
    this.vertexEdges.get(a).delete(id);
    this.vertexEdges.get(b).delete(id);
    this.edgeIds.delete(key(a, b));
    this.edgeFaces.delete(id);
    this.edges.delete(id);
    this.selection.edges.delete(id);
    this.seams.delete(id);
    this.sharpEdges.delete(id);
    this.edgeCreases.delete(id);
    this.edgeBevelWeights.delete(id);
    this.hidden.edges.delete(id);
    for (const layer of this.attributes.values()) if (layer.domain === 'EDGE') layer.data.delete(id);
  }

  removeVert(id) {
    if (this.vertexEdges.get(id)?.size !== 0) throw new RangeError('Expected an isolated vertex');
    this.vertexEdges.delete(id);
    this.verts.delete(id);
    this.vertexWeights.delete(id);
    for (const shapeKey of this.shapeKeys) shapeKey.coordinates.delete(id);
    this.selection.verts.delete(id);
    this.hidden.verts.delete(id);
    this.vertexCreases.delete(id);
    this.skinVertices.delete(id);
    for (const layer of this.colorAttributes.values()) {
      if (layer.domain === 'POINT') layer.data.delete(id);
    }
    for (const layer of this.attributes.values()) {
      if (layer.domain === 'POINT' || layer.domain === 'VERT') layer.data.delete(id);
    }
  }

  edgeBetween(a, b) { return this.edgeIds.get(key(a, b)); }

  facesOfEdge(id) { return this.edgeFaces.get(id); }

  edgeRing(edgeId) {
    if (!this.edges.has(edgeId)) throw new RangeError('Unknown edge');
    const ring = new Set([edgeId]);
    for (const edge of ring) {
      const faces = this.facesOfEdge(edge);
      if (faces.size > 2) continue;
      for (const face of faces) {
        const cycle = this.faces.get(face);
        if (cycle.length !== 4) continue;
        const i = cycle.findIndex((v, j) => this.edgeBetween(v, cycle[(j + 1) % 4]) === edge);
        ring.add(this.edgeBetween(cycle[(i + 2) % 4], cycle[(i + 3) % 4]));
      }
    }
    return ring;
  }

  edgeLoop(edgeId) {
    if (!this.edges.has(edgeId)) throw new RangeError('Unknown edge');
    const loop = new Set([edgeId]);
    for (const edge of loop) {
      for (const v of this.edges.get(edge)) {
        const spokes = this.vertexEdges.get(v);
        if (spokes.size !== 4 || ![...spokes].every(e => this.facesOfEdge(e).size === 2 &&
          [...this.facesOfEdge(e)].every(f => this.faces.get(f).length === 4))) continue;
        // The opposite spoke shares neither of the incoming edge's two quads.
        const opposite = [...spokes].filter(e =>
          [...this.facesOfEdge(e)].every(f => !this.facesOfEdge(edge).has(f)));
        if (opposite.length === 1) loop.add(opposite[0]);
      }
    }
    return loop;
  }
}

export function copyVertexGroupWeights(mesh, source, target) {
  copyVertexGroupWeightsTo(mesh, source, mesh, target);
}

export function interpolateVertexGroupWeights(mesh, sources, factors, target) {
  interpolateVertexGroupWeightsTo(mesh, sources, factors, mesh, target);
}

export function copyVertexGroupWeightsTo(sourceMesh, source, targetMesh, target) {
  const original = sourceMesh.vertexWeights.get(source);
  if (!sourceMesh.verts.has(source) || !targetMesh.verts.has(target)) throw new RangeError('Unknown vertex group data');
  if (!original) {
    for (const name of targetMesh.vertexGroups) targetMesh.removeVertexGroupWeight(target, name);
    return;
  }
  for (const name of targetMesh.vertexGroups) {
    if (original.has(name)) targetMesh.setVertexGroupWeight(target, name, original.get(name));
    else targetMesh.removeVertexGroupWeight(target, name);
  }
}

export function interpolateVertexGroupWeightsTo(sourceMesh, sources, factors, targetMesh, target) {
  if (sources.length !== factors.length || !sources.length || factors.some(value => !Number.isFinite(value))) {
    throw new RangeError('Invalid vertex weight interpolation');
  }
  const total = factors.reduce((sum, value) => sum + value, 0);
  if (!total) return;
  if (!targetMesh.verts.has(target)) throw new RangeError('Unknown interpolation target vertex');
  for (const name of targetMesh.vertexGroups) {
    const weight = sources.reduce((sum, source, index) => sum + sourceMesh.vertexGroupWeight(source, name) * factors[index], 0) / total;
    const hasMembership = sources.some(source => sourceMesh.vertexWeights.get(source)?.has(name));
    if (hasMembership) targetMesh.setVertexGroupWeight(target, name, Math.max(0, Math.min(1, weight)));
    else targetMesh.removeVertexGroupWeight(target, name);
  }
}

export function averageVertexGroupWeights(mesh, sources, target) {
  if (!sources.length) return;
  for (const name of mesh.vertexGroups) {
    const weight = sources.reduce((sum, source) => sum + mesh.vertexGroupWeight(source, name), 0) / sources.length;
    const hasMembership = sources.some(source => mesh.vertexWeights.get(source)?.has(name));
    if (hasMembership) mesh.setVertexGroupWeight(target, name, Math.max(0, Math.min(1, weight)));
    else mesh.removeVertexGroupWeight(target, name);
  }
}

export function fromEdit(edit, transform = {}, { displayOnly = false } = {}) {
  const shapeKeys = edit.shapeKeys ?? edit.shape_keys ?? edit.keyBlocks ?? [];
  // A flat display without modifiers needs face cycles and UVs. Smooth fans,
  // decoded custom normals and shape key evaluation need a complete mesh.
  const facesOnly = displayOnly && (shapeKeys.length === 0 || shapeKeys.size === 0) &&
    !edit.smoothFaces?.some(Boolean) && !edit.customNormalData && !edit.customNormals && !edit.cornerNormals;
  const mesh = new Mesh({ vertexCapacity: edit.verts.length, connectivity: facesOnly ? 'faces' : 'full' });
  mesh.object = edit.object;
  mesh.transform = transform;
  mesh.materialSlots = structuredClone(edit.materialSlots ?? []);
  mesh.materialIndicesExplicit = edit.materialIndices !== undefined;
  const local = coordinates(transform, true);
  for (const point of edit.verts) mesh.indexMap.verts.push(mesh.addVert(local(point)));
  for (const [a, b] of edit.edges) {
    const start = mesh.indexMap.verts[a], end = mesh.indexMap.verts[b];
    if (!facesOnly) mesh.indexMap.edges.push(mesh.addEdge(start, end));
    else if (start === undefined || end === undefined || start === end) throw new RangeError('Invalid endpoints');
  }
  for (const face of edit.faces) {
    const faceIndex = mesh.indexMap.faces.length;
    const id = mesh.addFaceOwned(face.map(i => mesh.indexMap.verts[i]), edit.materialIndices?.[faceIndex] ?? 0);
    mesh.indexMap.faces.push(id);
    if (edit.smoothFaces?.[faceIndex]) mesh.smoothFaces.add(id);
  }
  const faceIds = mesh.indexMap.faces;
  const copyUV = facesOnly ? uv => uv : uv => uv.map(point => Array.from(point));
  const layerEntries = edit.uvLayers instanceof Map ? edit.uvLayers.entries()
    : Object.entries(edit.uvLayers ?? {});
  for (const [name, source] of layerEntries) {
    const layer = new Map();
    if (source instanceof Map) {
      for (const [face, uv] of source) {
        const id = faceIds[face] ?? (mesh.faces.has(face) ? face : undefined);
        if (id !== undefined) layer.set(id, copyUV(uv));
      }
    } else {
      source?.forEach?.((uv, face) => {
        if (uv) layer.set(faceIds[face], copyUV(uv));
      });
    }
    mesh.uvLayers.set(name, layer);
  }
  if (edit.uv && !mesh.uvLayers.has('UVMap')) {
    const layer = new Map();
    edit.uv.forEach((uv, face) => { if (uv) layer.set(faceIds[face], copyUV(uv)); });
    mesh.uvLayers.set('UVMap', layer);
  }
  mesh.activeUVLayer = edit.activeUVLayer ?? edit.activeUV ??
    (mesh.uvLayers.has('UVMap') ? 'UVMap' : mesh.uvLayers.keys().next().value ?? null);
  if (facesOnly) return mesh;

  if (edit.skinVertices) mesh.skinVertices = new Map(mesh.indexMap.verts.map((id, i) =>
    [id, structuredClone(edit.skinVertices[i] ?? { radius: [.25, .25], use_root: false, use_loose: false })]));
  const groupNames = edit.vertexGroups ?? [];
  for (const group of groupNames) {
    const name = typeof group === 'string' ? group : group?.name;
    if (typeof name !== 'string' || !name || mesh.vertexGroups.includes(name)) throw new RangeError('Invalid vertex group name');
    mesh.vertexGroups.push(name);
  }
  if (Number.isInteger(edit.activeVertexGroupIndex) && edit.activeVertexGroupIndex >= 0 &&
      edit.activeVertexGroupIndex < mesh.vertexGroups.length) mesh.activeVertexGroupIndex = edit.activeVertexGroupIndex;
  const groupWeights = edit.vertexGroupWeights ?? edit.vertexWeights ??
    (groupNames.some(group => group && typeof group === 'object')
      ? Object.fromEntries(groupNames.map(group => [group.name, group.weights ?? []])) : undefined);
  if (Array.isArray(groupWeights)) {
    groupWeights.forEach((weights, index) => {
      const vertex = mesh.indexMap.verts[index];
      if (vertex === undefined || weights == null) return;
      if (Array.isArray(weights)) {
        weights.forEach((weight, groupIndex) => {
          if (weight !== undefined && weight !== null) mesh.setVertexGroupWeight(vertex, groupIndex, weight);
        });
      } else for (const [group, weight] of Object.entries(weights)) {
        if (weight !== undefined && weight !== null) mesh.setVertexGroupWeight(vertex, group, weight);
      }
    });
  } else if (groupWeights && typeof groupWeights === 'object') {
    for (const [name, values] of Object.entries(groupWeights)) {
      values?.forEach?.((weight, index) => {
        const vertex = mesh.indexMap.verts[index];
        if (vertex !== undefined && weight !== undefined && weight !== null) mesh.setVertexGroupWeight(vertex, name, weight);
      });
    }
  }
  if (edit.sourceFaceOrder) mesh.normalSpaceFaceOrder = new Map(faceIds.map((id, index) =>
    [id, edit.sourceFaceOrder[index] ?? index]));
  for (const [field, target, kind] of [['edgeCreases', mesh.edgeCreases, 'edges'],
    ['edgeBevelWeights', mesh.edgeBevelWeights, 'edges'], ['vertexCreases', mesh.vertexCreases, 'verts'],
    ['faceStrengths', mesh.faceStrengths, 'faces']]) {
    edit[field]?.forEach?.((value, index) => {
      if (Number.isFinite(value) && value !== 0 && mesh.indexMap[kind][index] !== undefined) {
        target.set(mesh.indexMap[kind][index], value);
      }
    });
  }
  for (const kind of kinds) for (const index of edit.hidden?.[kind] ?? []) {
    const id = mesh.indexMap[kind][index];
    if (id !== undefined) mesh.hidden[kind].add(id);
  }
  edit.uvHidden?.forEach?.((flags, index) => {
    const face = faceIds[index];
    if (face !== undefined && flags) mesh.uvHidden.set(face, Array.from(flags, Boolean));
  });
  for (const [name, source] of Object.entries(edit.attributes ?? {})) {
    const domain = source?.domain ?? 'POINT', ids = domain === 'POINT' || domain === 'VERT' ? mesh.indexMap.verts
      : domain === 'EDGE' ? mesh.indexMap.edges : domain === 'FACE' ? faceIds : faceIds;
    const data = new Map();
    source?.values?.forEach?.((value, index) => {
      if (value !== undefined && value !== null && ids[index] !== undefined) {
        data.set(ids[index], Array.isArray(value) ? value.slice() : value);
      }
    });
    mesh.attributes.set(name, { domain, dataType: source?.dataType ?? 'FLOAT', data });
  }
  edit.skinVertices?.forEach?.((value, index) => {
    const vertex = mesh.indexMap.verts[index];
    if (vertex !== undefined && value) mesh.skinVertices.set(vertex, structuredClone(value));
  });
  const colorEntries = edit.colorAttributes instanceof Map ? edit.colorAttributes.entries()
    : Object.entries(edit.colorAttributes ?? {});
  for (const [name, source] of colorEntries) {
    const domain = source?.domain;
    const dataType = source?.dataType ?? source?.type ?? 'FLOAT_COLOR';
    if (!['POINT', 'CORNER'].includes(domain)) throw new RangeError(`Invalid color attribute domain: ${domain}`);
    if (!['BYTE_COLOR', 'FLOAT_COLOR'].includes(dataType)) throw new RangeError(`Invalid color attribute type: ${dataType}`);
    const data = new Map();
    const input = source.data ?? source.values ?? [];
    const ids = domain === 'POINT' ? mesh.indexMap.verts : faceIds;
    const copyColor = color => {
      if (!color || ![3, 4].includes(color.length) || !Array.from(color).every(Number.isFinite)) {
        throw new RangeError('Invalid RGBA color attribute value');
      }
      return color.length === 3 ? [...color, 1] : Array.from(color);
    };
    const set = (index, value) => {
      const elementIds = domain === 'POINT' ? mesh.verts : mesh.faces;
      const id = ids[index] ?? (elementIds.has(index) ? index : undefined);
      if (id === undefined || value === undefined) return;
      data.set(id, domain === 'POINT' ? copyColor(value) : value.map(copyColor));
    };
    if (input instanceof Map) {
      for (const [index, value] of input) set(Number(index), value);
    } else if (Array.isArray(input)) input.forEach((value, index) => set(index, value));
    mesh.colorAttributes.set(name, { domain, dataType, data });
  }
  mesh.activeColorAttribute = edit.activeColorAttribute ?? edit.activeColor ??
    (mesh.colorAttributes.keys().next().value ?? null);
  mesh.renderColorAttribute = edit.renderColorAttribute ?? edit.defaultColorAttribute ??
    (mesh.colorAttributes.has(mesh.activeColorAttribute) ? mesh.activeColorAttribute : mesh.colorAttributes.keys().next().value ?? null);
  for (const [field, target] of [['uvSelection', mesh.uvSelection], ['uvEdgeSelection', mesh.uvEdgeSelection], ['uvPins', mesh.uvPins]]) {
    const source = edit[field];
    if (!Array.isArray(source)) continue;
    mesh[field + 'Explicit'] = true;
    source.forEach((flags, face) => {
      if (flags) target.set(faceIds[face], Array.from(flags, Boolean));
    });
  }
  if (Array.isArray(edit.uvFaceSelection)) mesh.uvFaceSelectionExplicit = true;
  edit.uvFaceSelection?.forEach?.((selected, face) => {
    if (selected && faceIds[face] !== undefined) mesh.uvFaceSelection.add(faceIds[face]);
  });
  for (const seam of edit.seams ?? []) {
    let edge;
    if (Number.isInteger(seam)) edge = mesh.indexMap.edges[seam] ?? (mesh.edges.has(seam) ? seam : undefined);
    else if (Array.isArray(seam) && seam.length === 2) {
      const [a, b] = seam.map(index => mesh.indexMap.verts[index] ?? index);
      edge = mesh.edgeBetween(a, b);
    }
    if (edge !== undefined) mesh.seams.add(edge);
  }
  for (const sharp of edit.sharpEdges ?? []) {
    let edge;
    if (Number.isInteger(sharp)) edge = mesh.indexMap.edges[sharp] ?? (mesh.edges.has(sharp) ? sharp : undefined);
    else if (Array.isArray(sharp) && sharp.length === 2) {
      const [a, b] = sharp.map(index => mesh.indexMap.verts[index] ?? index);
      edge = mesh.edgeBetween(a, b);
    }
    if (edge !== undefined) mesh.sharpEdges.add(edge);
  }
  const customNormals = edit.customNormals ?? edit.cornerNormals;
  const customNormalValues = new Map();
  if (customNormals) customNormals.forEach((normals, faceIndex) => {
    const id = faceIds[faceIndex] ?? (mesh.faces.has(faceIndex) ? faceIndex : undefined);
    if (id === undefined || !normals) return;
    const cycle = mesh.faces.get(id);
    if (normals.length !== cycle.length || normals.some(normal => !normal || normal.length !== 3 ||
      !Array.from(normal).every(Number.isFinite))) throw new RangeError('Invalid custom corner normals');
    customNormalValues.set(id, normals.map(normal => Array.from(normal)));
  });
  if (edit.customNormalData) {
    edit.customNormalData.forEach((values, faceIndex) => {
      const id = faceIds[faceIndex];
      if (id === undefined || values == null) return;
      const cycle = mesh.faces.get(id);
      if (values.length !== cycle.length || values.some(value => !value || value.length !== 2 ||
          !Array.from(value).every(Number.isInteger))) throw new RangeError('Invalid custom normal data');
      mesh.customNormals.set(id, values.map(value => new Int16Array(value)));
    });
  } else if (customNormalValues.size) setCustomNormals(mesh, customNormalValues);
  if (edit.selection) applySelection(mesh, edit.selection);
  if (edit.activeElement) {
    const domain = edit.activeElement.domain;
    const kind = { VERT: 'verts', EDGE: 'edges', FACE: 'faces', verts: 'verts', edges: 'edges', faces: 'faces' }[domain];
    const index = edit.activeElement.index;
    if (kind && Number.isInteger(index)) mesh.activeElement = { domain: kind, id: mesh.indexMap[kind][index] };
  }
  const shapeKeyEntries = shapeKeys instanceof Map ? [...shapeKeys.values()] : shapeKeys;
  const shapeKeyNames = new Set();
  for (const entry of shapeKeyEntries) {
    if (!entry || typeof entry.name !== 'string' || !entry.name || shapeKeyNames.has(entry.name)) {
      throw new RangeError('Invalid or duplicate shape key name');
    }
    shapeKeyNames.add(entry.name);
    const values = entry.coordinates ?? entry.coords ?? entry.data;
    if (!values || values.length !== mesh.indexMap.verts.length) throw new RangeError(`Shape key ${entry.name} has the wrong vertex count`);
    const coordinatesById = new Map();
    values.forEach((point, index) => {
      if (!point || point.length !== 3 || !Array.from(point).every(Number.isFinite)) throw new RangeError(`Invalid coordinates for shape key ${entry.name}`);
      coordinatesById.set(mesh.indexMap.verts[index], new Float64Array(local(point)));
    });
    mesh.shapeKeys.push({
      ...(entry.lock_shape ? { lock_shape: true } : {}),
      name: entry.name,
      coordinates: coordinatesById,
      value: entry.value ?? 0,
      slider_min: entry.slider_min ?? 0,
      slider_max: entry.slider_max ?? 1,
      relative_key: entry.relative_key ?? shapeKeyEntries[0]?.name ?? entry.name,
      vertex_group: entry.vertex_group ?? '',
      mute: Boolean(entry.mute),
      interpolation: entry.interpolation ?? 'KEY_LINEAR',
      frame: entry.frame ?? 0,
    });
  }
  mesh.useRelative = edit.use_relative ?? edit.useRelative ?? true;
  mesh.activeShapeKeyIndex = Number.isInteger(edit.active_shape_key_index ?? edit.activeShapeKeyIndex)
    ? (edit.active_shape_key_index ?? edit.activeShapeKeyIndex) : 0;
  if (mesh.activeShapeKeyIndex < 0 || mesh.activeShapeKeyIndex >= mesh.shapeKeys.length) mesh.activeShapeKeyIndex = 0;
  mesh.shapeEvalTime = edit.eval_time ?? edit.shapeEvalTime ?? 0;
  return mesh;
}

// Create a replacement/child face with the source polygon's shade flag. New
// faces intentionally receive no custom loop normals; topology edits invalidate
// those values in Blender, while surviving source faces keep theirs.
export function addFaceFrom(mesh, sourceFace, cycle, materialIndex = 0) {
  const smooth = mesh.smoothFaces?.has(sourceFace) ?? false;
  const face = mesh.addFace(cycle, materialIndex);
  if (smooth) mesh.smoothFaces.add(face);
  return face;
}

export function applySelection(mesh, selection, indexMap = mesh.indexMap) {
  mesh.selection = Object.fromEntries(kinds.map(kind => [kind, new Set(selection[kind].map(i => {
    const id = indexMap[kind][i];
    if (!mesh[kind].has(id)) throw new RangeError('Unknown ' + kind + ' index ' + i);
    return id;
  }))]));
  mesh.activeElement = null;
  if (selection.activeElement) {
    const kind = { VERT: 'verts', EDGE: 'edges', FACE: 'faces', verts: 'verts', edges: 'edges', faces: 'faces' }[selection.activeElement.domain];
    const id = kind && indexMap[kind][selection.activeElement.index];
    mesh.activeElement = id === undefined ? null : { domain: kind, id };
  }
}

export function toEdit(mesh, transform = mesh.transform ?? {}) {
  const world = coordinates(transform, false);
  const dense = {};
  const selection = {};
  for (const kind of kinds) {
    dense[kind] = new Map(Array.from(mesh[kind].keys(), (id, i) => [id, i]));
    selection[kind] = Array.from(mesh.selection[kind], id => dense[kind].get(id));
  }
  const indices = cycle => cycle.map(id => dense.verts.get(id));
  const faces = Array.from(mesh.faces.values(), indices);
  const faceIds = [...mesh.faces.keys()];
  const smoothFaces = faceIds.map(id => Boolean(mesh.smoothFaces?.has(id)));
  const decodedCustom = cornerNormals(mesh);
  const customNormals = faceIds.map(id => mesh.customNormals?.has(id)
    ? decodedCustom.get(id).map(normal => Array.from(normal)) : undefined);
  const customNormalData = faceIds.map(id => mesh.customNormals?.has(id)
    ? mesh.customNormals.get(id).map(value => Array.from(value)) : undefined);
  const materialIndices = faceIds.map(id => mesh.materialIndices?.get(id) ?? 0);
  const uvLayers = {};
  for (const [name, layer] of mesh.uvLayers ?? []) {
    uvLayers[name] = faces.map((_, i) => {
      const uv = layer.get(faceIds[i]);
      return uv?.map(point => Array.from(point));
    });
  }
  const activeUV = mesh.uvLayers?.get(mesh.activeUVLayer);
  const uv = activeUV ? faces.map((_, i) => {
    const values = activeUV.get(faceIds[i]);
    return values?.map(point => Array.from(point));
  }) : undefined;
  const colorAttributes = {};
  for (const [name, layer] of mesh.colorAttributes ?? []) {
    const ids = layer.domain === 'POINT' ? [...mesh.verts.keys()] : faceIds;
    colorAttributes[name] = { domain: layer.domain, dataType: layer.dataType,
      values: ids.map(id => {
        const value = layer.data.get(id);
        return layer.domain === 'POINT' ? value?.slice() : value?.map(color => color.slice());
      }) };
  }
  const hasUVSelection = mesh.uvSelectionExplicit || Boolean(mesh.uvSelection?.size);
  const hasUVEdgeSelection = mesh.uvEdgeSelectionExplicit || Boolean(mesh.uvEdgeSelection?.size);
  const hasUVPins = mesh.uvPinsExplicit || Boolean(mesh.uvPins?.size);
  const uvFlags = (map, id, cycle) => cycle.map((_, i) => Boolean(map?.get(id)?.[i]));
  const seams = Array.from(mesh.seams ?? [], id => {
    const edge = mesh.edges.get(id);
    return edge?.map(vertex => dense.verts.get(vertex));
  }).filter(Boolean);
  const sharpEdges = Array.from(mesh.sharpEdges ?? [], id => {
    const edge = mesh.edges.get(id);
    return edge?.map(vertex => dense.verts.get(vertex));
  }).filter(Boolean);
  const domainData = (map, kind) => Array.from(mesh[kind].keys(), id => map.get(id) ?? 0);
  const hidden = Object.fromEntries(kinds.map(kind => [kind, [...mesh.hidden[kind]]
    .map(id => dense[kind].get(id)).filter(index => index !== undefined)]));
  const uvHidden = faceIds.map((id, index) => {
    const cycle = faces[index];
    return mesh.uvHidden?.get(id)?.map(Boolean) ?? Array(cycle.length).fill(false);
  });
  const attributes = Object.fromEntries([...(mesh.attributes ?? [])].map(([name, attribute]) => {
    const ids = ['POINT', 'VERT'].includes(attribute.domain) ? [...mesh.verts.keys()]
      : attribute.domain === 'EDGE' ? [...mesh.edges.keys()] : [...mesh.faces.keys()];
    return [name, { domain: attribute.domain, dataType: attribute.dataType,
      values: ids.map(id => attribute.data.get(id) ?? null) }];
  }));
  const activeElement = mesh.activeElement && dense[mesh.activeElement.domain]?.has(mesh.activeElement.id)
    ? { domain: mesh.activeElement.domain, index: dense[mesh.activeElement.domain].get(mesh.activeElement.id) } : undefined;
  const shapeKeys = (mesh.shapeKeys ?? []).map(shapeKey => ({
    ...(shapeKey.lock_shape ? { lock_shape: true } : {}),
    name: shapeKey.name,
    coordinates: [...mesh.verts.keys()].map(id => world(shapeKey.coordinates.get(id) ?? mesh.verts.get(id))),
    value: shapeKey.value,
    slider_min: shapeKey.slider_min,
    slider_max: shapeKey.slider_max,
    relative_key: shapeKey.relative_key,
    vertex_group: shapeKey.vertex_group,
    mute: shapeKey.mute,
    interpolation: shapeKey.interpolation,
    frame: shapeKey.frame,
  }));
  return { object: mesh.object, verts: Array.from(mesh.verts.values(), world),
    edges: Array.from(mesh.edges.values(), indices), faces, selection,
    ...(mesh.skinVertices?.size ? { skinVertices: [...mesh.verts.keys()].map(id => structuredClone(mesh.skinVertices.get(id))) } : {}),
    vertexGroups: [...(mesh.vertexGroups ?? [])],
    activeVertexGroupIndex: mesh.activeVertexGroupIndex ?? 0,
    vertexGroupWeights: Array.from(mesh.verts.keys(), id => Object.fromEntries(
      [...(mesh.vertexWeights.get(id) ?? new Map())])),
    ...(mesh.materialIndicesExplicit || mesh.materialIndices?.size ? { materialIndices } : {}),
    ...(mesh.materialSlots?.length ? { materialSlots: structuredClone(mesh.materialSlots) } : {}),
    ...(shapeKeys.length ? { shapeKeys, use_relative: mesh.useRelative,
      active_shape_key_index: mesh.activeShapeKeyIndex, eval_time: mesh.shapeEvalTime } : {}),
    ...(Object.keys(uvLayers).length ? { uvLayers, activeUVLayer: mesh.activeUVLayer, uv } : {}),
    ...(Object.keys(colorAttributes).length ? { colorAttributes,
      activeColorAttribute: mesh.activeColorAttribute, renderColorAttribute: mesh.renderColorAttribute } : {}),
    ...(hasUVSelection ? { uvSelection: faceIds.map((id, i) => uvFlags(mesh.uvSelection, id, faces[i])) } : {}),
    ...(hasUVEdgeSelection ? { uvEdgeSelection: faceIds.map((id, i) => uvFlags(mesh.uvEdgeSelection, id, faces[i])) } : {}),
    ...(mesh.uvFaceSelectionExplicit || mesh.uvFaceSelection?.size
      ? { uvFaceSelection: faceIds.map(id => mesh.uvFaceSelection.has(id)) } : {}),
    ...(hasUVPins ? { uvPins: faceIds.map((id, i) => uvFlags(mesh.uvPins, id, faces[i])) } : {}),
    ...(seams.length ? { seams } : {}), ...(sharpEdges.length ? { sharpEdges } : {}),
    ...(Object.values(hidden).some(values => values.length) ? { hidden } : {}),
    ...(uvHidden.some(flags => flags.some(Boolean)) ? { uvHidden } : {}),
    ...(mesh.edgeCreases.size ? { edgeCreases: domainData(mesh.edgeCreases, 'edges') } : {}),
    ...(mesh.edgeBevelWeights.size ? { edgeBevelWeights: domainData(mesh.edgeBevelWeights, 'edges') } : {}),
    ...(mesh.vertexCreases.size ? { vertexCreases: domainData(mesh.vertexCreases, 'verts') } : {}),
    ...(mesh.faceStrengths.size ? { faceStrengths: domainData(mesh.faceStrengths, 'faces') } : {}),
    ...(mesh.skinVertices.size ? { skinVertices: Array.from(mesh.verts.keys(), id =>
      mesh.skinVertices.has(id) ? structuredClone(mesh.skinVertices.get(id)) : null) } : {}),
    ...(Object.keys(attributes).length ? { attributes } : {}),
    ...(smoothFaces.some(Boolean) ? { smoothFaces } : {}),
    ...(customNormals.some(Boolean) ? { customNormals } : {}),
    ...(customNormalData.some(Boolean) ? { customNormalData } : {}),
    ...(activeElement ? { activeElement } : {}) };
}

export function polygonNormalInto(mesh, cycle, output, offset = 0) {
  let x = 0, y = 0, z = 0;
  // Blender accumulates Newell terms in float32, starting with the closing edge.
  let previous = mesh.verts.get(cycle.at(-1));
  for (const id of cycle) {
    const current = mesh.verts.get(id);
    const tx = f32(f32(previous[1] - current[1]) * f32(previous[2] + current[2]));
    const ty = f32(f32(previous[2] - current[2]) * f32(previous[0] + current[0]));
    const tz = f32(f32(previous[0] - current[0]) * f32(previous[1] + current[1]));
    x = f32(x + tx); y = f32(y + ty); z = f32(z + tz);
    previous = current;
  }
  const squared = f32(f32(f32(x * x) + f32(y * y)) + f32(z * z));
  if (!(squared > f32(1e-35))) {
    output[offset] = 0; output[offset + 1] = 0; output[offset + 2] = 1;
    return output;
  }
  const scale = f32(1 / f32(Math.sqrt(squared)));
  output[offset] = f32(x * scale); output[offset + 1] = f32(y * scale); output[offset + 2] = f32(z * scale);
  return output;
}

export function polygonNormal(mesh, cycle) {
  const normal = [0, 0, 0];
  polygonNormalInto(mesh, cycle, normal);
  return normal;
}

export function polygonCornerAngle(mesh, cycle, index) {
  const point = mesh.verts.get(cycle[index]);
  const previous = mesh.verts.get(cycle[(index + cycle.length - 1) % cycle.length]);
  const next = mesh.verts.get(cycle[(index + 1) % cycle.length]);
  const a = floatNormalize(previous.map((value, axis) => value - point[axis]));
  const b = floatNormalize(next.map((value, axis) => value - point[axis]));
  // The split-normal fan uses fast_acosf for its angle-weighted face normals.
  return fastAcos(floatDot(a, b));
}

const f32 = Math.fround;
const SHORT_NORMAL_SCALE = 32767;
const TWO_PI_F = f32(2 * Math.PI);
const LNOR_DOT_THRESHOLD = f32(0.9999);
const FLT_ACOS = [-0.021640950813889503, 0.07798048108816147,
  -0.21330098807811737, Math.PI / 2].map(f32);

function floatVector(vector) { return vector.map(f32); }

function floatDot(a, b) {
  return f32(f32(f32(a[0] * b[0]) + f32(a[1] * b[1])) + f32(a[2] * b[2]));
}

function floatNormalize(vector) {
  const value = floatVector(vector);
  const lengthSquared = floatDot(value, value);
  if (!(lengthSquared > f32(1e-35))) return [0, 0, 0];
  const length = f32(Math.sqrt(lengthSquared));
  return value.map(component => f32(component / length));
}

function floatCross(a, b) {
  return [f32(f32(a[1] * b[2]) - f32(a[2] * b[1])),
    f32(f32(a[2] * b[0]) - f32(a[0] * b[2])),
    f32(f32(a[0] * b[1]) - f32(a[1] * b[0]))];
}

// Blender's fast_acosf approximation used by mesh_normals.cc.
function fastAcos(value) {
  // fast_acosf rounds (abs(x) - 1) + 1 before evaluating the polynomial.
  const magnitude = Math.abs(value);
  const ax = magnitude < 1 ? f32(f32(magnitude - 1) + 1) : 1;
  let polynomial = FLT_ACOS[0];
  for (let i = 1; i < FLT_ACOS.length; i++) {
    polynomial = f32(f32(polynomial * ax) + FLT_ACOS[i]);
  }
  const angle = f32(f32(Math.sqrt(f32(1 - ax))) * polynomial);
  return value < 0 ? f32(f32(Math.PI) - angle) : angle;
}

function orientedAngle(cosine, orientation) {
  const angle = fastAcos(cosine);
  return orientation < 0 ? f32(TWO_PI_F - angle) : angle;
}

function automaticCornerNormals(mesh) {
  const faceOrder = (a, b) => (mesh.normalSpaceFaceOrder?.get(a) ?? a) -
    (mesh.normalSpaceFaceOrder?.get(b) ?? b);
  const faceIds = [...mesh.faces.keys()];
  const normals = new Map(faceIds.map(face => [face, polygonNormal(mesh, mesh.faces.get(face))]));
  const result = new Map();
  for (const face of faceIds) {
    const cycle = mesh.faces.get(face);
    result.set(face, cycle.map((vertex, corner) => {
      if (!mesh.smoothFaces?.has(face)) return normals.get(face).slice();
      const fan = fanFacesAtVertex(mesh, face, vertex);
      // Blender copies the face normal for a single-corner fan.
      if (fan.size === 1) return normals.get(face).slice();
      const sum = [0, 0, 0];
      for (const adjacent of [...fan].sort(faceOrder)) {
        const adjacentCycle = mesh.faces.get(adjacent);
        const adjacentCorner = adjacentCycle.indexOf(vertex);
        const angle = f32(polygonCornerAngle(mesh, adjacentCycle, adjacentCorner));
        normals.get(adjacent).forEach((value, axis) => { sum[axis] = f32(sum[axis] + f32(value * angle)); });
      }
      return floatNormalize(sum);
    }));
  }
  return result;
}

function fanFacesAtVertex(mesh, face, vertex, sharpEdges = mesh.sharpEdges) {
  const fan = new Set([face]), pending = [face];
  while (pending.length) {
    const current = pending.pop();
    const cycle = mesh.faces.get(current);
    for (let i = 0; i < cycle.length; i++) {
      if (cycle[i] !== vertex) continue;
      const edges = [mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]),
        mesh.edgeBetween(cycle[(i + cycle.length - 1) % cycle.length], vertex)];
      for (const edge of edges) {
        if (edge === undefined || sharpEdges?.has(edge)) continue;
        const incident = [...(mesh.facesOfEdge(edge) ?? [])];
        if (incident.length !== 2) continue;
        for (const other of incident) {
          if (other !== current && mesh.smoothFaces?.has(other) && !fan.has(other) &&
              mesh.faces.get(other).includes(vertex)) {
            fan.add(other);
            pending.push(other);
          }
        }
      }
    }
  }
  return fan;
}

function normalSpace(mesh, face, corner, normal, fanOverride) {
  let cycle = mesh.faces.get(face), vertex = cycle[corner];
  const fan = fanOverride ?? (mesh.smoothFaces?.has(face)
    ? fanFacesAtVertex(mesh, face, vertex, new Set()) : new Set([face]));
  const sides = new Map([...fan].map(adjacent => {
    const adjacentCycle = mesh.faces.get(adjacent), index = adjacentCycle.indexOf(vertex);
    const previous = adjacentCycle[(index + adjacentCycle.length - 1) % adjacentCycle.length];
    const next = adjacentCycle[(index + 1) % adjacentCycle.length];
    return [adjacent, {
      previous, next,
      previousEdge: mesh.edgeBetween(previous, vertex),
      nextEdge: mesh.edgeBetween(vertex, next),
    }];
  }));
  const linkedFace = (current, edge) => {
    if (edge === undefined) return undefined;
    const incident = [...(mesh.facesOfEdge(edge) ?? [])];
    if (incident.length !== 2) return undefined;
    return incident.find(other => other !== current && fan.has(other));
  };
  const faceOrder = (a, b) => (mesh.normalSpaceFaceOrder?.get(a) ?? a) -
    (mesh.normalSpaceFaceOrder?.get(b) ?? b);
  const sortedFan = [...fan].sort(faceOrder);
  // Blender starts at the next-edge seam and walks backward through previous
  // edges. Sharp edges choose a stable seam, but custom normals keep the fan
  // connected across that edge unless the smooth-face topology splits it.
  const start = sortedFan.find(adjacent => {
    const edge = sides.get(adjacent).nextEdge;
    return edge === undefined || mesh.sharpEdges?.has(edge) || linkedFace(adjacent, edge) === undefined;
  }) ?? sortedFan[0];
  const orderedFan = [start], visited = new Set(orderedFan);
  while (orderedFan.length < fan.size) {
    const current = orderedFan.at(-1);
    const next = linkedFace(current, sides.get(current).previousEdge);
    if (next === undefined || visited.has(next)) break;
    orderedFan.push(next);
    visited.add(next);
  }
  // For unusual/non-manifold winding, retain all fan members deterministically.
  for (const adjacent of sortedFan) if (!visited.has(adjacent)) orderedFan.push(adjacent);
  const point = mesh.verts.get(vertex);
  const edgeVector = other => {
    const endpoint = mesh.verts.get(other);
    return floatNormalize(endpoint.map((value, axis) => value - point[axis]));
  };
  const firstSides = sides.get(orderedFan[0]), lastSides = sides.get(orderedFan.at(-1));
  const vecPrev = edgeVector(firstSides.next);
  const vecNext = edgeVector(lastSides.previous);
  const edgeVectors = orderedFan.map(adjacent => edgeVector(sides.get(adjacent).next));
  const closesFan = fan.size > 1 && firstSides.nextEdge === lastSides.previousEdge &&
    linkedFace(orderedFan.at(-1), lastSides.previousEdge) === orderedFan[0];
  if (!closesFan) edgeVectors.push(edgeVector(lastSides.previous));
  const prevDot = floatDot(normal, vecPrev), nextDot = floatDot(normal, vecNext);
  if (Math.abs(prevDot) >= LNOR_DOT_THRESHOLD || Math.abs(nextDot) >= LNOR_DOT_THRESHOLD) {
    return { normal, refAlpha: 0, refBeta: 0 };
  }
  const vecRef = tangentInNormalSpace(normal, vecPrev, prevDot);
  const vecOrtho = floatNormalize(floatCross(normal, vecRef));
  const projectedNext = tangentInNormalSpace(normal, vecNext, nextDot);
  const refAlpha = edgeVectors.length
    ? f32(edgeVectors.reduce((sum, edge) => f32(sum + fastAcos(floatDot(normal, edge))), 0) / edgeVectors.length)
    : 0;
  const nextAlignment = floatDot(vecRef, projectedNext);
  const refBeta = nextAlignment >= LNOR_DOT_THRESHOLD ? TWO_PI_F :
    orientedAngle(nextAlignment, floatDot(vecOrtho, projectedNext));
  return { normal, vecRef, vecOrtho, refAlpha, refBeta };
}

function tangentInNormalSpace(normal, direction, dot) {
  return floatNormalize(direction.map((value, axis) => f32(value - f32(normal[axis] * dot))));
}

function encodeAngle(angle, range) {
  const unit = angle <= range ? f32(angle / range) :
    f32(f32(angle - TWO_PI_F) / f32(TWO_PI_F - range));
  // Blender's unit_float_to_short rounds the product and bias before flooring.
  return Math.floor(f32(f32(unit * SHORT_NORMAL_SCALE) + 0.5));
}

// Blender's corner_space_custom_normal_to_data takes the fan average as-is.
function encodeSpaceNormal(space, normal) {
  if (normal.every(value => value === 0) ||
      normal.every((value, axis) => Math.abs(f32(value - space.normal[axis])) <= f32(0.0001)) ||
      !space.refAlpha || !space.refBeta) return new Int16Array([0, 0]);
  const dot = floatDot(normal, space.normal);
  const alpha = fastAcos(dot);
  const tangent = tangentInNormalSpace(space.normal, normal, dot);
  const alignment = floatDot(space.vecRef, tangent);
  const beta = alignment >= LNOR_DOT_THRESHOLD ? 0 :
    orientedAngle(alignment, floatDot(space.vecOrtho, tangent));
  return new Int16Array([encodeAngle(alpha, space.refAlpha), encodeAngle(beta, space.refBeta)]);
}

function decodeSpaceNormal(space, data) {
  if (!data?.[0] || !space.refAlpha || !space.refBeta) return space.normal.slice();
  const decodeAngle = (value, range) => {
    const unit = f32(value / SHORT_NORMAL_SCALE);
    return f32(unit * (unit > 0 ? range : f32(TWO_PI_F - range)));
  };
  const alpha = decodeAngle(data[0], space.refAlpha);
  const beta = decodeAngle(data[1], space.refBeta);
  const sinAlpha = f32(Math.sin(alpha)), cosAlpha = f32(Math.cos(alpha));
  const sinBeta = f32(Math.sin(beta)), cosBeta = f32(Math.cos(beta));
  const refWeight = f32(sinAlpha * cosBeta), orthoWeight = f32(sinAlpha * sinBeta);
  return space.normal.map((value, axis) => {
    const alongRef = f32(f32(value * cosAlpha) + f32(space.vecRef[axis] * refWeight));
    return f32(alongRef + f32(space.vecOrtho[axis] * orthoWeight));
  });
}

/** Encode requested loop normals through Blender's per-fan INT16_2D storage. */
export function setCustomNormals(mesh, valuesByFace) {
  const automatic = automaticCornerNormals(mesh);
  const groups = new Map();
  for (const [face, normals] of valuesByFace) {
    const cycle = mesh.faces.get(face);
    if (!cycle || normals.length !== cycle.length) throw new RangeError('Invalid custom corner normals');
    normals.forEach((normal, corner) => {
      if (!normal || normal.length !== 3 || !Array.from(normal).every(Number.isFinite)) throw new RangeError('Invalid custom corner normals');
      const vertex = cycle[corner];
      const fan = mesh.smoothFaces?.has(face) ? fanFacesAtVertex(mesh, face, vertex) : new Set([face]);
      const key = `${vertex}:${[...fan].sort((a, b) => a - b).join(',')}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ face, corner, vertex, normal: floatVector(normal) });
    });
  }
  for (const members of groups.values()) {
    const partitions = [];
    for (const member of members) {
      const unit = floatNormalize(member.normal);
      let partition = partitions.find(group => floatDot(floatNormalize(group[0].normal), unit) >= f32(0.9999));
      if (!partition) partitions.push(partition = []);
      partition.push(member);
    }
    for (const partition of partitions) {
      const faceOrder = (a, b) => (mesh.normalSpaceFaceOrder?.get(a.face) ?? a.face) -
        (mesh.normalSpaceFaceOrder?.get(b.face) ?? b.face);
      const orderedPartition = partition.slice().sort(faceOrder);
      const normal = orderedPartition.length === 1 ? orderedPartition[0].normal :
        [0, 1, 2].map(axis => f32(orderedPartition.reduce((sum, member) => f32(sum + member.normal[axis]), 0) /
          orderedPartition.length));
      const first = orderedPartition[0];
      const partitionFaces = new Set(orderedPartition.map(member => member.face));
      const space = normalSpace(mesh, first.face, first.corner, automatic.get(first.face)[first.corner], partitionFaces);
      const encoded = encodeSpaceNormal(space, normal);
      for (const member of orderedPartition) {
        if (!mesh.customNormals.has(member.face)) mesh.customNormals.set(member.face, []);
        const data = mesh.customNormals.get(member.face);
        while (data.length < mesh.faces.get(member.face).length) data.push(new Int16Array([0, 0]));
        data[member.corner] = new Int16Array(encoded);
      }
    }
  }
  return mesh;
}

function customFanAtCorner(mesh, face, corner, custom) {
  const pair = custom?.get(face)?.[corner];
  if (!pair || (!pair[0] && !pair[1])) return new Set();
  const vertex = mesh.faces.get(face)[corner];
  const fan = new Set([face]), pending = [face];
  while (pending.length) {
    const current = pending.pop(), cycle = mesh.faces.get(current);
    const index = cycle.indexOf(vertex);
    for (const edge of [mesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length]),
      mesh.edgeBetween(cycle[(index + cycle.length - 1) % cycle.length], vertex)]) {
      if (edge === undefined || mesh.sharpEdges?.has(edge)) continue;
      const incident = [...(mesh.facesOfEdge(edge) ?? [])];
      if (incident.length !== 2) continue;
      const other = incident.find(id => id !== current);
      if (other === undefined || fan.has(other) || !mesh.smoothFaces?.has(other)) continue;
      const otherCycle = mesh.faces.get(other), otherCorner = otherCycle.indexOf(vertex);
      const otherPair = custom.get(other)?.[otherCorner];
      if (!otherPair || otherPair[0] !== pair[0] || otherPair[1] !== pair[1]) continue;
      fan.add(other);
      pending.push(other);
    }
  }
  return fan;
}

// Return loop normals in face-map order. A smooth fan continues only through
// manifold, non-sharp edges whose two faces are both smooth.
export function cornerNormals(mesh) {
  const faceIds = [...mesh.faces.keys()];
  const automatic = automaticCornerNormals(mesh);
  const result = new Map();
  for (const face of faceIds) {
    const cycle = mesh.faces.get(face);
    const custom = mesh.customNormals?.get(face);
    if (custom && custom.length !== cycle.length) throw new RangeError('Custom normals do not match face corners');
    result.set(face, cycle.map((_, corner) => {
      const auto = automatic.get(face)[corner];
      if (!custom?.[corner]) return auto.slice();
      if (!custom[corner][0] && !custom[corner][1]) return auto.slice();
      const fan = customFanAtCorner(mesh, face, corner, mesh.customNormals);
      return decodeSpaceNormal(normalSpace(mesh, face, corner, auto, fan), custom[corner]);
    }));
  }
  return result;
}
