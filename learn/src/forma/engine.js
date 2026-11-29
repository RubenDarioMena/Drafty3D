import { Mesh, fromEdit, toEdit, cornerNormals } from '../mesh.js';
import { ModifierStack } from '../modifiers/stack.js';
import { exportOBJ, importOBJ } from '../io/obj.js';
import { exportGLB } from '../io/gltf.js';
import { importGLB } from '../io/gltf-import.js';
import { loadProject, saveProject } from '../io/project.js';
import { commandsMatching, commandInfo, findCommand } from './commands.js';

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
    const normalized = {
    ...clone(identity), ...clone(Object.fromEntries(Object.entries(object).filter(([key]) => key !== 'mesh'))),
    name: object.name ?? `Object${index + 1}`,
    collection: object.collection ?? null,
    hidden: Boolean(object.hidden),
    mesh,
    ...(Array.isArray(object.modifiers) ? { modifiers: clone(object.modifiers) } : {}),
    };
    return normalized;
  });
  document.collections = (source.collections ?? []).map(collection => ({ ...collection,
    hidden: Boolean(collection.hidden), parent: collection.parent ?? null }));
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
  const visited = new Set();
  for (let collection = byName.get(object.collection); collection; collection = byName.get(collection.parent)) {
    if (collection.hidden || visited.has(collection.name)) return false;
    visited.add(collection.name);
  }
  return true;
}

function evaluatedMesh(object, frame = 1) {
  const base = fromEdit(object.mesh);
  if (!object.modifiers?.length) return base;
  const stack = new ModifierStack(base);
  for (const modifier of object.modifiers) {
    const entry = stack.add(modifier.type, modifier);
    entry.name = modifier.name;
    entry.show_viewport = modifier.show_viewport ?? true;
  }
  return stack.evaluate({ frame });
}

function faceTriangles(cycle, points) {
  if (cycle.length <= 3) return [cycle.map((_, index) => index)];
  // Project to the dominant plane and use ear clipping from Three's pure math
  // helper so concave n-gons display without requiring a renderer.
  const normal = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const drop = normal.reduce((best, value, axis) => Math.abs(value) > Math.abs(normal[best]) ? axis : best, 0);
  const axes = drop === 0 ? [1, 2] : drop === 1 ? [0, 2] : [0, 1];
  const projected = points.map(point => ({ x: point[axes[0]], y: point[axes[1]] }));
  // Ear clipping with a winding-aware convexity test.
  const area = projected.reduce((sum, point, index) => {
    const next = projected[(index + 1) % projected.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0);
  const winding = area >= 0 ? 1 : -1, remaining = cycle.map((_, index) => index), triangles = [];
  const cross = (a, b, c) => ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * winding;
  const inside = (p, a, b, c) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  while (remaining.length > 3) {
    let clipped = false;
    for (let index = 0; index < remaining.length; index++) {
      const a = remaining[(index + remaining.length - 1) % remaining.length];
      const b = remaining[index], c = remaining[(index + 1) % remaining.length];
      if (cross(projected[a], projected[b], projected[c]) <= 1e-12) continue;
      if (remaining.some(other => other !== a && other !== b && other !== c &&
        inside(projected[other], projected[a], projected[b], projected[c]))) continue;
      triangles.push([a, b, c]); remaining.splice(index, 1); clipped = true; break;
    }
    if (!clipped) return Array.from({ length: cycle.length - 2 }, (_, index) => [0, index + 1, index + 2]);
  }
  if (remaining.length === 3) triangles.push(remaining);
  return triangles;
}

function displayGeometry(mesh) {
  const normalByFace = cornerNormals(mesh);
  const positions = [], normals = [], indices = [], uv = [];
  let hasUV = false;
  for (const [faceIndex, [faceId, cycle]] of [...mesh.faces].entries()) {
    const corners = mesh.uvLayers?.get(mesh.activeUVLayer)?.get(faceId);
    const points = cycle.map(vertex => Array.from(mesh.verts.get(vertex)));
    const cornerNormalsForFace = normalByFace.get(faceId) ?? cycle.map(() => [0, 0, 1]);
    for (const triangle of faceTriangles(cycle, points)) for (const corner of triangle) {
      positions.push(...points[corner]);
      normals.push(...cornerNormalsForFace[corner]);
      indices.push(indices.length);
      const value = corners?.[corner];
      if (value) { uv.push(value[0], value[1]); hasUV = true; }
      else uv.push(0, 0);
    }
    void faceIndex;
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals),
    indices: new Uint32Array(indices), ...(hasUV ? { uv: new Float32Array(uv) } : {}) };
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
  }

  get document() { return this.state; }

  listCommands(filter) {
    return commandsMatching(filter).map(commandInfo);
  }

  describeCommand(id) {
    const command = findCommand(id);
    return command ? commandInfo(command) : null;
  }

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
      ...displayGeometry(evaluatedMesh(object, frame)),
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
    const added = imported.objects.map((source, index) => {
      const object = { ...source, mesh: normalizeMesh(source.mesh) };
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
