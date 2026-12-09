import { Vector3 } from 'three';
import { Mesh, fromEdit, toEdit, cornerNormals, edgeKey, polygonNormalInto } from '../mesh.js';
import { ModifierEvaluationCache, ModifierStack } from '../modifiers/stack.js';
import { exportOBJ, importOBJ } from '../io/obj.js';
import { exportGLB } from '../io/gltf.js';
import { importGLB } from '../io/gltf-import.js';
import { loadLibraryProject, saveLibraryProject } from '../io/project.js';
import { objectMatrix } from '../scene-ops.js';
import { createMaterial } from '../materials/material.js';
import { clipNgon, clipQuadCorners } from '../modifiers/polyfill.js';
import { commandsMatching, commandInfo, findCommand } from './commands.js';
import { FormaCommandError, FormaParameterError, mergeCommandParams, validateCommandParams } from './command-validation.js';
import { modifierDescriptors } from './modifier-descriptors.js';
import { FormaView, viewAll as frameViewAll, viewSelected as frameViewSelected } from './view.js';
import { pickAt, selectBox, selectCircle, selectLasso } from './picking.js';
import { TransformSession } from './transform-session.js';
import { SculptStrokeSession, sculptOverlay } from './sculpt.js';
import { collectionMembers, displayObject, evaluateBooleanOperand, hasEvaluatedMesh,
  syncLinkedData, worldTransform } from './object-scene.js';
import { forkDocument } from './state.js';
import { applyHistory, captureHistory, sameValue } from './history.js';
import { exportSTL } from './stl.js';
import { defaultUnits, unitScales } from './units.js';

const clone = value => structuredClone(value);
const identity = { location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
const selectionFields = ['selection', 'activeElement', 'uvSelection', 'uvEdgeSelection', 'uvFaceSelection'];

function freezeCopy(value) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) return Object.freeze(Array.from(value, freezeCopy));
  if (value && typeof value === 'object') {
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, freezeCopy(item)])));
  }
  return value;
}

function normalizeMesh(mesh = {}) {
  if (mesh instanceof Mesh) return toEdit(mesh);
  if (!mesh || !Array.isArray(mesh.verts) || !Array.isArray(mesh.faces)) {
    throw new TypeError('Each Forma object needs a mesh with verts and faces arrays');
  }
  const normalized = clone(mesh);
  normalized.edges ??= [];
  normalized.selection ??= { verts: [], edges: [], faces: [] };
  return normalized;
}

function normalizeDocument(source = {}) {
  const document = { ...source };
  document.objects = (source.objects ?? []).map((sourceObject, index) => {
    const object = { ...sourceObject };
    const mesh = normalizeMesh(sourceObject.mesh);
    const collections = Array.isArray(object.collections) ? [...new Set(object.collections)]
      : [object.collection ?? null];
    const materialSlots = clone(object.materialSlots ?? mesh.materialSlots ?? []);
    mesh.materialSlots = clone(materialSlots);
    const normalized = {
    ...clone(identity), ...clone(Object.fromEntries(Object.entries(object).filter(([key]) => key !== 'mesh'))),
    name: object.name ?? `Object${index + 1}`,
    collections,
    collection: collections.find(name => name !== null) ?? null,
    materialSlots,
    activeMaterialIndex: Number.isInteger(object.activeMaterialIndex) ? object.activeMaterialIndex : 0,
    hidden: Boolean(object.hidden),
    mesh,
    ...(Array.isArray(object.modifiers) ? { modifiers: clone(object.modifiers) } : {}),
    };
    return normalized;
  });
  document.collections = (source.collections ?? []).map(collection => ({ ...collection,
    hidden: Boolean(collection.hidden), excluded: Boolean(collection.excluded ?? collection.exclude),
    parent: collection.parent ?? null }));
  document.materials = (source.materials ?? []).map(material => createMaterial(material));
  document.active = source.active ?? null;
  document.selected = [...(source.selected ?? [])];
  document.mode = source.mode ?? 'OBJECT';
  document.selectMode = source.selectMode ?? 'VERT';
  document.cursor = [...(source.cursor ?? [0, 0, 0])];
  document.units = typeof source.units === 'string' && Object.hasOwn(unitScales, source.units)
    ? source.units : defaultUnits;
  return document;
}

function sameArrayValues(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
    a.every((value, index) => Object.is(value, b[index]));
}

function reuseEqualFields(before, after) {
  if (!before || before === after) return after;
  for (const key of Object.keys(after)) {
    if (sameValue(before[key], after[key])) after[key] = before[key];
  }
  return sameValue(before, after) ? before : after;
}

function normalizeCommandObject(source, index, previousMesh) {
  let mesh = source.mesh;
  if (!previousMesh || mesh !== previousMesh) {
    if (mesh instanceof Mesh) mesh = toEdit(mesh);
    if (!mesh || !Array.isArray(mesh.verts) || !Array.isArray(mesh.faces)) {
      throw new TypeError('Each Forma object needs a mesh with verts and faces arrays');
    }
    if (!Array.isArray(mesh.edges) || !mesh.selection) mesh = { ...mesh,
      edges: mesh.edges ?? [], selection: mesh.selection ?? { verts: [], edges: [], faces: [] } };
  }
  const collections = Array.isArray(source.collections) ? [...new Set(source.collections)]
    : [source.collection ?? null];
  const materialSlots = source.materialSlots ?? mesh.materialSlots ?? [];
  if (!sameValue(mesh.materialSlots, materialSlots)) {
    mesh = { ...mesh, materialSlots };
  }
  const properties = Object.fromEntries(Object.entries(source).filter(([key]) => key !== 'mesh'));
  return { ...clone(identity), ...properties,
    name: source.name ?? `Object${index + 1}`,
    collections,
    collection: collections.find(name => name !== null) ?? null,
    materialSlots,
    activeMaterialIndex: Number.isInteger(source.activeMaterialIndex) ? source.activeMaterialIndex : 0,
    hidden: Boolean(source.hidden),
    mesh,
    ...(Array.isArray(source.modifiers) ? { modifiers: source.modifiers } : {}) };
}

function normalizeCommandResult(previous, result) {
  const priorObjects = new Map(previous.objects.map(object => [object.name, object]));
  const objects = (result.objects ?? []).map((object, index) => {
    const prior = priorObjects.get(object.name);
    if (prior === object) return prior;
    const normalized = normalizeCommandObject(object, index, prior?.mesh);
    if (prior && prior.mesh !== normalized.mesh) {
      normalized.mesh = reuseEqualFields(prior.mesh, { ...normalized.mesh });
    }
    return reuseEqualFields(prior, normalized);
  });
  return reuseEqualFields(previous, { ...result, objects,
    collections: (result.collections ?? []).map(collection => ({ ...collection,
      hidden: Boolean(collection.hidden), excluded: Boolean(collection.excluded ?? collection.exclude),
      parent: collection.parent ?? null })),
    materials: result.materials ?? [], active: result.active ?? null,
    selected: [...(result.selected ?? [])], mode: result.mode ?? 'OBJECT',
    selectMode: result.selectMode ?? 'VERT', cursor: [...(result.cursor ?? [0, 0, 0])],
    units: result.units ?? previous.units });
}

function visibleObject(object, collectionVisibility) {
  if (object.hidden) return false;
  const memberships = object.collections ?? [object.collection ?? null];
  return memberships.some(name => name == null || collectionVisibility(name));
}

