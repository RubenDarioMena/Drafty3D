import { Mesh, fromEdit, toEdit, cornerNormals } from '../mesh.js';
import { ModifierStack } from '../modifiers/stack.js';
import { exportOBJ, importOBJ } from '../io/obj.js';
import { exportGLB } from '../io/gltf.js';
import { importGLB } from '../io/gltf-import.js';
import { loadProject, saveProject } from '../io/project.js';
import { createMaterial } from '../materials/material.js';
import { clipNgon } from '../modifiers/polyfill.js';
import { commandsMatching, commandInfo, findCommand } from './commands.js';
import { FormaView, viewAll as frameViewAll, viewSelected as frameViewSelected } from './view.js';
import { pickAt, selectBox, selectCircle, selectLasso } from './picking.js';
import { TransformSession } from './transform-session.js';

const clone = value => structuredClone(value);
const identity = { location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

function flattenBlenderParams(value, prefix = '', result = {}) {
  for (const [key, item] of Object.entries(value ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item && typeof item === 'object' && !Array.isArray(item) &&
        (key.startsWith('TRANSFORM_OT_') || key.startsWith('MESH_OT_'))) {
      flattenBlenderParams(item, path, result);
    } else result[path] = item;
  }
  return result;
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
  return document;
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

function evaluatedMesh(object, frame = 1) {
  const base = fromEdit(object.mesh);
  const stack = new ModifierStack(base);
  for (const modifier of object.modifiers ?? []) {
    const entry = stack.add(modifier.type, modifier);
    entry.name = modifier.name;
    entry.show_viewport = modifier.show_viewport ?? true;
  }
  return stack.evaluate({ frame });
}

function displayGeometry(mesh, materialSlots = [], materials = []) {
  const normalByFace = cornerNormals(mesh);
  const groups = new Map();
  const groupFor = materialIndex => {
    if (!groups.has(materialIndex)) groups.set(materialIndex,
      { materialIndex, positions: [], normals: [], indices: [], uv: [], hasUV: false });
    return groups.get(materialIndex);
  };
  for (const [faceId, cycle] of mesh.faces) {
    const corners = mesh.uvLayers?.get(mesh.activeUVLayer)?.get(faceId);
    const points = cycle.map(vertex => Array.from(mesh.verts.get(vertex)));
    const cornerNormalsForFace = normalByFace.get(faceId) ?? cycle.map(() => [0, 0, 1]);
    const materialIndex = mesh.materialIndices?.get(faceId) ?? 0;
    const group = groupFor(materialIndex);
    const triangles = cycle.length <= 3 ? [cycle.map((_, index) => index)]
      : clipNgon(cycle.map((_, index) => index), points);
    for (const triangle of triangles) for (const corner of triangle) {
      group.positions.push(...points[corner]);
      group.normals.push(...cornerNormalsForFace[corner]);
      group.indices.push(group.indices.length);
      const value = corners?.[corner];
      if (value) { group.uv.push(value[0], value[1]); group.hasUV = true; }
      else group.uv.push(0, 0);
    }
  }
  const positions = [], normals = [], indices = [], uv = [], drawGroups = [];
  const materialFor = index => {
    const slot = materialSlots[index];
    if (slot == null) return null;
    if (Number.isInteger(slot)) return materials[slot] ?? null;
    if (typeof slot === 'string') return materials.find(material => material.name === slot) ?? null;
    return slot;
  };
  let start = 0;
  for (const group of [...groups.values()].sort((a, b) => a.materialIndex - b.materialIndex)) {
    positions.push(...group.positions);
    normals.push(...group.normals);
    indices.push(...group.indices.map(index => index + start));
    uv.push(...group.uv);
    drawGroups.push({ start, count: group.indices.length, materialIndex: group.materialIndex,
      material: materialFor(group.materialIndex) });
    start += group.indices.length;
  }
  if (!drawGroups.length) drawGroups.push({ start: 0, count: 0, materialIndex: 0, material: materialFor(0) });
  const hasUV = [...groups.values()].some(group => group.hasUV);
  return { positions: new Float32Array(positions), normals: new Float32Array(normals),
    indices: new Uint32Array(indices), groups: drawGroups,
    ...(hasUV ? { uv: new Float32Array(uv) } : {}) };
}

/** Headless Forma document and command engine. It has no DOM or renderer dependency. */
export class FormaEngine {
  constructor(options = {}, config = {}) {
    const isDocument = Array.isArray(options?.objects) || Array.isArray(options?.collections);
    const document = isDocument ? options : (options.scene ?? options.document ?? {});
    const limit = isDocument ? config.historyLimit ?? options.historyLimit : options.historyLimit;
    this.historyLimit = Math.max(0, Number.isInteger(limit) ? limit : 20);
    this.state = normalizeDocument(document);
    this.undoStack = [];
    this.redoStack = [];
    this.lastCommand = null;
    this.view = null;
  }

  get document() { return this.state; }

  listCommands(filter) {
    return commandsMatching(filter).map(commandInfo);
  }

  describeCommand(id) {
    const command = findCommand(id);
    return command ? commandInfo(command) : null;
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
    const command = findCommand(id);
    if (!command) throw new RangeError(`Unknown Forma command: ${id}`);
    const allowedModes = Array.isArray(command.mode) ? command.mode : [command.mode];
    if (!allowedModes.includes('ANY') && !allowedModes.includes(this.state.mode)) {
      throw new Error(`${id} requires ${allowedModes.join(' or ')} mode (current: ${this.state.mode})`);
    }
    const before = saveProject(this.state);
    const working = normalizeDocument(loadProject(before));
    const merged = { ...command.defaults, ...flattenBlenderParams(clone(params)) };
    this.state = working;
    let value;
    try {
      value = command.run(this, merged, context);
      this.state = normalizeDocument(this.state);
    } catch (error) {
      this.state = normalizeDocument(loadProject(before));
      throw error;
    }
    this.undoStack.push(before);
    if (this.undoStack.length > this.historyLimit) this.undoStack.splice(0, this.undoStack.length - this.historyLimit);
    this.redoStack.length = 0;
    this.lastCommand = { id, params: merged, before };
    return { id, value, state: clone(this.state) };
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(saveProject(this.state));
    this.state = normalizeDocument(loadProject(this.undoStack.pop()));
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(saveProject(this.state));
    if (this.undoStack.length > this.historyLimit) this.undoStack.splice(0, this.undoStack.length - this.historyLimit);
    this.state = normalizeDocument(loadProject(this.redoStack.pop()));
    return true;
  }

  redoLast(params = {}) {
    if (!this.lastCommand) throw new Error('There is no last command to adjust');
    const last = this.lastCommand;
    this.state = normalizeDocument(loadProject(last.before));
    if (this.undoStack.at(-1) === last.before) this.undoStack.pop();
    this.redoStack.length = 0;
    return this.execute(last.id, { ...last.params, ...clone(params) });
  }

  meshes({ frame = 1 } = {}) {
    return this.state.objects.filter(object => visibleObject(object, this.state.collections)).map(object => ({
      name: object.name,
      location: [...object.location], rotation: [...object.rotation], scale: [...object.scale],
      active: object.name === this.state.active, selected: this.state.selected.includes(object.name),
      materialSlots: clone(object.materialSlots ?? []),
      ...displayGeometry(evaluatedMesh(object, frame), object.materialSlots ?? [], this.state.materials ?? []),
    }));
  }

  editOverlay() {
    if (this.state.mode !== 'EDIT') return null;
    const object = this.state.objects.find(item => item.name === this.state.active);
    if (!object) return null;
    const mesh = fromEdit(object.mesh);
    return { object: object.name, selectMode: this.state.selectMode,
      vertices: [...mesh.selection.verts].map(id => mesh.indexMap.verts.indexOf(id)).sort((a, b) => a - b),
      edges: [...mesh.selection.edges].map(id => mesh.indexMap.edges.indexOf(id)).sort((a, b) => a - b),
      faces: [...mesh.selection.faces].map(id => mesh.indexMap.faces.indexOf(id)).sort((a, b) => a - b) };
  }

  saveDesign() { return saveProject(this.state); }

  loadDesign(text) {
    this.state = normalizeDocument(loadProject(text));
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.lastCommand = null;
    return clone(this.state);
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
    const before = saveProject(this.state);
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
    this.undoStack.push(before);
    if (this.undoStack.length > this.historyLimit) this.undoStack.splice(0, this.undoStack.length - this.historyLimit);
    this.redoStack.length = 0;
    return clone(added);
  }
}

export { normalizeDocument };
