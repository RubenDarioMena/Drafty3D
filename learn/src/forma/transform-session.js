import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { fromEdit } from '../mesh.js';
import { snapToElement, snapIncrement } from '../view/snap.js';
import { applyModalTransform } from './transform-ops.js';
import { syncLinkedData } from './object-scene.js';
import { forkDocument } from './state.js';

const radians = value => value * Math.PI / 180;
const pixel = value => Array.isArray(value) ? [value[0], value[1]] : [value.x, value.y];
const axisIndex = axis => ['X', 'Y', 'Z'].indexOf(String(axis ?? '').toUpperCase());
const transformActivity = new WeakMap();

function activityFor(engine) {
  if (!transformActivity.has(engine)) transformActivity.set(engine, { count: 0, listeners: new Set() });
  return transformActivity.get(engine);
}

export function hasOpenTransform(engine) {
  return (transformActivity.get(engine)?.count ?? 0) > 0;
}

export function onTransformEnd(engine, listener) {
  const { listeners } = activityFor(engine);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function viewQuaternion(view) {
  if (!view) return [0, 0, 0, 1];
  const matrix = new Matrix4().makeBasis(view.right, view.up, view.forward.clone().negate());
  return new Quaternion().setFromRotationMatrix(matrix).toArray();
}

function objectQuaternion(object, orientType) {
  if (orientType === 'LOCAL' && object) return new Quaternion().setFromEuler(new Euler(...object.rotation.map(radians), 'ZYX'));
  return new Quaternion();
}

function intersectPlane(view, point, normal, screen) {
  const pickRay = view.screenToWorldRay(...pixel(screen));
  const divisor = pickRay.direction.dot(normal);
  if (Math.abs(divisor) < 1e-10) return null;
  const distance = new Vector3(...point).sub(pickRay.origin).dot(normal) / divisor;
  return distance < 0 ? null : pickRay.at(distance, new Vector3());
}

function selectedVertices(engine, { withMesh = false } = {}) {
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  if (!object) return { object: null, mesh: null, selected: [], points: [] };
  const edit = object.mesh;
  const selection = edit.selection ?? { verts: [], edges: [], faces: [] };
  const selected = new Set(selection.verts ?? []);
  let mesh = null;
  if (engine.state.mode !== 'OBJECT' && !withMesh) {
    for (const edge of selection.edges ?? []) edit.edges[edge]?.forEach(id => selected.add(id));
    for (const face of selection.faces ?? []) edit.faces[face]?.forEach(id => selected.add(id));
  } else {
    mesh = fromEdit(edit);
    selected.clear();
    for (const id of mesh.selection.verts) selected.add(id);
    for (const edge of mesh.selection.edges) mesh.edges.get(edge)?.forEach(id => selected.add(id));
    for (const face of mesh.selection.faces) mesh.faces.get(face)?.forEach(id => selected.add(id));
  }
  const matrix = new Matrix4().compose(new Vector3(...object.location),
    new Quaternion().setFromEuler(new Euler(...object.rotation.map(radians), 'ZYX')),
    new Vector3(...object.scale));
  const points = [...selected].map(id => ({ id, point: new Vector3(...(mesh ? mesh.verts.get(id) : edit.verts[id])).applyMatrix4(matrix) }));
  return { object, edit, mesh, selected: [...selected], points, matrix };
}

function centerFor(session, target, engine = session.engine) {
  if (engine.state.mode === 'OBJECT') {
    const objects = engine.state.objects.filter(object => engine.state.selected.includes(object.name) && !object.hidden)
      .map(object => ({ object, point: new Vector3(...object.location) }));
    if (!objects.length) return new Vector3(...(session.options.pivot ?? [0, 0, 0]));
    if (target === 'ACTIVE') return objects.find(entry => entry.object.name === engine.state.active)?.point ?? objects[0].point;
    if (target === 'CENTER') {
      const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const { point } of objects) { min.min(point); max.max(point); }
      return min.add(max).multiplyScalar(0.5);
    }
    if (target === 'CLOSEST') {
      const position = pixel(session.lastPointer ?? session.startPointer);
      objects.sort((a, b) => {
        const pa = session.view.worldToScreen(a.point), pb = session.view.worldToScreen(b.point);
        return Math.hypot(pa.x - position[0], pa.y - position[1]) - Math.hypot(pb.x - position[0], pb.y - position[1]);
      });
      return objects[0].point;
    }
    return objects.reduce((sum, entry) => sum.add(entry.point), new Vector3()).divideScalar(objects.length);
  }
  const { mesh, edit, object, points, matrix } = selectedVertices(engine, { withMesh: target === 'ACTIVE' });
  if (!points.length) return new Vector3(...(session.options.pivot ?? [0, 0, 0]));
  if (target === 'ACTIVE') {
    const active = mesh?.activeElement ?? edit?.activeElement;
    const ids = mesh ? active?.domain === 'verts' ? [active.id] : active?.domain === 'edges' ? mesh.edges.get(active.id)
      : active?.domain === 'faces' ? mesh.faces.get(active.id) : null
      : active?.domain === 'verts' ? [active.index] : active?.domain === 'edges' ? edit.edges[active.index]
        : active?.domain === 'faces' ? edit.faces[active.index] : null;
    if (ids?.length) return ids.reduce((sum, id) => sum.add(new Vector3(...(mesh ? mesh.verts.get(id) : edit.verts[id])).applyMatrix4(matrix)), new Vector3())
      .divideScalar(ids.length);
  }
  if (target === 'CENTER') {
    const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const { point } of points) { min.min(point); max.max(point); }
    return min.add(max).multiplyScalar(0.5);
  }
  if (target === 'MEDIAN') return points.reduce((sum, entry) => sum.add(entry.point), new Vector3()).divideScalar(points.length);
  if (target === 'CLOSEST') {
    const cursor = session.lastPointer ?? session.startPointer;
    const position = pixel(cursor);
    return points.sort((a, b) => {
      const pa = session.view.worldToScreen(a.point), pb = session.view.worldToScreen(b.point);
      return Math.hypot(pa.x - position[0], pa.y - position[1]) - Math.hypot(pb.x - position[0], pb.y - position[1]);
    })[0].point;
  }
  return points.reduce((sum, entry) => sum.add(entry.point), new Vector3()).divideScalar(points.length);
}

