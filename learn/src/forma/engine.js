import { Mesh, fromEdit, toEdit, cornerNormals, polygonNormalInto } from '../mesh.js';
import { ModifierEvaluationCache, ModifierStack } from '../modifiers/stack.js';
import { exportOBJ, importOBJ } from '../io/obj.js';
import { exportGLB } from '../io/gltf.js';
import { importGLB } from '../io/gltf-import.js';
import { loadLibraryProject, saveLibraryProject } from '../io/project.js';
import { createMaterial } from '../materials/material.js';
import { clipNgon } from '../modifiers/polyfill.js';
import { commandsMatching, commandInfo, findCommand } from './commands.js';
import { FormaCommandError, FormaParameterError, mergeCommandParams, validateCommandParams } from './command-validation.js';
import { FormaView, viewAll as frameViewAll, viewSelected as frameViewSelected } from './view.js';
import { pickAt, selectBox, selectCircle, selectLasso } from './picking.js';
import { TransformSession } from './transform-session.js';
import { displayObject, syncLinkedData, worldTransform } from './object-scene.js';
import { forkDocument } from './state.js';
import { applyHistory, captureHistory, sameObjectState } from './history.js';

const clone = value => structuredClone(value);
const identity = { location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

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
  return document;
}

function sameArrayValues(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
    a.every((value, index) => Object.is(value, b[index]));
}

function positionOnlyMeshChange(before, after) {
  if (!before || !after || before === after || !Array.isArray(before.verts) || !Array.isArray(after.verts) ||
      before.verts.length !== after.verts.length) return null;
  const keys = Object.keys(before);
  if (keys.length !== Object.keys(after).length || keys.some(key => !Object.hasOwn(after, key) ||
      key !== 'verts' && !Object.is(before[key], after[key]))) return null;
  let changed = false;
  for (let index = 0; index < before.verts.length; index++) {
    changed ||= before.verts[index] !== after.verts[index];
  }
  return changed ? true : null;
}

