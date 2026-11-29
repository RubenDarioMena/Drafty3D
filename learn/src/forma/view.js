import { Matrix4, Vector3 } from 'three';
import { verticalFov } from '../camera.js';
import { fromEdit } from '../mesh.js';
import { project, ray } from '../view/project.js';

const radians = value => value * Math.PI / 180;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const vector = value => new Vector3(...value);

function orientation(azimuth, elevation, viewUp) {
  const az = radians(azimuth), el = radians(elevation);
  const direction = new Vector3(Math.sin(az) * Math.cos(el), -Math.cos(az) * Math.cos(el), Math.sin(el));
  const forward = direction.negate().normalize();
  const worldUp = vector(viewUp ?? [0, 0, 1]);
  let right = forward.clone().cross(worldUp);
  if (right.lengthSq() < 1e-12) right.set(1, 0, 0);
  right.normalize();
  const up = right.clone().cross(forward).normalize();
  return { forward, right, up };
}

function viewMatrix(position, axes) {
  const { right, up, forward } = axes;
  return new Matrix4().set(
    right.x, right.y, right.z, -right.dot(position),
    up.x, up.y, up.z, -up.dot(position),
    -forward.x, -forward.y, -forward.z, forward.dot(position),
    0, 0, 0, 1,
  );
}

function projectionMatrix(state, aspect) {
  if (state.projection === 'ORTHO') {
    const halfHeight = state.orthoScale / 2;
    return new Matrix4().makeOrthographic(-halfHeight * aspect, halfHeight * aspect,
      halfHeight, -halfHeight, state.near, state.far);
  }
  const f = 1 / Math.tan(radians(verticalFov(state.fov, aspect)) / 2);
  const nf = 1 / (state.near - state.far);
  return new Matrix4().set(
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (state.far + state.near) * nf, 2 * state.far * state.near * nf,
    0, 0, -1, 0,
  );
}

/** Headless, Blender-Z-up viewport state. Screen coordinates are CSS pixels. */
export class FormaView {
  constructor(options = {}) {
    this.state = {
      pivot: [...(options.pivot ?? [0, 0, 0])],
      azimuth: options.azimuth ?? 45,
      elevation: clamp(options.elevation ?? 30, -90, 90),
      distance: options.distance ?? 10,
      projection: options.projection === 'ORTHO' ? 'ORTHO' : 'PERSP',
      fov: options.fov ?? 50,
      orthoScale: options.orthoScale ?? 10,
      near: options.near ?? 0.01,
      far: options.far ?? 10000,
    };
    this.width = options.width ?? 1;
    this.height = options.height ?? 1;
    this.pixelRatio = options.pixelRatio ?? 1;
    this.updateViewport(this.width, this.height, this.pixelRatio);
  }

  updateViewport(width, height, pixelRatio = this.pixelRatio) {
    if (![width, height, pixelRatio].every(Number.isFinite) || width <= 0 || height <= 0 || pixelRatio <= 0) {
      throw new RangeError('viewport dimensions and pixelRatio must be positive finite numbers');
    }
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
    this.physicalWidth = width * pixelRatio;
    this.physicalHeight = height * pixelRatio;
    return this.updateMatrices();
  }

  updateMatrices() {
    const state = this.state;
    if (!Number.isFinite(state.distance) || state.distance <= 0 || !Number.isFinite(state.fov) || state.fov <= 0 || state.fov >= 180) {
      throw new RangeError('view distance and field of view must be valid');
    }
    const pivot = vector(state.pivot);
    const axes = orientation(state.azimuth, state.elevation, state.viewUp);
    const position = pivot.clone().sub(axes.forward.clone().multiplyScalar(state.distance));
    this.cameraPosition = position;
    this.forward = axes.forward;
    this.right = axes.right;
    this.up = axes.up;
    this.viewMatrix = viewMatrix(position, axes);
    this.projectionMatrix = projectionMatrix(state, this.width / this.height);
    this.viewProjection = this.projectionMatrix.clone().multiply(this.viewMatrix);
    this.inverseViewProjection = this.viewProjection.clone().invert();
    this.perspective = state.projection === 'PERSP';
    // Compatibility with learn/src/view/project.js; logical pixels keep pen radii
    // independent of the display density, while physical dimensions are exposed.
    this.projectView = { width: this.width, height: this.height, pixelRatio: this.pixelRatio,
      cameraPosition: this.cameraPosition, forward: this.forward, perspective: this.perspective,
      viewProjection: this.viewProjection, inverseViewProjection: this.inverseViewProjection };
    return this;
  }