export class TransformSession {
  constructor(engine, kind, pointer, options = {}) {
    const type = String(kind).toUpperCase();
    if (!['G', 'R', 'S'].includes(type)) throw new RangeError('kind must be G, R, or S');
    this.engine = engine;
    this.kind = type;
    this.view = options.view ?? engine.view;
    if (!this.view) throw new TypeError('A view is required for a modal transform');
    this.options = { orient_type: options.orient_type ?? options.orientation ?? 'GLOBAL',
      pivot_point: options.pivot_point ?? 'MEDIAN', ...options };
    this.startPointer = pixel(pointer);
    this.lastPointer = pointer;
    this.beforeState = engine.state;
    this.active = true;
    this.numeric = null;
    this.constraint = options.axis ? String(options.axis).toUpperCase() : null;
    this.shiftPlane = Boolean(options.shift);
    this.lastParams = null;
    this.startWorld = this._worldAt(this.startPointer, this.kind === 'R' && this.constraint
      ? this._axisWorld() : this.view.forward);
    this.currentWorld = this.startWorld?.clone() ?? null;
    activityFor(engine).count++;
  }

  _object() { return this.engine.state.objects.find(item => item.name === this.engine.state.active); }

  _orientation() {
    if (this.options.orient_type === 'VIEW') return new Quaternion(...viewQuaternion(this.view));
    if (this.options.orient_type === 'NORMAL') {
      const { mesh, selected } = selectedVertices(this.engine, { withMesh: true });
      if (mesh) {
        const normal = new Vector3();
        for (const [, cycle] of mesh.faces) {
          if (!cycle.some(id => selected.includes(id))) continue;
          const a = new Vector3(...mesh.verts.get(cycle[0]));
          for (let i = 1; i < cycle.length - 1; i++) {
            normal.add(new Vector3(...mesh.verts.get(cycle[i])).sub(a)
              .cross(new Vector3(...mesh.verts.get(cycle[i + 1])).sub(a)));
          }
        }
        if (normal.lengthSq()) {
          const object = this._object();
          normal.normalize().applyQuaternion(objectQuaternion(object, 'LOCAL'));
          return new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), normal);
        }
      }
    }
    return objectQuaternion(this._object(), this.options.orient_type);
  }

  _axisWorld(axis = this.constraint ?? 'Z', orient = this._orientation()) {
    const index = axisIndex(axis);
    return new Vector3().setComponent(index < 0 ? 2 : index, 1).applyQuaternion(orient).normalize();
  }

  _pivot() {
    if (this.options.pivot_point === 'CURSOR') return new Vector3(...this.engine.state.cursor);
    if (this.options.pivot) return new Vector3(...this.options.pivot);
    if (this.engine.state.mode === 'OBJECT') {
      const selection = this._object()?.mesh?.selection;
      const hasMeshSelection = ['verts', 'edges', 'faces'].some(kind => (selection?.[kind]?.length ?? selection?.[kind]?.size ?? 0) > 0);
      if (!hasMeshSelection) return new Vector3(...this.engine.state.cursor);
    }
    const { points } = selectedVertices(this.engine);
    if (!points.length) return new Vector3(...this.engine.state.cursor);
    if (this.options.pivot_point === 'BOUNDING_BOX_CENTER') {
      const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const { point } of points) { min.min(point); max.max(point); }
      return min.add(max).multiplyScalar(0.5);
    }
    if (this.options.pivot_point === 'ACTIVE_ELEMENT') return centerFor(this, 'ACTIVE');
    return points.reduce((sum, entry) => sum.add(entry.point), new Vector3()).divideScalar(points.length);
  }

  _axisMask() {
    const index = axisIndex(this.constraint);
    if (index < 0) return null;
    const mask = [false, false, false];
    if (this.kind === 'R' || this.kind === 'S' && !this.shiftPlane) mask[index] = true;
    else for (let i = 0; i < 3; i++) mask[i] = this.shiftPlane ? i !== index : i === index;
    return mask;
  }

  _worldAt(screen, planeNormal = this.kind === 'R' && this.constraint ? this._axisWorld() : this.view.forward) {
    const pivot = this._pivot();
    const hit = intersectPlane(this.view, pivot, planeNormal, screen);
    return hit ?? this.view.screenToWorldRay(...screen).at(this.view.state.distance, new Vector3());
  }

  _snap(pointer, params) {
    const snap = params.snap ?? this.options.snap;
    if (!snap || snap === false) return params;
    const config = typeof snap === 'string' ? { mode: snap } : snap;
    const mode = String(config.mode ?? config.type ?? 'INCREMENT').toUpperCase();
    if (mode === 'INCREMENT' || config.increment) {
      const step = config.step ?? (this.kind === 'R' ? radians(config.angleStep ?? 15) : this.kind === 'S' ? 0.1 : 0.1);
      const value = params.value;
      if (this.kind === 'R') params.value = snapIncrement(value, step, { precision: 8 });
      else params.value = value.map((component, index) => params.constraint_axis && !params.constraint_axis[index]
        ? (this.kind === 'S' ? 1 : 0) : snapIncrement(component, step, { precision: 8 }));
      return params;
    }
    if (!['VERTEX', 'EDGE', 'FACE'].includes(mode)) throw new RangeError('snap mode must be INCREMENT, VERTEX, EDGE, or FACE');
    const scene = this.engine.state.objects.filter(item => !item.hidden).map(item => {
      const mesh = fromEdit(item.mesh);
      mesh.transform = { location: item.location, rotation: item.rotation, scale: item.scale };
      return mesh;
    });
    const target = snapToElement(scene, this.view.projectView, pointer,
      { target: mode, radius: config.radius ?? 18, excludeSelected: false });
    if (!target) return params;
    const sourceMode = String(config.target ?? 'CLOSEST').toUpperCase();
    let source;
    if (this.kind === 'G') source = centerFor(this, sourceMode);
    else {
      const preview = structuredClone(this.engine.state);
      applyModalTransform(preview, { ...params, snap_offset: null });
      const previewSession = { ...this, engine: { ...this.engine, state: preview }, lastPointer: pointer };
      source = centerFor(previewSession, sourceMode);
      params.snap_offset = new Vector3(...target.point).sub(source).toArray();
    }
    if (this.kind === 'G') {
      const delta = new Vector3(...target.point).sub(source).applyQuaternion(this._orientation().invert());
      params.value = delta.toArray();
      params.constraint_axis = null;
    }
    return params;
  }

  update(pointer, modifiers = {}) {
    if (!this.active) throw new Error('Transform session has already ended');
    return this.engine._observe('transform', () => this._update(pointer, modifiers));
  }

  _update(pointer, modifiers = {}) {
    this.engine.state = forkDocument(this.beforeState);
    this.lastPointer = pointer;
    const previousConstraint = this.constraint;
    const previousShift = this.shiftPlane;
    const previousOrientation = this.options.orient_type;
    if (modifiers.axis !== undefined) this.constraint = modifiers.axis ? String(modifiers.axis).toUpperCase() : null;
    if (modifiers.shift !== undefined) this.shiftPlane = Boolean(modifiers.shift);
    const orientType = modifiers.orient_type ?? modifiers.orientation ?? this.options.orient_type;
    this.options.orient_type = orientType;
    const orientation = this._orientation();
    if (this.kind === 'R' && (previousConstraint !== this.constraint || previousOrientation !== orientType || previousShift !== this.shiftPlane)) {
      this.startWorld = this._worldAt(this.startPointer, this.constraint ? this._axisWorld(this.constraint, orientation) : this.view.forward);
    }
    const inverse = orientation.clone().invert();
    const pivot = this._pivot();
    const current = this._worldAt(pointer, this.kind === 'R' && this.constraint
      ? this._axisWorld(this.constraint, orientation) : this.view.forward);
    this.currentWorld = current;
    const mask = this._axisMask();
    let value;
    if (this.kind === 'G') {
      const delta = current.clone().sub(this.startWorld ?? current).applyQuaternion(inverse);
      if (mask) for (let i = 0; i < 3; i++) if (!mask[i]) delta.setComponent(i, 0);
      value = delta.toArray();
    } else if (this.kind === 'R') {
      let index = axisIndex(this.constraint);
      if (index < 0) index = 2;
      const normal = new Vector3().setComponent(index, 1).applyQuaternion(orientation);
      const start = (this.startWorld ?? current).clone().sub(pivot).normalize();
      const end = current.clone().sub(pivot).normalize();
      value = Math.atan2(new Vector3().crossVectors(start, end).dot(normal), start.dot(end));
    } else {
      const start = (this.startWorld ?? current).clone().sub(pivot);
      const end = current.clone().sub(pivot);
      if (mask) {
        const delta = current.clone().sub(this.startWorld ?? current).applyQuaternion(inverse);
        value = [1, 1, 1];
        for (let i = 0; i < 3; i++) if (mask[i]) value[i] = Math.max(1e-6, 1 + delta.getComponent(i) / Math.max(1e-6, start.length()));
      } else {
        const factor = start.lengthSq() > 1e-12 ? end.length() / start.length() : 1;
        value = [factor, factor, factor];
      }
    }
    if (this.numeric !== null) {
      if (this.kind === 'R') value = radians(this.numeric);
      else if (this.kind === 'S') value = value.map((currentValue, index) => !mask || mask[index] ? this.numeric : 1);
      else {
        value = [0, 0, 0];
        const active = mask?.findIndex(Boolean) ?? -1;
        value[active >= 0 ? active : 2] = this.numeric;
      }
    }
    const parameters = { kind: this.kind, value, constraint_axis: mask, orient_type: orientType,
      pivot_point: this.options.pivot_point, cursor: [...this.engine.state.cursor], axis: this.constraint ?? 'Z',
      use_proportional_edit: modifiers.use_proportional_edit ?? this.options.use_proportional_edit ?? false,
      proportional_size: modifiers.proportional_size ?? this.options.proportional_size ?? 1,
      proportional_edit_falloff: modifiers.proportional_edit_falloff ?? this.options.proportional_edit_falloff ?? 'SMOOTH',
      use_proportional_connected: modifiers.use_proportional_connected ?? this.options.use_proportional_connected ?? false,
      view_quaternion: viewQuaternion(this.view), select_mode: this.engine.state.selectMode,
      pivot: this.options.pivot ? [...this.options.pivot] : undefined,
      active_element: this._object()?.mesh?.activeElement ? fromEdit(this._object().mesh).activeElement : null };
    this._snap(pointer, parameters);
    applyModalTransform(this.engine.state, parameters);
    syncLinkedData(this.beforeState, this.engine.state);
    this.lastParams = parameters;
    return { ...parameters, preview: this.engine.state };
  }

  inputNumber(text) {
    const value = String(text).trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return false;
    const number = Number(value);
    if (!Number.isFinite(number)) return false;
    this.numeric = number;
    return this.update(this.lastPointer);
  }

  confirm() {
    if (!this.active) return false;
    return this.engine._observe('transform', () => {
      if (!this.lastParams) this._update(this.lastPointer);
      this.engine.state = forkDocument(this.beforeState);
      const result = this.engine.execute('forma.modal_transform', this.lastParams);
      this._finish();
      return result;
    });
  }

  cancel() {
    if (!this.active) return false;
    return this.engine._observe('transform', () => {
      this.engine.state = forkDocument(this.beforeState);
      this._finish();
      return true;
    });
  }

  _finish() {
    this.active = false;
    if (this.engine._transformSession === this) this.engine._transformSession = null;
    const activity = activityFor(this.engine);
    if (--activity.count === 0) {
      for (const listener of [...activity.listeners]) {
        try { listener(); } catch {}
      }
    }
  }
}