function collectionVisibility(collections) {
  const byName = new Map(collections.map(collection => [collection.name, collection]));
  const visible = new Map();
  function resolve(name) {
    if (visible.has(name)) return visible.get(name);
    const collection = byName.get(name);
    if (!collection) return false;
    visible.set(name, false); // Also breaks cycles in a loaded collection hierarchy.
    const result = !collection.hidden && !collection.excluded &&
      (!byName.has(collection.parent) || resolve(collection.parent));
    visible.set(name, result);
    return result;
  }
  return resolve;
}

function materialAt(materials, slot) {
  if (Number.isInteger(slot)) return materials[slot] ?? null;
  if (typeof slot === 'string') return materials.find(material => material.name === slot) ?? null;
  return slot ?? null;
}

function modifierSummary(object) {
  const stack = object.modifiers ?? [];
  const active = stack.find(item => item.name != null && item.name === object.activeModifier) ?? stack[0];
  return stack.map(item => ({
    name: item.name ?? item.type, type: item.type, show_viewport: item.show_viewport ?? true,
    show_render: item.show_render ?? true, active: item === active,
  }));
}

function createOverlayCache() {
  return { verts: new WeakMap(), edges: new WeakMap(), faces: new WeakMap(), selection: new WeakMap() };
}

function packRows(rows, ArrayType, length) {
  const values = new ArrayType(length);
  let offset = 0;
  for (const row of rows) {
    values.set(row, offset);
    offset += row.length;
  }
  return values;
}

function packFaces(faces) {
  const faceOffsets = new Uint32Array(faces.length + 1);
  for (let i = 0; i < faces.length; i++) faceOffsets[i + 1] = faceOffsets[i] + faces[i].length;
  return { faceOffsets, faceIndices: packRows(faces, Uint32Array, faceOffsets[faces.length]) };
}

function packEvaluatedTopology(mesh, transform, baseEdges = []) {
  const matrix = objectMatrix(transform);
  const point = new Vector3();
  const dense = new Map();
  const positions = new Float64Array(mesh.verts.size * 3);
  for (const [id, coordinates] of mesh.verts) {
    const index = dense.size;
    dense.set(id, index);
    point.fromArray(coordinates).applyMatrix4(matrix).toArray(positions, index * 3);
  }

  const faces = Array.from(mesh.faces.values(), cycle => cycle.map(id => dense.get(id)));
  const pairs = [];
  const seen = new Set();
  const addEdge = (a, b) => {
    const key = edgeKey(a, b);
    if (!seen.has(key)) {
      seen.add(key);
      pairs.push(a, b);
    }
  };
  for (const [a, b] of mesh.edges.values()) addEdge(dense.get(a), dense.get(b));
  for (const [a, b] of baseEdges) addEdge(a, b);
  // Display evaluation can omit face connectivity. Recover shared face edges from their cycles.
  for (const cycle of faces) {
    for (let i = 0; i < cycle.length; i++) addEdge(cycle[i], cycle[(i + 1) % cycle.length]);
  }
  return { positions, ...packFaces(faces), edgePairs: Uint32Array.from(pairs) };
}

function hasHistoryChanges(patch) {
  return Boolean(patch.objectSplice || patch.objectChanges.length || patch.sceneChanges.length);
}

function commandResult(id, value, state) {
  // The command's document is immutable inside the engine. Detach it only if
  // the caller asks for the returned state, and keep the result itself mutable.
  const result = { id, value,
    get state() {
      const copy = clone(state);
      this.state = copy;
      return copy;
    },
    set state(copy) {
      Object.defineProperty(this, 'state', { value: copy, writable: true, enumerable: true, configurable: true });
    },
  };
  return result;
}

function prepareCommand(id, params, document, previousParams) {
  const command = findCommand(id);
  if (!command) throw new RangeError(`Unknown Forma command: ${id}`);
  let supplied = validateCommandParams(command, params, document);
  if (previousParams) {
    const adjusted = mergeCommandParams(command, previousParams, supplied);
    supplied = validateCommandParams(command, adjusted, document);
  }
  const allowedModes = Array.isArray(command.mode) ? command.mode : [command.mode];
  if (!allowedModes.includes('ANY') && !allowedModes.includes(document.mode)) {
    throw new Error(`${id} requires ${allowedModes.join(' or ')} mode (current: ${document.mode})`);
  }
  return { command, supplied };
}

function commandError(id, error) {
  if (error instanceof FormaParameterError || error instanceof FormaCommandError) return error;
  return new FormaCommandError(id, error);
}

function evaluatedModifiers(object) {
  return (object.modifiers ?? []).filter(modifier => modifier.type !== 'PARTICLE_SYSTEM' && (modifier.show_viewport ?? true));
}

function modifierSettings(object) {
  return evaluatedModifiers(object).map(({ name, show_viewport, show_render, ...settings }) => settings);
}

function booleanOperands(object) {
  return new Set(evaluatedModifiers(object).filter(modifier => modifier.type === 'BOOLEAN').map(modifier => modifier.object));
}

function meshGeometryFields(mesh) {
  const fields = { ...mesh };
  for (const key of selectionFields) {
    delete fields[key];
    delete fields[key + 'Explicit'];
  }
  return fields;
}

function evaluateModifierStack(object, base, frame, displayOnly, evaluationContext) {
  const transform = { location: [...object.location], rotation: [...object.rotation], scale: [...object.scale] };
  base.transform = transform;
  const stack = new ModifierStack(base, { evaluationCache: evaluationContext.evaluationCache });
  for (const modifier of object.modifiers ?? []) {
    if (modifier.type === 'PARTICLE_SYSTEM') continue;
    const operand = modifier.type === 'BOOLEAN' && evaluationContext.booleanTargets.get(modifier.object);
    const targets = operand ? [operand] : evaluationContext.targets;
    const settings = targets?.length ? { ...modifier, targets } : modifier;
    const entry = stack.add(modifier.type, settings);
    entry.name = modifier.name;
    entry.show_viewport = modifier.show_viewport ?? true;
  }
  let updateInfo = null;
  const mesh = stack.evaluate({ ...evaluationContext, frame, consumeBase: true, displayOnly,
    onPositionUpdate: info => { updateInfo = info; } });
  return { mesh, updateInfo };
}

// These display stages can omit edges but cannot turn a surface edge into a loose edge.
const displayEdgeDroppers = new Set(['SUBSURF', 'MIRROR', 'TRIANGULATE', 'SOLIDIFY']);

function needsFullEdges(base, settings) {
  const lastDrop = settings.findLastIndex(modifier => displayEdgeDroppers.has(modifier.type));
  if (lastDrop < 0) return false;
  if (settings.slice(0, lastDrop).some(modifier => !displayEdgeDroppers.has(modifier.type))) return true;
  for (const incident of base.edgeFaces.values()) if (!incident.size) return true;
  return false;
}

function displayFaceScratch() {
  return { points: [], corners: [], rounded: Array.from({ length: 4 }, () => [0, 0, 0]),
    projected: Array.from({ length: 4 }, () => [0, 0]), turns: [0, 0, 0, 0] };
}