  getViewMatrix() { return this.viewMatrix.clone(); }
  getProjectionMatrix() { return this.projectionMatrix.clone(); }
  getViewProjectionMatrix() { return this.viewProjection.clone(); }
  worldToScreen(point) { return project(this.projectView, point); }
  screenToWorldRay(x, y) { return ray(this.projectView, x, y); }
  screenToWorld(x, y, depth = this.state.distance) {
    const value = this.screenToWorldRay(x, y);
    const distance = this.perspective ? depth / Math.max(1e-12, value.direction.dot(this.forward)) : depth - this.state.near;
    return value.at(distance, new Vector3()).toArray();
  }

  orbit(deltaX, deltaY, { sensitivity = 0.5 } = {}) {
    this.state.azimuth = (this.state.azimuth + deltaX * sensitivity) % 360;
    this.state.elevation = clamp(this.state.elevation + deltaY * sensitivity, -89.9, 89.9);
    return this.updateMatrices();
  }

  pan(deltaX, deltaY) {
    const worldPerPixel = this.state.projection === 'ORTHO'
      ? this.state.orthoScale / this.height
      : 2 * this.state.distance * Math.tan(radians(verticalFov(this.state.fov, this.width / this.height)) / 2) / this.height;
    const shift = this.right.clone().multiplyScalar(-deltaX * worldPerPixel)
      .addScaledVector(this.up, deltaY * worldPerPixel);
    this.state.pivot = vector(this.state.pivot).add(shift).toArray();
    return this.updateMatrices();
  }

  dolly(amount, { logarithmic = true } = {}) {
    const factor = logarithmic ? Math.exp(-amount) : Math.max(0.01, 1 - amount);
    if (this.state.projection === 'ORTHO') this.state.orthoScale = Math.max(1e-4, this.state.orthoScale * factor);
    else this.state.distance = Math.max(1e-4, this.state.distance * factor);
    return this.updateMatrices();
  }

  setProjection(type) {
    if (!['PERSP', 'ORTHO'].includes(type)) throw new RangeError('projection must be PERSP or ORTHO');
    this.state.projection = type;
    return this.updateMatrices();
  }

  setView(name) {
    const presets = {
      FRONT: [0, 0, [0, -1, 0], [0, 0, 1]],
      RIGHT: [90, 0, [1, 0, 0], [0, 0, 1]],
      TOP: [0, 90, [0, 0, 1], [0, 1, 0]],
      BACK: [180, 0, [0, 1, 0], [0, 0, 1]],
      LEFT: [-90, 0, [-1, 0, 0], [0, 0, 1]],
      BOTTOM: [0, -90, [0, 0, -1], [0, -1, 0]],
    };
    const key = String(name).toUpperCase();
    if (key === 'USER' || key === 'CAMERALESS_USER') {
      this.state.viewUp = undefined;
      return this.updateMatrices();
    }
    const preset = presets[key];
    if (!preset) throw new RangeError(`Unknown view: ${name}`);
    const [azimuth, elevation, , up] = preset;
    this.state.azimuth = azimuth;
    this.state.elevation = elevation;
    this.state.viewUp = up;
    return this.updateMatrices();
  }

