const kinds = ['verts', 'edges', 'faces'];
const key = (a, b) => a < b ? [a, b].join(',') : [b, a].join(',');

// Blender XYZ Euler rotation applies X first, then Y, then Z.
function coordinates({ location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] }, inverse) {
  if (inverse && scale.includes(0)) throw new RangeError('Cannot invert zero scale');
  const angles = rotation.map(degrees => degrees * Math.PI / 180 * (inverse ? -1 : 1));
  const cos = angles.map(Math.cos);
  const sin = angles.map(Math.sin);
  const axes = inverse ? [2, 1, 0] : [0, 1, 2];
  return point => {
    const p = Array.from(point, (v, i) => inverse ? v - location[i] : v * scale[i]);
    for (const axis of axes) {
      const a = (axis + 1) % 3;
      const b = (axis + 2) % 3;
      [p[a], p[b]] = [cos[axis] * p[a] - sin[axis] * p[b], sin[axis] * p[a] + cos[axis] * p[b]];
    }
    return p.map((v, i) => inverse ? v / scale[i] : v + location[i]);
  };
}

export class Mesh {
  constructor() {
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
    // UV editor selection and pins are per face corner, independent of mesh
    // element selection. These maps refer to the active UV layer.
    this.uvSelection = new Map();
    this.uvPins = new Map();
    this.uvSelectionExplicit = false;
    this.uvPinsExplicit = false;
    this.seams = new Set();
    // Blender polygon.material_index, keyed by stable face ID. The default slot is zero.
    this.materialIndices = new Map();
    this.materialIndicesExplicit = false;
  }

  addVert(point) {
    if (point.length !== 3 || !point.every(Number.isFinite)) throw new RangeError('Invalid vertex');
    const id = this.nextId.verts++;
    this.verts.set(id, new Float64Array(point));
    this.vertexEdges.set(id, new Set());
    return id;
  }

  addEdge(a, b) {
    if (!this.verts.has(a) || !this.verts.has(b) || a === b) throw new RangeError('Invalid endpoints');
    const existing = this.edgeBetween(a, b);
    if (existing !== undefined) return existing;
    const id = this.nextId.edges++;
    this.edges.set(id, [a, b]);
    this.edgeIds.set(key(a, b), id);
    this.edgeFaces.set(id, new Set());
    this.vertexEdges.get(a).add(id);
    this.vertexEdges.get(b).add(id);
    return id;
  }

  addFace(cycle, materialIndex = 0) {
    if (cycle.length < 3 || new Set(cycle).size !== cycle.length || !cycle.every(v => this.verts.has(v))) {
      throw new RangeError('Invalid face cycle');
    }
    if (!Number.isInteger(materialIndex) || materialIndex < 0) throw new RangeError('Invalid face material index');
    const id = this.nextId.faces++;
    this.faces.set(id, Array.from(cycle));
    if (materialIndex || this.materialIndicesExplicit) this.materialIndices.set(id, materialIndex);
    cycle.forEach((a, i) => {
      const edge = this.addEdge(a, cycle[(i + 1) % cycle.length]);
      this.edgeFaces.get(edge).add(id);
    });
    return id;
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
    this.materialIndices.delete(id);
    for (const layer of this.uvLayers.values()) layer.delete(id);
    this.uvSelection.delete(id);
    this.uvPins.delete(id);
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
  }