function displayFaceCorners(verts, cycle, scratch) {
  const { points, corners } = scratch;
  points.length = cycle.length;
  for (let i = 0; i < cycle.length; i++) points[i] = verts.get(cycle[i]);
  if (cycle.length > 4) return clipNgon(cycle.map((_, index) => index), points).flat();
  corners.length = cycle.length === 4 ? 6 : cycle.length;
  if (cycle.length === 4) return clipQuadCorners(points, corners, scratch);
  for (let i = 0; i < cycle.length; i++) corners[i] = i;
  return corners;
}

function displayGeometry(mesh, materialSlots = [], materials = [], retainIncrementalState = false) {
  const groups = new Map();
  const flatNormals = !mesh.smoothFaces?.size && !mesh.customNormals?.size;
  const normalByFace = flatNormals ? null : cornerNormals(mesh);
  const activeUV = mesh.uvLayers?.get(mesh.activeUVLayer);
  let hasUV = false;
  for (const [faceId, cycle] of mesh.faces) {
    const materialIndex = mesh.materialIndices?.get(faceId) ?? 0;
    let group = groups.get(materialIndex);
    if (!group) groups.set(materialIndex, group = { materialIndex, count: 0 });
    group.count += (cycle.length - 2) * 3;
    if (activeUV && !hasUV) {
      const corners = activeUV.get(faceId);
      for (let corner = 0; corners && corner < cycle.length && !hasUV; corner++) hasUV = Boolean(corners[corner]);
    }
  }

  const orderedGroups = [...groups.values()].sort((a, b) => a.materialIndex - b.materialIndex);
  const vertexCount = orderedGroups.reduce((sum, group) => sum + group.count, 0);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(vertexCount);
  const uv = hasUV ? new Float32Array(vertexCount * 2) : null;
  const flatNormal = flatNormals ? new Float64Array(3) : null;
  const defaultNormal = [0, 0, 1];
  const scratch = displayFaceScratch();
  const faceRecords = retainIncrementalState ? new Map() : null;
  const facesByVertex = retainIncrementalState ? new Map() : null;
  let emittedCornerCount = 0;
  let faceCornerCount = 0;
  let start = 0;
  for (const group of orderedGroups) {
    group.start = start;
    group.cursor = start;
    start += group.count;
  }

  for (const [faceId, cycle] of mesh.faces) {
    const uvCorners = activeUV?.get(faceId);
    const materialIndex = mesh.materialIndices?.get(faceId) ?? 0;
    const group = groups.get(materialIndex);
    const faceNormal = flatNormals ? polygonNormalInto(mesh, cycle, flatNormal) : null;
    const cornerNormalsForFace = normalByFace?.get(faceId);
    const emittedCorners = displayFaceCorners(mesh.verts, cycle, scratch);
    let cursor = group.cursor;
    const faceStart = cursor;
    for (const corner of emittedCorners) {
      const point = scratch.points[corner], positionOffset = cursor * 3;
      positions[positionOffset] = point[0]; positions[positionOffset + 1] = point[1]; positions[positionOffset + 2] = point[2];
      const normal = faceNormal ?? cornerNormalsForFace?.[corner] ?? defaultNormal;
      normals[positionOffset] = normal[0]; normals[positionOffset + 1] = normal[1]; normals[positionOffset + 2] = normal[2];
      indices[cursor] = cursor;
      const value = uvCorners?.[corner];
      if (uv && value) {
        const uvOffset = cursor * 2;
        uv[uvOffset] = value[0]; uv[uvOffset + 1] = value[1];
      }
      cursor++;
    }
    group.cursor = cursor;
    if (faceRecords) {
      faceRecords.set(faceId, { start: faceStart, corners: emittedCorners.slice() });
      emittedCornerCount += emittedCorners.length;
      faceCornerCount += cycle.length;
      for (const vertex of cycle) {
        let incident = facesByVertex.get(vertex);
        if (!incident) facesByVertex.set(vertex, incident = new Set());
        incident.add(faceId);
      }
    }
  }
  const materialFor = index => materialAt(materials, materialSlots[index]);
  const drawGroups = [];
  for (const group of orderedGroups) {
    drawGroups.push({ start: group.start, count: group.count, materialIndex: group.materialIndex,
      material: materialFor(group.materialIndex) });
  }
  if (!drawGroups.length) drawGroups.push({ start: 0, count: 0, materialIndex: 0, material: materialFor(0) });
  const incrementalBytes = faceRecords
    ? faceRecords.size * 96 + emittedCornerCount * 8 + facesByVertex.size * 80 + faceCornerCount * 8
    : 0;
  return { positions, normals, indices, groups: drawGroups, faceRecords, facesByVertex,
    incrementalBytes, flatNormals, ...(uv ? { uv } : {}) };
}

function clearDisplayIncrementalState(display) {
  const bytes = display?.incrementalBytes ?? 0;
  if (display) {
    display.faceRecords = null;
    display.facesByVertex = null;
    display.incrementalBytes = 0;
  }
  return bytes;
}

function refreshDisplayGeometry(display, mesh, dirtyVertices, refreshUV = false) {
  if (!dirtyVertices?.size || !display.faceRecords || !display.facesByVertex) return;
  const affectedFaces = refreshUV ? new Set(mesh.faces.keys()) : new Set();
  for (const vertex of dirtyVertices) for (const face of display.facesByVertex.get(vertex) ?? []) affectedFaces.add(face);
  const normalByFace = display.flatNormals ? null : cornerNormals(mesh);
  const flatNormal = new Float64Array(3);
  const defaultNormal = [0, 0, 1];
  const scratch = displayFaceScratch();
  for (const faceId of affectedFaces) {
    const cycle = mesh.faces.get(faceId), record = display.faceRecords.get(faceId);
    if (!cycle || !record) continue;
    // N-gon tessellation can choose a different diagonal after coordinates
    // move even though the mesh topology is unchanged. Refresh the corner
    // order for each affected face along with its positions and normals.
    const corners = displayFaceCorners(mesh.verts, cycle, scratch);
    for (let index = 0; index < corners.length; index++) record.corners[index] = corners[index];
    const faceNormal = display.flatNormals ? polygonNormalInto(mesh, cycle, flatNormal) : null;
    const cornerNormalsForFace = normalByFace?.get(faceId);
    for (let index = 0; index < record.corners.length; index++) {
      const corner = record.corners[index], target = record.start + index;
      const point = scratch.points[corner], position = target * 3;
      display.positions[position] = point[0];
      display.positions[position + 1] = point[1];
      display.positions[position + 2] = point[2];
      const normal = faceNormal ?? cornerNormalsForFace?.[corner] ?? defaultNormal;
      display.normals[position] = normal[0];
      display.normals[position + 1] = normal[1];
      display.normals[position + 2] = normal[2];
      if (refreshUV && display.uv) {
        const value = mesh.uvLayers?.get(mesh.activeUVLayer)?.get(faceId)?.[corner];
        const uvOffset = target * 2;
        display.uv[uvOffset] = value?.[0] ?? 0;
        display.uv[uvOffset + 1] = value?.[1] ?? 0;
      }
    }
  }
}