function normalizeCommandObject(source, index) {
  let mesh = source.mesh;
  if (mesh instanceof Mesh) mesh = toEdit(mesh);
  if (!mesh || !Array.isArray(mesh.verts) || !Array.isArray(mesh.faces)) {
    throw new TypeError('Each Forma object needs a mesh with verts and faces arrays');
  }
  if (!Array.isArray(mesh.edges) || !mesh.selection) mesh = { ...mesh,
    edges: mesh.edges ?? [], selection: mesh.selection ?? { verts: [], edges: [], faces: [] } };
  const collections = Array.isArray(source.collections) ? [...new Set(source.collections)]
    : [source.collection ?? null];
  const materialSlots = clone(source.materialSlots ?? mesh.materialSlots ?? []);
  if (!Array.isArray(mesh.materialSlots) || !sameArrayValues(mesh.materialSlots, materialSlots)) {
    mesh = { ...mesh, materialSlots: clone(materialSlots) };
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
  const priorObjects = previous.objects ?? [];
  const objects = (result.objects ?? []).map((object, index) => {
    const prior = priorObjects[index];
    if (prior?.name === object.name && sameObjectState(prior, object)) return prior;
    if (prior?.name === object.name && positionOnlyMeshChange(prior.mesh, object.mesh)) {
      const normalized = normalizeCommandObject(object, index);
      normalized.mesh = object.mesh;
      return normalized;
    }
    return normalizeCommandObject(object, index);
  });
  return { ...result, objects,
    collections: (result.collections ?? []).map(collection => ({ ...collection,
      hidden: Boolean(collection.hidden), excluded: Boolean(collection.excluded ?? collection.exclude),
      parent: collection.parent ?? null })),
    materials: result.materials ?? [], active: result.active ?? null,
    selected: [...(result.selected ?? [])], mode: result.mode ?? 'OBJECT',
    selectMode: result.selectMode ?? 'VERT', cursor: [...(result.cursor ?? [0, 0, 0])] };
}

function visibleObject(object, collections) {
  if (object.hidden) return false;
  const byName = new Map(collections.map(collection => [collection.name, collection]));
  const memberships = object.collections ?? [object.collection ?? null];
  if (!memberships.length) return false;
  return memberships.some(name => {
    const visited = new Set();
    for (let collection = byName.get(name); collection; collection = byName.get(collection.parent)) {
      if (collection.hidden || collection.excluded || visited.has(collection.name)) return false;
      visited.add(collection.name);
    }
    return name == null || byName.has(name);
  });
}

function evaluatedMesh(object, base, frame = 1, evaluationContext = {}) {
  const transform = { location: [...object.location], rotation: [...object.rotation], scale: [...object.scale] };
  base.transform = transform;
  const stack = new ModifierStack(base, { evaluationCache: evaluationContext.evaluationCache });
  for (const modifier of object.modifiers ?? []) {
    if (modifier.type === 'PARTICLE_SYSTEM') continue;
    const settings = evaluationContext.targets?.length
      ? { ...modifier, targets: evaluationContext.targets } : modifier;
    const entry = stack.add(modifier.type, settings);
    entry.name = modifier.name;
    entry.show_viewport = modifier.show_viewport ?? true;
  }
  let updateInfo = null;
  const mesh = stack.evaluate({ ...evaluationContext, frame, consumeBase: true, displayOnly: true,
    onPositionUpdate: info => { updateInfo = info; } });
  return { mesh, updateInfo };
}

function displayGeometry(mesh, materialSlots = [], materials = [], retainIncrementalState = false) {
  const groups = new Map();
  const flatNormals = !mesh.smoothFaces?.size && !mesh.customNormals?.size;
  const normalByFace = flatNormals ? null : cornerNormals(mesh);
  for (const [faceId, cycle] of mesh.faces) {
    const corners = mesh.uvLayers?.get(mesh.activeUVLayer)?.get(faceId);
    const materialIndex = mesh.materialIndices?.get(faceId) ?? 0;
    let group = groups.get(materialIndex);
    if (!group) groups.set(materialIndex, group = { materialIndex, count: 0, hasUV: false });
    group.count += cycle.length <= 3 ? cycle.length : (cycle.length - 2) * 3;
    for (let corner = 0; corner < cycle.length; corner++) group.hasUV ||= Boolean(corners?.[corner]);
  }

  const orderedGroups = [...groups.values()].sort((a, b) => a.materialIndex - b.materialIndex);
  const vertexCount = orderedGroups.reduce((sum, group) => sum + group.count, 0);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(vertexCount);
  const hasUV = orderedGroups.some(group => group.hasUV);
  const uv = hasUV ? new Float32Array(vertexCount * 2) : null;
  const flatNormal = flatNormals ? new Float64Array(3) : null;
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
    const corners = mesh.uvLayers?.get(mesh.activeUVLayer)?.get(faceId);
    const materialIndex = mesh.materialIndices?.get(faceId) ?? 0;
    const group = groups.get(materialIndex);
    const cornerNormalsForFace = flatNormals
      ? polygonNormalInto(mesh, cycle, flatNormal) : normalByFace.get(faceId) ?? cycle.map(() => [0, 0, 1]);
    let cursor = group.cursor;
    const faceStart = cursor;
    const emittedCorners = retainIncrementalState ? [] : null;
    if (cycle.length <= 3) {
      for (let corner = 0; corner < cycle.length; corner++) {
        const point = mesh.verts.get(cycle[corner]), positionOffset = cursor * 3;
        positions[positionOffset] = point[0]; positions[positionOffset + 1] = point[1]; positions[positionOffset + 2] = point[2];
        if (flatNormals) {
          normals[positionOffset] = cornerNormalsForFace[0];
          normals[positionOffset + 1] = cornerNormalsForFace[1];
          normals[positionOffset + 2] = cornerNormalsForFace[2];
        } else {
          const normal = cornerNormalsForFace[corner];
          normals[positionOffset] = normal[0]; normals[positionOffset + 1] = normal[1]; normals[positionOffset + 2] = normal[2];
        }
        indices[cursor] = cursor;
        emittedCorners?.push(corner);
        const value = corners?.[corner];
        if (uv) {
          const uvOffset = cursor * 2;
          if (value) { uv[uvOffset] = value[0]; uv[uvOffset + 1] = value[1]; }
        }
        cursor++;
      }
    } else {
      const points = cycle.map(vertex => Array.from(mesh.verts.get(vertex)));
      const triangles = clipNgon(cycle.map((_, index) => index), points);
      for (const triangle of triangles) for (const corner of triangle) {
        const point = mesh.verts.get(cycle[corner]), positionOffset = cursor * 3;
        positions[positionOffset] = point[0]; positions[positionOffset + 1] = point[1]; positions[positionOffset + 2] = point[2];
        if (flatNormals) {
          normals[positionOffset] = cornerNormalsForFace[0];
          normals[positionOffset + 1] = cornerNormalsForFace[1];
          normals[positionOffset + 2] = cornerNormalsForFace[2];
        } else {
          const normal = cornerNormalsForFace[corner];
          normals[positionOffset] = normal[0]; normals[positionOffset + 1] = normal[1]; normals[positionOffset + 2] = normal[2];
        }
        indices[cursor] = cursor;
        emittedCorners?.push(corner);
        const value = corners?.[corner];
        if (uv && value) {
          const uvOffset = cursor * 2;
          uv[uvOffset] = value[0]; uv[uvOffset + 1] = value[1];
        }
        cursor++;
      }
    }
    group.cursor = cursor;
    if (faceRecords) {
      faceRecords.set(faceId, { start: faceStart, corners: emittedCorners });
      emittedCornerCount += emittedCorners.length;
      faceCornerCount += cycle.length;
      for (const vertex of cycle) {
        let incident = facesByVertex.get(vertex);
        if (!incident) facesByVertex.set(vertex, incident = new Set());
        incident.add(faceId);
      }
    }
  }
  const materialFor = index => {
    const slot = materialSlots[index];
    if (slot == null) return null;
    if (Number.isInteger(slot)) return materials[slot] ?? null;
    if (typeof slot === 'string') return materials.find(material => material.name === slot) ?? null;
    return slot;
  };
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
  for (const faceId of affectedFaces) {
    const cycle = mesh.faces.get(faceId), record = display.faceRecords.get(faceId);
    if (!cycle || !record) continue;
    // N-gon tessellation can choose a different diagonal after coordinates
    // move even though the mesh topology is unchanged. Refresh the corner
    // order for each affected face along with its positions and normals.
    record.corners = cycle.length <= 3 ? cycle.map((_, index) => index)
      : clipNgon(cycle.map((_, index) => index), cycle.map(vertex => Array.from(mesh.verts.get(vertex)))).flat();
    const faceNormal = display.flatNormals ? polygonNormalInto(mesh, cycle, flatNormal)
      : normalByFace.get(faceId) ?? cycle.map(() => [0, 0, 1]);
    for (let index = 0; index < record.corners.length; index++) {
      const corner = record.corners[index], vertex = cycle[corner], target = record.start + index;
      const point = mesh.verts.get(vertex), position = target * 3;
      display.positions[position] = point[0];
      display.positions[position + 1] = point[1];
      display.positions[position + 2] = point[2];
      const normal = display.flatNormals ? faceNormal : faceNormal[corner];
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
    const isDocument = Array.isArray(options?.objects) || Array.isArray(options?.collections);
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
    this._changeListeners = new Set();
    this._displayCache = new Map();
    this._baseMeshCache = new Map();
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

  /** Subscribe to successful document edits without coupling the engine to UI code. */
  onChange(listener) {
    if (typeof listener !== 'function') throw new TypeError('Forma change listener must be a function');
    this._changeListeners.add(listener);
    return () => this._changeListeners.delete(listener);
  }

  _emitChange(type) {
    this._syncCacheMode();
    for (const listener of this._changeListeners) {
      try { listener({ type, engine: this }); } catch {}
    }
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

  createView(options = {}) {
    this.view = new FormaView(options);
    return this.view;
  }

  viewSelected(view = this.view, options) {
    if (!view) throw new TypeError('Create a view before framing the selection');
    return frameViewSelected(this, view, options);
  }

  viewAll(view = this.view, options) {
    if (!view) throw new TypeError('Create a view before framing the scene');
    return frameViewAll(this, view, options);
  }

  pick(view, position, options = {}) {
    if (!view?.worldToScreen) { options = position ?? {}; position = view; view = this.view; }
    if (!view) throw new TypeError('Create a view before picking');
    return pickAt(this, view, position, options);
  }
  selectBox(view, rect, options = {}) {
    if (!view?.worldToScreen) { options = rect ?? {}; rect = view; view = this.view; }
    if (!view) throw new TypeError('Create a view before selecting');
    return selectBox(this, view, rect, options);
  }
  selectCircle(view, center, radius, options = {}) {
    if (!view?.worldToScreen) {
      options = radius && typeof radius === 'object' ? radius : {};
      radius = center;
      center = view;
      view = this.view;
    }
    if (!view) throw new TypeError('Create a view before selecting');
    return selectCircle(this, view, center, radius, options);
  }
  selectLasso(view, points, options = {}) {
    if (!view?.worldToScreen) { options = points ?? {}; points = view; view = this.view; }
    if (!view) throw new TypeError('Create a view before selecting');
    return selectLasso(this, view, points, options);
  }
  selectAll(action = 'SELECT') {
    return this.execute(this.state.mode === 'OBJECT' ? 'object.select_all' : 'mesh.select_all', { action });
  }
  beginTransform(kind, pointer, options = {}) { return new TransformSession(this, kind, pointer, options); }

  execute(id, params = {}, context = {}) {
    const before = this.state;
    let merged, response, entry, commandContext;
    try {
      const command = findCommand(id);
      if (!command) throw new RangeError(`Unknown Forma command: ${id}`);
      const supplied = validateCommandParams(command, params, before);
      const allowedModes = Array.isArray(command.mode) ? command.mode : [command.mode];
      if (!allowedModes.includes('ANY') && !allowedModes.includes(before.mode)) {
        throw new Error(`${id} requires ${allowedModes.join(' or ')} mode (current: ${before.mode})`);
      }
      merged = mergeCommandParams(command, command.defaults, supplied);
      command.resolveDefaults?.(this, merged, supplied);
      commandContext = { ...context };
      this.state = forkDocument(before);
      const value = command.run(this, merged, context);
      syncLinkedData(before, this.state);
      this.state = normalizeCommandResult(before, this.state);
      entry = { patch: captureHistory(before, this.state), bytes: 0 };
      response = { id, value, state: clone(this.state) };
      this._syncEditMeshVersions(before, this.state);
    } catch (error) {
      this.state = before;
      if (error instanceof FormaParameterError) throw error;
      throw new FormaCommandError(id, error);
    }
    this._clearRedo();
    this._dropUnstackedLastCommand();
    entry.bytes = entry.patch.beforeBytes;
    if (entry.bytes <= this.historyBudgetBytes) {
      if (this.historyLimit > 0) {
        this.undoStack.push(entry);
        this.historyMemoryBytes += entry.bytes;
        while (this.undoStack.length > this.historyLimit) this._discardUndoOldest();
        this._trimHistoryBudget();
      } else {
        entry.lastOnly = true;
        this.historyMemoryBytes += entry.bytes;
      }
      this.lastCommand = { id, params: merged, context: commandContext, entry };
    } else this.lastCommand = null;
    this._emitChange('execute');
    return response;
  }

  undo() {
    if (!this.undoStack.length) return false;
    const entry = this.undoStack.pop();
    this.state = applyHistory(this.state, entry.patch, 'before');
    entry.bytes = entry.patch.afterBytes;
    this.historyMemoryBytes += entry.bytes - entry.patch.beforeBytes;
    this.redoStack.push(entry);
    this._trimHistoryBudget();
    this._emitChange('undo');
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    const entry = this.redoStack.pop();
    this.state = applyHistory(this.state, entry.patch, 'after');
    this.historyMemoryBytes += entry.patch.beforeBytes - entry.bytes;
    entry.bytes = entry.patch.beforeBytes;
    this.undoStack.push(entry);
    while (this.undoStack.length > this.historyLimit) this._discardUndoOldest();
    this._trimHistoryBudget();
    this._emitChange('redo');
    return true;
  }

  redoLast(params = {}) {
    const last = this.lastCommand;
    if (!last) throw new FormaCommandError(null, new Error('There is no last command to adjust'));
    const { entry } = last;
    const { state, historyMemoryBytes } = this;
    const undoIndex = this.undoStack.indexOf(entry);
    const redoIndex = this.redoStack.indexOf(entry);
    const isUndoTop = undoIndex >= 0 && undoIndex === this.undoStack.length - 1;
    let before = state;
    if (isUndoTop || entry.lastOnly) before = applyHistory(state, entry.patch, 'before');
    else if (redoIndex >= 0) {
      for (let index = this.redoStack.length - 1; index > redoIndex; index--) {
        before = applyHistory(before, this.redoStack[index].patch, 'after');
      }
    }
    // Resolve context-dependent choices against the document the command will rerun on.
    const command = findCommand(last.id);
    const supplied = validateCommandParams(command, params, before);
    const adjusted = mergeCommandParams(command, last.params, supplied);
    if (isUndoTop) this.undoStack.pop();
    if (isUndoTop || entry.lastOnly) this.historyMemoryBytes -= entry.bytes;
    this.state = before;
    this.lastCommand = null;
    try {
      return this.execute(last.id, adjusted, last.context);
    } catch (error) {
      this.state = state;
      this.lastCommand = last;
      this.historyMemoryBytes = historyMemoryBytes;
      if (isUndoTop) this.undoStack.push(entry);
      throw error;
    }
  }

  meshes({ frame = 1 } = {}) {
    this._syncCacheMode();
    const objects = this.state.objects.filter(object => visibleObject(object, this.state.collections));
    const visibleNames = new Set(objects.map(object => object.name));
    for (const name of this._displayCache.keys()) if (!visibleNames.has(name)) {
      this._displayCache.delete(name);
      this._baseMeshCache.delete(name);
      this._modifierEvaluationCache.deleteNamespace(name);
    }
    return objects.map(object => {
      const display = displayObject(this.state, object);
      const transform = worldTransform(this.state, object);
      const geometry = this._displayGeometryFor({ ...display, ...transform }, frame);
      return { name: object.name,
        location: [...transform.location], rotation: [...transform.rotation], scale: [...transform.scale],
        active: object.name === this.state.active, selected: this.state.selected.includes(object.name),
        materialSlots: clone(display.materialSlots ?? []),
        positions: geometry.positions, normals: geometry.normals, indices: geometry.indices,
        groups: geometry.groups,
        ...(geometry.uv ? { uv: geometry.uv } : {}) };
    });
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

  _dependencyNames(object) {
    const objectNames = new Set(this.state.objects.map(item => item.name));
    const found = new Set();
    const inspect = value => {
      if (!value || typeof value !== 'object') return;
      for (const [key, item] of Object.entries(value)) {
        if (['object', 'target', 'target_object', 'object_from', 'object_to', 'mirror_object', 'projector'].includes(key)) {
          const name = typeof item === 'string' ? item : item?.name;
          if (objectNames.has(name)) found.add(name);
        }
        if (key === 'targets' && Array.isArray(item)) for (const target of item) {
          const name = typeof target === 'string' ? target : target?.name;
          if (objectNames.has(name)) found.add(name);
        }
        if (key === 'settings' && item && typeof item === 'object') inspect(item);
      }
    };
    for (const modifier of object.modifiers ?? []) inspect(modifier);
    return [...found].sort();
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
      if (prior?.mesh === object.mesh) continue;
      const oldVersion = prior ? this._ensureEditMeshVersion(prior.mesh) : null;
      const changed = prior && positionOnlyMeshChange(prior.mesh, object.mesh);
      const version = changed && oldVersion
        ? { ...oldVersion, position: this._nextMeshPositionVersion++ }
        : { topology: this._nextMeshTopologyVersion++, position: this._nextMeshPositionVersion++,
          attributes: this._nextMeshAttributeVersion++ };
      this._editMeshVersions.set(object.mesh, version);
    }
  }

  _baseMeshFor(object, versions) {
    const edit = object.mesh;
    let cached = this._baseMeshCache.get(object.name);
    if (!cached || cached.topologyVersion !== versions.topology || cached.attributeVersion !== versions.attributes) {
      const mesh = fromEdit(edit);
      const positions = new Float64Array(edit.verts.length * 3);
      for (let index = 0; index < edit.verts.length; index++) positions.set(edit.verts[index], index * 3);
      cached = { mesh, edit, positions, topologyVersion: versions.topology,
        attributeVersion: versions.attributes, positionVersion: versions.position };
      this._baseMeshCache.set(object.name, cached);
      return { ...cached, changedVertices: null };
    }

    const changedVertices = new Set();
    for (let index = 0; index < edit.verts.length; index++) {
      const point = edit.verts[index], offset = index * 3;
      if (point[0] === cached.positions[offset] && point[1] === cached.positions[offset + 1] &&
          point[2] === cached.positions[offset + 2]) continue;
      const id = cached.mesh.indexMap.verts[index];
      cached.mesh.verts.get(id).set(point);
      cached.positions[offset] = point[0]; cached.positions[offset + 1] = point[1]; cached.positions[offset + 2] = point[2];
      changedVertices.add(id);
    }
    if (changedVertices.size && cached.positionVersion === versions.position) {
      versions.position = this._nextMeshPositionVersion++;
    }
    cached.edit = edit;
    cached.positionVersion = versions.position;
    return { ...cached, changedVertices };
  }

  _displayGeometryFor(object, frame) {
    const mesh = object.mesh;
    const materials = this.state.materials ?? [];
    const slots = object.materialSlots ?? [];
    const dependencies = this._dependencyNames(object).map(name => {
      const target = this.state.objects.find(item => item.name === name);
      return `${name}:${target && this._cacheId(target.mesh)}:${target && this._cacheToken(target.location)}:` +
        `${target && this._cacheToken(target.rotation)}:${target && this._cacheToken(target.scale)}:` +
        `${target && this._cacheToken(target.modifiers)}:${target && this._cacheToken(target.mesh?.shapeKeys)}`;
    });
    const targets = this._dependencyNames(object).map(name => {
      const target = this.state.objects.find(item => item.name === name);
      if (!target) return null;
      const mesh = fromEdit(target.mesh);
      mesh.transform = { location: [...target.location], rotation: [...target.rotation], scale: [...target.scale] };
      return { ...target, name, mesh, transform: mesh.transform };
    }).filter(Boolean);
    const shapeKeyToken = this._cacheToken(mesh?.shapeKeys ?? mesh?.shape_keys ?? mesh?.keyBlocks);
    const shapeTimeToken = this._cacheToken(mesh?.shapeEvalTime ?? mesh?.eval_time);
    const versions = this._ensureEditMeshVersion(mesh);
    const base = this._baseMeshFor(object, versions);
    const key = [frame, versions.topology, versions.attributes, shapeKeyToken,
      shapeTimeToken, this._cacheToken(object.modifiers ?? []),
      this._cacheToken(slots), this._cacheToken(materials), dependencies.join('|')].join('~');
    const transformToken = `${this._cacheToken(object.location)}:${this._cacheToken(object.rotation)}:` +
      this._cacheToken(object.scale);
    const retainIncrementalState = this.state.mode === 'EDIT' && object.name === this.state.active;
    let cached = this._displayCache.get(object.name);
    const replaceDisplay = (mesh, retain = retainIncrementalState) => {
      if (cached?.display) clearDisplayIncrementalState(cached.display);
      this._modifierEvaluationCache.setAuxiliaryBytes(object.name, 0);
      return this._buildDisplayGeometry(object.name, mesh, slots, materials, retain);
    };
    if (!cached || cached.key !== key) {
      const evaluated = evaluatedMesh(object, base.mesh, frame, {
        evaluationCache: this._modifierEvaluationCache,
        cacheNamespace: object.name,
        cacheBaseVersion: `${versions.topology}:${versions.attributes}:${shapeKeyToken}:${shapeTimeToken}`,
        cacheBasePositionVersion: versions.position,
        changedVertices: base.changedVertices,
        retainIncrementalState,
        cacheScope: dependencies.join('|'),
        targets,
        modifierCacheToken: modifier => this._cacheToken(modifier),
      });
      const display = replaceDisplay(evaluated.mesh);
      cached = { key, display, transformToken, positionVersion: versions.position,
        evaluatedTopologyVersion: evaluated.updateInfo?.topologyVersion ?? key };
      this._displayCache.set(object.name, cached);
    } else {
      if (cached.positionVersion !== versions.position) {
        const evaluated = evaluatedMesh(object, base.mesh, frame, {
          targets,
          evaluationCache: this._modifierEvaluationCache,
          cacheNamespace: object.name,
          cacheBaseVersion: `${versions.topology}:${versions.attributes}:${shapeKeyToken}:${shapeTimeToken}`,
          cacheBasePositionVersion: versions.position,
          changedVertices: base.changedVertices,
          retainIncrementalState,
          cacheScope: dependencies.join('|'),
          modifierCacheToken: modifier => this._cacheToken(modifier),
        });
        const evaluatedTopologyVersion = evaluated.updateInfo?.topologyVersion ?? key;
        if (!cached.display.faceRecords || !cached.display.facesByVertex) {
          cached.display = replaceDisplay(evaluated.mesh, true);
          cached.evaluatedTopologyVersion = evaluatedTopologyVersion;
        } else if (evaluatedTopologyVersion !== cached.evaluatedTopologyVersion || !evaluated.updateInfo?.dirtyVertices) {
          cached.display = replaceDisplay(evaluated.mesh);
          cached.evaluatedTopologyVersion = evaluatedTopologyVersion;
        } else {
          refreshDisplayGeometry(cached.display, evaluated.mesh, evaluated.updateInfo.dirtyVertices,
            evaluated.updateInfo.displayAttributesChanged);
          cached.display = { ...cached.display };
        }
        cached.positionVersion = versions.position;
      } else if (base.changedVertices?.size) {
        refreshDisplayGeometry(cached.display, base.mesh, base.changedVertices);
        cached.display = { ...cached.display };
      }
      if (cached.transformToken !== transformToken) cached.transformToken = transformToken;
    }
    return cached.display;
  }

  editOverlay() {
    if (this.state.mode !== 'EDIT') return null;
    const object = this.state.objects.find(item => item.name === this.state.active);
    if (!object) return null;
    const selection = object.mesh.selection ?? { verts: [], edges: [], faces: [] };
    const prior = this._overlayCache?.get(object.name);
    if (prior?.selection === selection && prior.selectMode === this.state.selectMode) return {
      ...prior.value, vertices: [...prior.value.vertices], edges: [...prior.value.edges], faces: [...prior.value.faces],
    };
    const value = { object: object.name, selectMode: this.state.selectMode,
      vertices: [...new Set(selection.verts ?? [])].sort((a, b) => a - b),
      edges: [...new Set(selection.edges ?? [])].sort((a, b) => a - b),
      faces: [...new Set(selection.faces ?? [])].sort((a, b) => a - b) };
    this._overlayCache ??= new Map();
    this._overlayCache.set(object.name, { selection, selectMode: this.state.selectMode, value });
    return value;
  }

  saveDesign(metadata) {
    const designMetadata = metadata === undefined ? this._designMetadata : { ...this._designMetadata, ...metadata };
    return saveLibraryProject(this.state, designMetadata, this._designFields);
  }

  loadDesign(text) {
    const { scene, metadata, fields } = loadLibraryProject(text);
    this.state = normalizeDocument(scene);
    this._designMetadata = metadata;
    this._designFields = fields;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.lastCommand = null;
    this.historyMemoryBytes = 0;
    this._displayCache.clear();
    this._baseMeshCache.clear();
    this._overlayCache?.clear();
    this._modifierEvaluationCache.clear();
    this._emitChange('load');
    return clone(this.state);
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
    throw new RangeError(`Unsupported export format: ${format}`);
  }

  importBytes(format, bytes) {
    const kind = String(format).toLowerCase();
    const imported = kind === 'obj' ? importOBJ(new TextDecoder().decode(bytes)) :
      kind === 'glb' ? importGLB(bytes) : null;
    if (!imported) throw new RangeError(`Unsupported import format: ${format}`);
    const before = this.state;
    this.state = forkDocument(before);
    const currentNames = new Set(this.state.objects.map(object => object.name));
    const materialOffset = this.state.materials?.length ?? 0;
    const added = imported.objects.map((source, index) => {
      const object = { ...source, mesh: normalizeMesh(source.mesh) };
      if (object.materialSlots?.length) object.materialSlots = object.materialSlots.map(slot =>
        Number.isInteger(slot) ? slot + materialOffset : slot);
      object.mesh.materialSlots = clone(object.materialSlots ?? object.mesh.materialSlots ?? []);
      const base = object.name ?? `Object${index + 1}`;
      let name = base, suffix = 1;
      while (currentNames.has(name)) name = `${base}.${String(suffix++).padStart(3, '0')}`;
      currentNames.add(name);
      return { ...object, name };
    });
    this.state.objects.push(...added);
    this.state.collections.push(...(imported.collections ?? []));
    if (imported.materials?.length) this.state.materials = [...(this.state.materials ?? []), ...imported.materials];
    this.state.mode = 'OBJECT';
    this.state.active = added.at(-1)?.name ?? this.state.active;
    this.state.selected = added.map(object => object.name);
    this._clearRedo();
    const entry = { patch: captureHistory(before, this.state), bytes: 0 };
    entry.bytes = entry.patch.beforeBytes;
    if (this.historyLimit > 0 && entry.bytes <= this.historyBudgetBytes) {
      this.undoStack.push(entry);
      this.historyMemoryBytes += entry.bytes;
      while (this.undoStack.length > this.historyLimit) this._discardUndoOldest();
      this._trimHistoryBudget();
    }
    this._emitChange('import');
    return clone(added);
  }
}

export { normalizeDocument };