  removeVert(id) {
    if (this.vertexEdges.get(id)?.size !== 0) throw new RangeError('Expected an isolated vertex');
    this.vertexEdges.delete(id);
    this.verts.delete(id);
    this.selection.verts.delete(id);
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

export function fromEdit(edit, transform = {}) {
  const mesh = new Mesh();
  mesh.object = edit.object;
  mesh.transform = transform;
  mesh.materialIndicesExplicit = edit.materialIndices !== undefined;
  const local = coordinates(transform, true);
  for (const point of edit.verts) mesh.indexMap.verts.push(mesh.addVert(local(point)));
  for (const [a, b] of edit.edges) {
    mesh.indexMap.edges.push(mesh.addEdge(mesh.indexMap.verts[a], mesh.indexMap.verts[b]));
  }
  for (const face of edit.faces) {
    const faceIndex = mesh.indexMap.faces.length;
    mesh.indexMap.faces.push(mesh.addFace(face.map(i => mesh.indexMap.verts[i]), edit.materialIndices?.[faceIndex] ?? 0));
  }
  const faceIds = mesh.indexMap.faces;
  const layerEntries = edit.uvLayers instanceof Map ? edit.uvLayers.entries()
    : Object.entries(edit.uvLayers ?? {});
  for (const [name, source] of layerEntries) {
    const layer = new Map();
    if (source instanceof Map) {
      for (const [face, uv] of source) {
        const id = faceIds[face] ?? (mesh.faces.has(face) ? face : undefined);
        if (id !== undefined) layer.set(id, uv.map(point => Array.from(point)));
      }
    } else {
      source?.forEach?.((uv, face) => {
        if (uv) layer.set(faceIds[face], uv.map(point => Array.from(point)));
      });
    }
    mesh.uvLayers.set(name, layer);
  }
  if (edit.uv && !mesh.uvLayers.has('UVMap')) {
    mesh.uvLayers.set('UVMap', new Map(edit.uv.flatMap((uv, face) =>
      uv ? [[faceIds[face], uv.map(point => Array.from(point))]] : [])));
  }
  mesh.activeUVLayer = edit.activeUVLayer ?? edit.activeUV ??
    (mesh.uvLayers.has('UVMap') ? 'UVMap' : mesh.uvLayers.keys().next().value ?? null);
  for (const [field, target] of [['uvSelection', mesh.uvSelection], ['uvPins', mesh.uvPins]]) {
    const source = edit[field];
    if (!Array.isArray(source)) continue;
    mesh[field + 'Explicit'] = true;
    source.forEach((flags, face) => {
      if (flags) target.set(faceIds[face], Array.from(flags, Boolean));
    });
  }
  for (const seam of edit.seams ?? []) {
    let edge;
    if (Number.isInteger(seam)) edge = mesh.indexMap.edges[seam] ?? (mesh.edges.has(seam) ? seam : undefined);
    else if (Array.isArray(seam) && seam.length === 2) {
      const [a, b] = seam.map(index => mesh.indexMap.verts[index] ?? index);
      edge = mesh.edgeBetween(a, b);
    }
    if (edge !== undefined) mesh.seams.add(edge);
  }
  if (edit.selection) applySelection(mesh, edit.selection);
  return mesh;
}

export function applySelection(mesh, selection, indexMap = mesh.indexMap) {
  mesh.selection = Object.fromEntries(kinds.map(kind => [kind, new Set(selection[kind].map(i => {
    const id = indexMap[kind][i];
    if (!mesh[kind].has(id)) throw new RangeError('Unknown ' + kind + ' index ' + i);
    return id;
  }))]));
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
  const hasUVSelection = mesh.uvSelectionExplicit || Boolean(mesh.uvSelection?.size);
  const hasUVPins = mesh.uvPinsExplicit || Boolean(mesh.uvPins?.size);
  const uvFlags = (map, id, cycle) => cycle.map((_, i) => Boolean(map?.get(id)?.[i]));
  const seams = Array.from(mesh.seams ?? [], id => {
    const edge = mesh.edges.get(id);
    return edge?.map(vertex => dense.verts.get(vertex));
  }).filter(Boolean);
  return { object: mesh.object, verts: Array.from(mesh.verts.values(), world),
    edges: Array.from(mesh.edges.values(), indices), faces, selection,
    ...(mesh.materialIndicesExplicit || mesh.materialIndices?.size ? { materialIndices } : {}),
    ...(Object.keys(uvLayers).length ? { uvLayers, activeUVLayer: mesh.activeUVLayer, uv } : {}),
    ...(hasUVSelection ? { uvSelection: faceIds.map((id, i) => uvFlags(mesh.uvSelection, id, faces[i])) } : {}),
    ...(hasUVPins ? { uvPins: faceIds.map((id, i) => uvFlags(mesh.uvPins, id, faces[i])) } : {}),
    ...(seams.length ? { seams } : {}) };
}