/** Headless Forma document and command engine. It has no DOM or renderer dependency. */
export class FormaEngine {
  constructor(options = {}, config = {}) {
    const isDocument = Array.isArray(options?.objects) || Array.isArray(options?.collections) ||
      Object.hasOwn(options ?? {}, 'units');
    const document = isDocument ? options : (options.scene ?? options.document ?? {});
    const limit = isDocument ? config.historyLimit ?? options.historyLimit : options.historyLimit;
    const budget = isDocument ? config.historyBudgetBytes ?? options.historyBudgetBytes : options.historyBudgetBytes;
    const modifierBudget = isDocument
      ? config.modifierCacheBudgetBytes ?? options.modifierCacheBudgetBytes
      : options.modifierCacheBudgetBytes;
    this.historyLimit = Math.max(0, Number.isInteger(limit) ? limit : 20);
    this.historyBudgetBytes = Number.isFinite(budget) ? Math.max(0, budget) : Infinity;
    this.modifierCacheBudgetBytes = Number.isFinite(modifierBudget)
      ? Math.max(0, modifierBudget)
      : Number.isFinite(this.historyBudgetBytes) ? this.historyBudgetBytes : 128 * 1024 * 1024;
    this.historyMemoryBytes = 0;
    this.state = normalizeDocument(document);
    this.undoStack = [];
    this.redoStack = [];
    this.lastCommand = null;
    this.view = null;
    this._revision = 0;
    this._transformSession = null;
    this._changeListeners = new Set();
    this._displayCache = new Map();
    this._overlayCache = createOverlayCache();
    this._instanceCache = new Map();
    this._baseMeshCache = new Map();
    this._collectionVisibility = new WeakMap();
    this._modifierEvaluationCache = new ModifierEvaluationCache(this.modifierCacheBudgetBytes);
    this._cacheMode = this.state.mode;
    this._editMeshVersions = new WeakMap();
    this._nextMeshTopologyVersion = 1;
    this._nextMeshPositionVersion = 1;
    this._nextMeshAttributeVersion = 1;
    for (const object of this.state.objects) this._ensureEditMeshVersion(object.mesh);
    this._cacheIds = new WeakMap();
    this._nextCacheId = 1;
  }

  get document() { return this.state; }

  snapshot() {
    if (this._snapshot?.revision === this._revision) return this._snapshot;
    const { mode, selectMode, active, selected, cursor, objects, collections, materials, units } = this.state;
    const visible = this._visibilityFor(collections);
    const mesh = mode === 'EDIT' ? objects.find(object => object.name === active)?.mesh : null;
    this._snapshot = Object.freeze({
      revision: this._revision, mode, selectMode, units, active, selected: Object.freeze([...selected]),
      materials: freezeCopy(materials.map(({ name, baseColor, metallic, roughness }) =>
        ({ name, baseColor, metallic, roughness }))),
      objects: freezeCopy(objects.map(object => ({
        name: object.name, type: object.type ?? 'MESH', visible: visibleObject(object, visible),
        collections: object.collections ?? [object.collection ?? null], modifierCount: object.modifiers?.length ?? 0,
        modifiers: modifierSummary(object),
        materialSlots: (object.materialSlots ?? object.mesh.materialSlots ?? []).map(slot =>
          typeof slot === 'string' ? slot : materialAt(materials, slot)?.name ?? null),
      }))),
      edit: mesh ? Object.freeze({
        verts: mesh.verts.length, edges: mesh.edges.length, faces: mesh.faces.length,
        selectedVerts: mesh.selection.verts?.length ?? 0, selectedEdges: mesh.selection.edges?.length ?? 0,
        selectedFaces: mesh.selection.faces?.length ?? 0,
      }) : null,
      history: Object.freeze({
        canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0,
        undoLabel: this.undoStack.at(-1)?.label ?? null, redoLabel: this.redoStack.at(-1)?.label ?? null,
        lastCommand: this.lastCommand?.snapshot ?? null,
      }),
      cursor: Object.freeze([...cursor]), transform: freezeCopy(this._transformState()),
    });
    return this._snapshot;
  }

  /** Subscribe to completed observable changes. */
  onChange(listener) {
    if (typeof listener !== 'function') throw new TypeError('Forma change listener must be a function');
    this._changeListeners.add(listener);
    return () => this._changeListeners.delete(listener);
  }

  _emitChange(type, changes) {
    this._syncCacheMode();
    const revision = ++this._revision;
    for (const listener of [...this._changeListeners]) {
      try { listener({ revision, type, changes: new Set(changes), engine: this }); } catch {}
    }
  }

  _transformState() {
    const session = this._transformSession;
    return session ? { kind: session.kind, value: session.lastParams?.value ?? null, constraint: session.constraint } : null;
  }

  _observe(type, operation) {
    if (this._operationType) return operation();
    const before = this.state;
    const transform = this._transformState();
    const session = this._transformSession;
    const undo = this.undoStack.slice(), redo = this.redoStack.slice();
    const last = this.lastCommand, historyBytes = this.historyMemoryBytes;
    const designMetadata = this._designMetadata, designFields = this._designFields;
    this._operationType = type;
    let result, changes, designChanged = false;
    try {
      result = operation();
      if (type === 'transform' && before !== this.state) this.state = normalizeCommandResult(before, this.state);
      if (before !== this.state) this._syncEditMeshVersions(before, this.state);
      changes = this._documentChanges(before, this.state);
      if (!sameValue(transform, this._transformState())) changes.add('transform');
      if (!sameArrayValues(undo, this.undoStack) || !sameArrayValues(redo, this.redoStack) || last !== this.lastCommand) {
        changes.add('history');
      }
      if (type === 'load') {
        designChanged = before !== this.state || !sameValue(designMetadata ?? {}, this._designMetadata) ||
          !sameValue(designFields ?? {}, this._designFields);
        this._displayCache.clear();
        this._instanceCache.clear();
        this._baseMeshCache.clear();
        this._overlayCache = createOverlayCache();
        this._modifierEvaluationCache.clear();
      }
    } catch (error) {
      this.state = before;
      this._transformSession = session;
      this.undoStack = undo;
      this.redoStack = redo;
      this.lastCommand = last;
      this.historyMemoryBytes = historyBytes;
      this._designMetadata = designMetadata;
      this._designFields = designFields;
      throw error;
    } finally {
      this._operationType = null;
    }
    if (type === 'execute' && changes.has('mode') && !changes.has('objects')) type = 'mode';
    if (changes.size || designChanged) this._emitChange(type, changes);
    return result;
  }