  frame(points, { margin = 1.1 } = {}) {
    if (!Array.isArray(points) || !points.length) return false;
    const values = points.map(vector);
    const min = [0, 1, 2].map(axis => Math.min(...values.map(point => point.getComponent(axis))));
    const max = [0, 1, 2].map(axis => Math.max(...values.map(point => point.getComponent(axis))));
    const center = min.map((value, axis) => (value + max[axis]) / 2);
    this.state.pivot = center;
    const aspect = this.width / this.height;
    const halfWidth = Math.max(...values.map(point => Math.abs(point.clone().sub(vector(center)).dot(this.right))));
    const halfHeight = Math.max(...values.map(point => Math.abs(point.clone().sub(vector(center)).dot(this.up))));
    if (this.state.projection === 'ORTHO') {
      this.state.orthoScale = 2 * Math.max(halfHeight, halfWidth / aspect, 1e-4) * margin;
    } else {
      const verticalFovRadians = radians(verticalFov(this.state.fov, aspect));
      const tanVertical = Math.tan(verticalFovRadians / 2);
      const tanHorizontal = tanVertical * aspect;
      const distance = Math.max(...values.map(point => {
        const relative = point.clone().sub(vector(center));
        const forward = relative.dot(this.forward);
        const right = Math.abs(relative.dot(this.right));
        const up = Math.abs(relative.dot(this.up));
        return forward + Math.max(right / tanHorizontal, up / tanVertical);
      }));
      this.state.distance = Math.max(this.state.near * 2, distance * margin);
    }
    this.updateMatrices();
    return true;
  }
}

export function viewSelected(engine, view, options) {
  const selected = new Set(engine.state.mode === 'OBJECT' ? engine.state.selected : [engine.state.active]);
  const points = [];
  for (const object of engine.state.objects) {
    if (!selected.has(object.name) || !objectVisible(engine, object)) continue;
    const mesh = object.mesh;
    const { location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = object;
    const angles = rotation.map(radians);
    let sourcePoints = mesh.verts;
    if (engine.state.mode === 'EDIT' && object.name === engine.state.active) {
      const edit = fromEdit(mesh);
      const selected = new Set(edit.selection.verts);
      for (const edge of edit.selection.edges) edit.edges.get(edge)?.forEach(id => selected.add(id));
      for (const face of edit.selection.faces) edit.faces.get(face)?.forEach(id => selected.add(id));
      if (selected.size) sourcePoints = [...selected].map(id => Array.from(edit.verts.get(id)));
    }
    for (const point of sourcePoints) {
      let p = point.map((value, axis) => value * scale[axis]);
      for (let axis = 0; axis < 3; axis++) {
        const a = (axis + 1) % 3, b = (axis + 2) % 3;
        [p[a], p[b]] = [Math.cos(angles[axis]) * p[a] - Math.sin(angles[axis]) * p[b],
          Math.sin(angles[axis]) * p[a] + Math.cos(angles[axis]) * p[b]];
      }
      points.push(p.map((value, axis) => value + location[axis]));
    }
  }
  return view.frame(points, options);
}

export function viewAll(engine, view, options) {
  const points = [];
  for (const object of engine.state.objects) {
    if (!objectVisible(engine, object)) continue;
    const { location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = object;
    const angles = rotation.map(radians);
    for (const point of object.mesh.verts) {
      let p = point.map((value, axis) => value * scale[axis]);
      for (let axis = 0; axis < 3; axis++) {
        const a = (axis + 1) % 3, b = (axis + 2) % 3;
        [p[a], p[b]] = [Math.cos(angles[axis]) * p[a] - Math.sin(angles[axis]) * p[b],
          Math.sin(angles[axis]) * p[a] + Math.cos(angles[axis]) * p[b]];
      }
      points.push(p.map((value, axis) => value + location[axis]));
    }
  }
  return view.frame(points, options);
}

function objectVisible(engine, object) {
  if (object.hidden) return false;
  const collections = new Map(engine.state.collections.map(collection => [collection.name, collection]));
  const memberships = object.collections ?? [object.collection ?? null];
  if (!memberships.length) return false;
  return memberships.some(name => {
    if (name == null) return true;
    let current = collections.get(name);
    const seen = new Set();
    while (current && !seen.has(current.name)) {
      if (current.hidden || current.excluded) return false;
      seen.add(current.name);
      current = collections.get(current.parent);
    }
    if (current) return false;
    return collections.has(name);
  });
}