  _documentChanges(before, after) {
    const changes = new Set();
    if (before === after) return changes;
    const oldObjects = new Map(before.objects.map(object => [object.name, object]));
    const newObjects = new Map(after.objects.map(object => [object.name, object]));
    const oldVisible = this._visibilityFor(before.collections), newVisible = this._visibilityFor(after.collections);
    if (before.mode !== after.mode || before.selectMode !== after.selectMode) changes.add('mode');
    if (before.units !== after.units) changes.add('units');
    if (before.active !== after.active || !sameValue(before.selected, after.selected)) changes.add('selection');
    if (!sameValue(before.cursor, after.cursor)) changes.add('transform');
    if (!sameValue(before.materials, after.materials) || !sameValue(before.collections, after.collections) ||
        !sameValue([...oldObjects.keys()], [...newObjects.keys()])) {
      changes.add('objects');
    }
    for (const name of new Set([...oldObjects.keys(), ...newObjects.keys()])) {
      const oldObject = oldObjects.get(name), newObject = newObjects.get(name);
      const wasVisible = !!oldObject && visibleObject(oldObject, oldVisible);
      const isVisible = !!newObject && visibleObject(newObject, newVisible);
      if (wasVisible !== isVisible) {
        changes.add('objects');
        changes.add('geometry');
      }
      if (!oldObject || !newObject) {
        const { mesh } = oldObject ?? newObject;
        if (mesh.activeElement || Object.values(mesh.selection ?? {}).some(indices => indices.length)) changes.add('selection');
        continue;
      }
      if ((oldObject.type ?? 'MESH') !== (newObject.type ?? 'MESH') || !sameValue(oldObject.collections, newObject.collections) ||
          oldObject.activeModifier !== newObject.activeModifier || !sameValue(oldObject.modifiers, newObject.modifiers) ||
          !sameValue(oldObject.materialSlots, newObject.materialSlots)) changes.add('objects');
      if (selectionFields.some(key => !sameValue(oldObject.mesh[key], newObject.mesh[key]))) changes.add('selection');
      if (!sameValue(worldTransform(before, oldObject), worldTransform(after, newObject)) ||
          !sameValue(oldObject.location, newObject.location) || !sameValue(oldObject.rotation, newObject.rotation) ||
          !sameValue(oldObject.scale, newObject.scale)) changes.add('transform');
      if (!changes.has('geometry') && !sameValue(this._geometryInputs(before, oldObject, oldObjects),
        this._geometryInputs(after, newObject, newObjects))) changes.add('geometry');
    }
    return changes;
  }

  _syncCacheMode() {
    if (this._cacheMode === 'EDIT' && this.state.mode !== 'EDIT') {
      this._modifierEvaluationCache.dropIncrementalState();
      for (const [name, cached] of this._displayCache) {
        clearDisplayIncrementalState(cached.display);
        this._modifierEvaluationCache.setAuxiliaryBytes(name, 0);
      }
    }
    this._cacheMode = this.state.mode;
  }

  _visibilityFor(collections) {
    let visible = this._collectionVisibility.get(collections);
    if (!visible) {
      visible = collectionVisibility(collections);
      this._collectionVisibility.set(collections, visible);
    }
    return visible;
  }

  _buildDisplayGeometry(name, mesh, slots, materials, retainIncrementalState) {
    const display = displayGeometry(mesh, slots, materials, retainIncrementalState);
    if (display.incrementalBytes && !this._modifierEvaluationCache.setAuxiliaryBytes(name, display.incrementalBytes)) {
      clearDisplayIncrementalState(display);
    } else if (!display.incrementalBytes) {
      this._modifierEvaluationCache.setAuxiliaryBytes(name, 0);
    }
    return display;
  }

  listCommands(filter) {
    return commandsMatching(filter).map(command => commandInfo(command, this.state));
  }

  describeCommand(id) {
    const command = findCommand(id);
    return command ? commandInfo(command, this.state) : null;
  }

  describeModifier(type) {
    return clone(modifierDescriptors(type));
  }

  createView(options = {}) {
    const view = new FormaView(options, () => {
      if (this.view === view) this._emitChange('view', new Set(['view']));
    });
    this.view = view;
    this._emitChange('view', new Set(['view']));
    return view;
  }

  viewSelected(view = this.view, options) {
    if (!view) throw new TypeError('Create a view before framing the selection');
    return this._frameView(view, options, frameViewSelected);
  }

  viewAll(view = this.view, options) {
    if (!view) throw new TypeError('Create a view before framing the scene');
    return this._frameView(view, options, frameViewAll);
  }

  _frameView(view, options, frame) {
    const revision = view._revision;
    const result = frame(this, view, options);
    if (view !== this.view && view._revision !== revision) this._emitChange('view', new Set(['view']));
    return result;
  }

  pick(view, position, options = {}) {
    if (!view?.worldToScreen) { options = position ?? {}; position = view; view = this.view; }
    if (!view) throw new TypeError('Create a view before picking');
    return this._observe('select', () => pickAt(this, view, position, options));
  }
  selectBox(view, rect, options = {}) {
    if (!view?.worldToScreen) { options = rect ?? {}; rect = view; view = this.view; }
    if (!view) throw new TypeError('Create a view before selecting');
    return this._observe('select', () => selectBox(this, view, rect, options));
  }
  selectCircle(view, center, radius, options = {}) {
    if (!view?.worldToScreen) {
      options = radius && typeof radius === 'object' ? radius : {};
      radius = center;
      center = view;
      view = this.view;
    }
    if (!view) throw new TypeError('Create a view before selecting');
    return this._observe('select', () => selectCircle(this, view, center, radius, options));
  }
  selectLasso(view, points, options = {}) {
    if (!view?.worldToScreen) { options = points ?? {}; points = view; view = this.view; }
    if (!view) throw new TypeError('Create a view before selecting');
    return this._observe('select', () => selectLasso(this, view, points, options));
  }
  selectAll(action = 'SELECT') {
    return this._observe('select', () =>
      this.execute(this.state.mode === 'OBJECT' ? 'object.select_all' : 'mesh.select_all', { action }));
  }

  beginTransform(kind, pointer, options = {}) {
    return this._observe('transform', () => {
      this._transformSession = new TransformSession(this, kind, pointer, options);
      return this._transformSession;
    });
  }

  /** Starts a brush stroke in Sculpt Mode: add samples as the pointer moves, then confirm or cancel. */
  beginSculptStroke(params = {}) {
    return new SculptStrokeSession(this, params);
  }

  /** In Sculpt Mode, the active object's triangles in world space and its mask, for the viewport overlay. */
  sculptOverlay() {
    return sculptOverlay(this);
  }

  execute(id, params = {}, context = {}) {
    try {
      const { command, supplied } = prepareCommand(id, params, this.state);
      return this._observe('execute', () => this._executeCommand(command, supplied, context));
    } catch (error) {
      throw commandError(id, error);
    }
  }

  _executeCommand(command, supplied, context, adjusting = false) {
    const before = this.state;
    const { id, label } = command;
    const merged = mergeCommandParams(command, command.defaults, supplied);
    const commandContext = { ...context };
    this.state = forkDocument(before);
    command.resolveDefaults?.(this, merged, supplied);
    const value = command.run(this, merged, context);
    syncLinkedData(before, this.state);
    this.state = normalizeCommandResult(before, this.state);
    const result = commandResult(id, value, this.state);
    const patch = captureHistory(before, this.state);
    if (!hasHistoryChanges(patch) && !adjusting) return result;
    const entry = { label, patch, bytes: patch.beforeBytes };
    const repeat = { id, params: clone(merged), context: commandContext, entry,
      snapshot: freezeCopy({ id, label, params: merged }) };
    this._clearRedo();
    this._dropUnstackedLastCommand();
    if (this._pushUndo(entry)) this.lastCommand = repeat;
    else if (this.historyLimit === 0 && entry.bytes <= this.historyBudgetBytes) {
      entry.lastOnly = true;
      this.historyMemoryBytes += entry.bytes;
      this.lastCommand = repeat;
    }
    return result;
  }

  undo() {
    if (!this.undoStack.length) return false;
    return this._observe('undo', () => {
      const entry = this.undoStack.pop();
      this.state = applyHistory(this.state, entry.patch, 'before');
      entry.bytes = entry.patch.afterBytes;
      this.historyMemoryBytes += entry.bytes - entry.patch.beforeBytes;
      this.redoStack.push(entry);
      this._trimHistoryBudget();
      return true;
    });
  }

  redo() {
    if (!this.redoStack.length) return false;
    return this._observe('redo', () => {
      const entry = this.redoStack.pop();
      this.state = applyHistory(this.state, entry.patch, 'after');
      this.historyMemoryBytes += entry.patch.beforeBytes - entry.bytes;
      entry.bytes = entry.patch.beforeBytes;
      this.undoStack.push(entry);
      while (this.undoStack.length > this.historyLimit) this._discardUndoOldest();
      this._trimHistoryBudget();
      return true;
    });
  }

  redoLast(params = {}) {
    const last = this.lastCommand;
    if (!last) throw new FormaCommandError(null, new Error('There is no last command to adjust'));
    try {
      const { entry } = last;
      const original = this.state;
      const wasOnUndo = entry === this.undoStack.at(-1);
      const wasApplied = wasOnUndo || entry.lastOnly;
      let before = original;
      if (wasApplied) before = applyHistory(original, entry.patch, 'before');
      else {
        const redoIndex = this.redoStack.indexOf(entry);
        if (redoIndex >= 0) {
          for (let index = this.redoStack.length - 1; index > redoIndex; index--) {
            before = applyHistory(before, this.redoStack[index].patch, 'after');
          }
        }
      }
      // Resolve context-dependent choices against the document the command will rerun on.
      const { command, supplied } = prepareCommand(last.id, params, before, last.params);
      return this._observe('redoLast', () => {
        const canReuse = wasApplied && !this.redoStack.length;
        const undo = canReuse ? this.undoStack.slice() : null;
        const historyBytes = this.historyMemoryBytes;
        if (wasOnUndo) this.undoStack.pop();
        if (wasApplied) this.historyMemoryBytes -= entry.bytes;
        this.state = before;
        this.lastCommand = null;
        const result = this._executeCommand(command, supplied, last.context, true);
        this.state = normalizeCommandResult(original, this.state);
        if (canReuse && original === this.state && sameValue(last.params, this.lastCommand?.params)) {
          this.undoStack = undo;
          this.lastCommand = last;
          this.historyMemoryBytes = historyBytes;
        }
        return result;
      });
    } catch (error) {
      throw commandError(last.id, error);
    }
  }

  meshes({ frame = 1 } = {}) {
    this._syncCacheMode();
    const visible = this._visibilityFor(this.state.collections);
    const byName = new Map(this.state.objects.map(object => [object.name, object]));
    const objects = this.state.objects.filter(object => visibleObject(object, visible));
    const visibleNames = new Set(objects.map(object => object.name));
    for (const name of this._baseMeshCache.keys()) if (!visibleNames.has(name)) {
      this._displayCache.delete(name);
      this._instanceCache.delete(name);
      this._baseMeshCache.delete(name);
      this._modifierEvaluationCache.deleteNamespace(name);
    }
    return objects.map(object => {
      const display = this._displayObjectFor(object, byName);
      const transform = worldTransform(this.state, object);
      const geometry = this._displayGeometryFor({ ...display, ...transform }, frame, byName);
      return { name: object.name,
        location: [...transform.location], rotation: [...transform.rotation], scale: [...transform.scale],
        active: object.name === this.state.active, selected: this.state.selected.includes(object.name),
        materialSlots: clone(display.materialSlots ?? []),
        positions: geometry.positions, normals: geometry.normals, indices: geometry.indices,
        groups: geometry.groups,
        ...(geometry.uv ? { uv: geometry.uv } : {}) };
    });
  }

  evaluatedMesh(name, { frame = 1 } = {}) {
    this._syncCacheMode();
    const byName = new Map(this.state.objects.map(object => [object.name, object]));
    const object = byName.get(name);
    if (!object) throw new RangeError(`Unknown Forma object: ${String(name)}`);
    if ((object.type ?? 'MESH') !== 'MESH') throw new RangeError(`Forma object is not a mesh: ${object.name}`);
    const transform = worldTransform(this.state, object);
    const display = { ...this._displayObjectFor(object, byName), ...transform };
    const inputs = this._evaluationInputsFor(display, byName);
    const { mesh } = this._evaluateFor(display, frame, byName, inputs, true);
    return { object: object.name, ...packEvaluatedTopology(mesh, transform,
      inputs.settings.length ? [] : display.mesh.edges) };
  }

  _cacheId(value) {
    if (!value || typeof value !== 'object') return String(value);
    let id = this._cacheIds.get(value);
    if (!id) { id = this._nextCacheId++; this._cacheIds.set(value, id); }
    return `#${id}`;
  }

  _cacheToken(value, depth = 0) {
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';
    if (typeof value !== 'object') return `${typeof value}:${String(value)}`;
    if (ArrayBuffer.isView(value)) return `${this._cacheId(value)}:${value.length}`;
    if (Array.isArray(value)) {
      if (value.length <= 32 && value.every(item => item == null || ['string', 'number', 'boolean'].includes(typeof item))) {
        return `[${value.map(item => this._cacheToken(item)).join('|')}]`;
      }
      if (value.length <= 512 && value.every(item => item && typeof item === 'object' && !ArrayBuffer.isView(item))) {
        return `[${value.map(item => this._cacheToken(item, depth + 1)).join('|')}]`;
      }
      return `${this._cacheId(value)}:${value.length}`;
    }
    const keys = Object.keys(value).sort();
    if (depth >= 2 || keys.length > 64) return `${this._cacheId(value)}:${keys.length}`;
    return `{${keys.map(key => `${key}=${key === 'bind_data' ? this._cacheId(value[key]) : this._cacheToken(value[key], depth + 1)}`).join('|')}}`;
  }

  _dependencyNames(object, byName) {
    const found = new Set();
    const inspect = value => {
      if (!value || typeof value !== 'object') return;
      for (const [key, item] of Object.entries(value)) {
        if (['object', 'target', 'target_object', 'object_from', 'object_to', 'mirror_object', 'projector'].includes(key)) {
          const name = typeof item === 'string' ? item : item?.name;
          if (byName.has(name)) found.add(name);
        }
        if (key === 'targets' && Array.isArray(item)) for (const target of item) {
          const name = typeof target === 'string' ? target : target?.name;
          if (byName.has(name)) found.add(name);
        }
        if (key === 'settings' && item && typeof item === 'object') inspect(item);
      }
    };
    for (const modifier of evaluatedModifiers(object)) inspect(modifier);
    return [...found].sort();
  }

  _dependencyInputs(scene, object, byName, ancestors = new Set([object.name])) {
    const operands = booleanOperands(object);
    return this._dependencyNames(object, byName).map(name => {
      const target = byName.get(name);
      const { topology, position, attributes } = this._ensureEditMeshVersion(target.mesh);
      const evaluated = operands.has(name) && !ancestors.has(name) && hasEvaluatedMesh(target)
        ? [modifierSettings(target), this._dependencyInputs(scene, target, byName, new Set(ancestors).add(name))]
        : null;
      return [name, topology, position, attributes, worldTransform(scene, target), evaluated];
    });
  }

  _geometryInputs(scene, object, byName, seen = new Set()) {
    const dependencies = this._dependencyInputs(scene, object, byName);
    return [
      this._ensureEditMeshVersion(object.mesh), modifierSettings(object),
      (object.materialSlots ?? []).map(slot => materialAt(scene.materials, slot)),
      dependencies, dependencies.length ? worldTransform(scene, object) : null,
      this._instanceInputs(scene, object, byName, seen),
    ];
  }

  _instanceInputs(scene, object, byName, seen = new Set()) {
    const collection = object.instanceCollection;
    if (!collection || seen.has(collection)) return null;
    const nextSeen = new Set(seen).add(collection);
    return collectionMembers(scene, collection).filter(member => member !== object && !member.hidden).map(member => [
      worldTransform(scene, member), this._geometryInputs(scene, member, byName, nextSeen),
    ]);
  }

  _displayObjectFor(object, byName) {
    if (!object.instanceCollection) return object;
    const inputs = this._geometryInputs(this.state, object, byName);
    const cached = this._instanceCache.get(object.name);
    if (cached && sameValue(cached.inputs, inputs)) return cached.display;
    const display = displayObject(this.state, object);
    this._instanceCache.set(object.name, { inputs, display });
    return display;
  }

  _ensureEditMeshVersion(mesh) {
    let version = mesh && this._editMeshVersions.get(mesh);
    if (!version) {
      version = { topology: this._nextMeshTopologyVersion++, position: this._nextMeshPositionVersion++,
        attributes: this._nextMeshAttributeVersion++ };
      if (mesh && typeof mesh === 'object') this._editMeshVersions.set(mesh, version);
    }
    return version;
  }

  _syncEditMeshVersions(before, after) {
    const previous = new Map((before.objects ?? []).map(object => [object.name, object]));
    for (const object of after.objects ?? []) {
      const prior = previous.get(object.name);
      if (this._editMeshVersions.has(object.mesh)) continue;
      const oldVersion = prior ? this._ensureEditMeshVersion(prior.mesh) : null;
      const { mesh } = object;
      const oldMesh = prior?.mesh;
      const sameTopology = oldMesh?.verts.length === mesh.verts.length &&
        oldMesh.edges === mesh.edges && oldMesh.faces === mesh.faces;
      const sameTopologyAndAttributes = sameTopology && this._sameMeshAttributes(oldMesh, mesh);
      const version = sameTopologyAndAttributes
        ? oldMesh.verts === mesh.verts ? { ...oldVersion } : { ...oldVersion, position: this._nextMeshPositionVersion++ }
        : { topology: this._nextMeshTopologyVersion++, position: this._nextMeshPositionVersion++,
          attributes: this._nextMeshAttributeVersion++ };
      this._editMeshVersions.set(mesh, version);
    }
  }

  _sameMeshAttributes(before, after) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    if ([...keys].every(key => key === 'verts' || selectionFields.includes(key) || Object.is(before[key], after[key]))) {
      return true;
    }
    if (before.verts !== after.verts) return false;
    // Edit operators can rewrite the same attributes in their canonical form.
    return sameValue(meshGeometryFields(fromEdit(before)), meshGeometryFields(fromEdit(after)));
  }

  _baseMeshFor(object, versions, displayOnly) {
    const edit = object.mesh;
    let cached = this._baseMeshCache.get(object.name);
    if (!cached || cached.topologyVersion !== versions.topology || cached.attributeVersion !== versions.attributes ||
        (!displayOnly && cached.displayOnly)) {
      const mesh = fromEdit(edit, {}, { displayOnly });
      cached = { mesh, verts: edit.verts, displayOnly, topologyVersion: versions.topology,
        attributeVersion: versions.attributes, positionVersion: versions.position };
      this._baseMeshCache.set(object.name, cached);
      return { ...cached, changedVertices: null };
    }

    if (cached.positionVersion === versions.position) return { ...cached, changedVertices: null };
    const changedVertices = new Set();
    const verts = edit.verts;
    for (let index = 0; index < verts.length; index++) {
      const point = verts[index], previous = cached.verts[index];
      if (point === previous || (point[0] === previous[0] && point[1] === previous[1] && point[2] === previous[2])) continue;
      const id = cached.mesh.indexMap.verts[index];
      cached.mesh.verts.get(id).set(point);
      changedVertices.add(id);
    }
    cached.verts = verts;
    cached.positionVersion = versions.position;
    return { ...cached, changedVertices };
  }

  _evaluationInputsFor(object, byName) {
    const mesh = object.mesh;
    const dependencyInputs = this._dependencyInputs(this.state, object, byName);
    const scope = dependencyInputs.length
      ? `${JSON.stringify(dependencyInputs)}:${this._cacheToken(object.location)}:${this._cacheToken(object.rotation)}:${this._cacheToken(object.scale)}`
      : '[]';
    const versions = this._ensureEditMeshVersion(mesh);
    const settings = modifierSettings(object);
    const baseVersion = `${versions.topology}:${versions.attributes}`;
    return { dependencyInputs, scope, versions, settings, baseVersion };
  }

  _evaluateFor(object, frame, byName, inputs, preserveEdges = false) {
    const { dependencyInputs, scope, versions, settings, baseVersion } = inputs;
    const base = this._baseMeshFor(object, versions, !settings.length);
    const displayOnly = !preserveEdges || !needsFullEdges(base.mesh, settings);
    const retainIncrementalState = this.state.mode === 'EDIT' && object.name === this.state.active;
    const booleanTargets = new Map();
    const targets = dependencyInputs.map(([name, , , , transform, evaluated]) => {
      const target = byName.get(name);
      const mesh = fromEdit(target.mesh);
      mesh.transform = transform;
      const input = { ...target, mesh, transform };
      if (evaluated) {
        const operand = evaluateBooleanOperand(this.state, target, mesh, frame, new Set([object.name]));
        booleanTargets.set(name, { ...input, mesh: operand });
      }
      return input;
    });
    // The scope versions the target geometry and transforms. Use source identities
    // for other target properties instead of hashing the rebuilt target meshes.
    const targetToken = dependencyInputs.map(([name]) => this._cacheId(byName.get(name))).join(',');
    return evaluateModifierStack(object, base.mesh, frame, displayOnly, {
      evaluationCache: this._modifierEvaluationCache,
      cacheNamespace: object.name,
      cacheBaseVersion: baseVersion,
      cacheBasePositionVersion: versions.position,
      changedVertices: base.changedVertices,
      retainIncrementalState,
      cacheScope: scope,
      targets,
      booleanTargets,
      modifierCacheToken: modifier => this._cacheToken(targets.length ? { ...modifier, targets: targetToken } : modifier),
    });
  }

  _displayGeometryFor(object, frame, byName) {
    const materials = this.state.materials ?? [];
    const slots = object.materialSlots ?? [];
    const inputs = this._evaluationInputsFor(object, byName);
    const { baseVersion, settings, scope, versions } = inputs;
    const key = [frame, baseVersion, settings, slots.map(slot => materialAt(materials, slot)), scope];
    const cached = this._displayCache.get(object.name);
    const sameInputs = cached && sameValue(cached.key, key);
    if (sameInputs && cached.positionVersion === versions.position) return cached.display;

    const retainIncrementalState = this.state.mode === 'EDIT' && object.name === this.state.active;
    const evaluated = this._evaluateFor(object, frame, byName, inputs);
    const evaluatedTopologyVersion = evaluated.updateInfo?.topologyVersion ?? (sameInputs ? cached.key : key);
    const hasIncrementalState = cached?.display.faceRecords && cached.display.facesByVertex;
    let display;
    if (sameInputs && hasIncrementalState && evaluatedTopologyVersion === cached.evaluatedTopologyVersion &&
        evaluated.updateInfo?.dirtyVertices) {
      refreshDisplayGeometry(cached.display, evaluated.mesh, evaluated.updateInfo.dirtyVertices,
        evaluated.updateInfo.displayAttributesChanged);
      display = { ...cached.display };
    } else {
      if (cached) clearDisplayIncrementalState(cached.display);
      this._modifierEvaluationCache.setAuxiliaryBytes(object.name, 0);
      display = this._buildDisplayGeometry(object.name, evaluated.mesh, slots, materials,
        retainIncrementalState || (sameInputs && !hasIncrementalState));
    }
    this._displayCache.set(object.name, { key: sameInputs ? cached.key : key, display,
      positionVersion: versions.position, evaluatedTopologyVersion });
    return display;
  }

  editOverlay() {
    if (this.state.mode !== 'EDIT') return null;
    const object = this.state.objects.find(item => item.name === this.state.active);
    if (!object) return null;
    const mesh = object.mesh;
    const cached = (domain, rows, pack) => {
      const cache = this._overlayCache[domain];
      if (!cache.has(rows)) cache.set(rows, pack(rows));
      return cache.get(rows);
    };
    const selected = domain => {
      const indices = mesh.selection?.[domain];
      return indices ? [...cached('selection', indices, values => [...new Set(values)].sort((a, b) => a - b))] : [];
    };
    return { object: object.name, selectMode: this.state.selectMode,
      positions: cached('verts', mesh.verts, rows => packRows(rows, Float32Array, rows.length * 3)),
      edgePairs: cached('edges', mesh.edges, rows => packRows(rows, Uint32Array, rows.length * 2)),
      ...cached('faces', mesh.faces, packFaces),
      vertices: selected('verts'), edges: selected('edges'), faces: selected('faces'),
      hidden: { verts: [...(mesh.hidden?.verts ?? [])], edges: [...(mesh.hidden?.edges ?? [])],
        faces: [...(mesh.hidden?.faces ?? [])] },
      activeElement: clone(mesh.activeElement ?? null) };
  }

  saveDesign(metadata) {
    const designMetadata = metadata === undefined ? this._designMetadata : { ...this._designMetadata, ...metadata };
    return saveLibraryProject(this.state, designMetadata, this._designFields);
  }

  loadDesign(text) {
    return this._observe('load', () => {
      const { scene, metadata, fields } = loadLibraryProject(text);
      this.state = normalizeCommandResult(this.state, normalizeDocument(scene));
      this._designMetadata = metadata;
      this._designFields = fields;
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      this.lastCommand = null;
      this.historyMemoryBytes = 0;
      return clone(this.state);
    });
  }

  _pushUndo(entry) {
    if (!this.historyLimit || entry.bytes > this.historyBudgetBytes) return false;
    this.undoStack.push(entry);
    this.historyMemoryBytes += entry.bytes;
    while (this.undoStack.length > this.historyLimit) this._discardUndoOldest();
    this._trimHistoryBudget();
    return true;
  }

  _clearRedo() {
    for (const entry of this.redoStack) this.historyMemoryBytes -= entry.bytes;
    this.redoStack.length = 0;
    this.historyMemoryBytes = Math.max(0, this.historyMemoryBytes);
  }

  _dropUnstackedLastCommand() {
    const entry = this.lastCommand?.entry;
    if (entry?.lastOnly) this.historyMemoryBytes -= entry.bytes;
    this.lastCommand = null;
    this.historyMemoryBytes = Math.max(0, this.historyMemoryBytes);
  }

  _discardUndoOldest() {
    const entry = this.undoStack.shift();
    if (!entry) return;
    this.historyMemoryBytes -= entry.bytes;
    if (this.lastCommand?.entry === entry) this.lastCommand = null;
  }

  _trimHistoryBudget() {
    while (this.historyMemoryBytes > this.historyBudgetBytes) {
      if (this.undoStack.length) this._discardUndoOldest();
      else if (this.redoStack.length) {
        const entry = this.redoStack.pop();
        this.historyMemoryBytes -= entry.bytes;
        if (this.lastCommand?.entry === entry) this.lastCommand = null;
      } else if (this.lastCommand?.entry?.lastOnly) {
        this.historyMemoryBytes -= this.lastCommand.entry.bytes;
        this.lastCommand = null;
      } else break;
    }
    this.historyMemoryBytes = Math.max(0, this.historyMemoryBytes);
  }

  exportBytes(format, objects) {
    const selected = objects == null ? this.state.objects : this.state.objects.filter(object =>
      objects.includes(object.name) || objects.includes(object));
    const scene = { ...this.state, objects: selected };
    const kind = String(format).toLowerCase();
    if (kind === 'obj') return new TextEncoder().encode(exportOBJ(scene));
    if (kind === 'glb') return exportGLB(scene);
    if (kind === 'stl') {
      const visible = this._visibilityFor(this.state.collections);
      const meshes = selected.filter(object => (object.type ?? 'MESH') === 'MESH' && visibleObject(object, visible))
        .map(object => {
          const [x, y, z] = worldTransform(this.state, object).scale;
          return { ...this.evaluatedMesh(object.name), flipWinding: x * y * z < 0 };
        });
      return exportSTL(meshes, this.state.units);
    }
    throw new RangeError(`Unsupported export format: ${format}`);
  }

  importBytes(format, bytes) {
    const kind = String(format).toLowerCase();
    const imported = kind === 'obj' ? importOBJ(new TextDecoder().decode(bytes)) :
      kind === 'glb' ? importGLB(bytes) : null;
    if (!imported) throw new RangeError(`Unsupported import format: ${format}`);
    return this._observe('import', () => {
      const before = this.state;
      this.state = forkDocument(before);
      const currentNames = new Set(this.state.objects.map(object => object.name));
      const materialOffset = this.state.materials?.length ?? 0;
      const added = imported.objects.map((source, index) => {
        const object = { ...source, mesh: normalizeMesh(source.mesh) };
        if (object.materialSlots?.length) object.materialSlots = object.materialSlots.map(slot =>
          Number.isInteger(slot) ? slot + materialOffset : slot);
        const base = object.name ?? `Object${index + 1}`;
        let name = base, suffix = 1;
        while (currentNames.has(name)) name = `${base}.${String(suffix++).padStart(3, '0')}`;
        currentNames.add(name);
        return normalizeCommandObject({ ...object, name }, index);
      });
      this.state.objects.push(...added);
      this.state.collections.push(...(imported.collections ?? []));
      if (imported.materials?.length) this.state.materials = [...(this.state.materials ?? []), ...imported.materials];
      this.state.mode = 'OBJECT';
      this.state.active = added.at(-1)?.name ?? this.state.active;
      this.state.selected = added.map(object => object.name);
      const patch = captureHistory(before, this.state);
      if (hasHistoryChanges(patch)) {
        this._clearRedo();
        this._dropUnstackedLastCommand();
        this._pushUndo({ label: 'Import', patch, bytes: patch.beforeBytes });
      }
      return clone(added);
    });
  }
}

export { normalizeDocument };
