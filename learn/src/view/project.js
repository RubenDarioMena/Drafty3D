import { Matrix4, Ray, Vector3 } from 'three';

// Mesh data is stored in Blender's Z-up coordinates. Render cameras use
// three.js's Y-up coordinates, so this change of basis sits between them.
const blenderToThree = new Matrix4().set(
  1, 0, 0, 0,
  0, 0, 1, 0,
  0, -1, 0, 0,
  0, 0, 0, 1,
);
const threeToBlender = blenderToThree.clone().invert();
const vector = point => point?.isVector3 ? point.clone() : new Vector3(...point);

function matrix4(value, name) {
  if (value?.isMatrix4) return value.clone();
  if (value?.elements?.length === 16) return new Matrix4().fromArray(value.elements);
  if (Array.isArray(value) && value.length === 16) return new Matrix4().fromArray(value);
  throw new TypeError(`${name} must be a THREE.Matrix4 or 16-number array`);
}

function cameraMatrices(camera) {
  if (!camera) throw new TypeError('camera is required');
  if (camera.isCamera) {
    camera.updateWorldMatrix?.(true, false);
    camera.updateMatrixWorld?.(true);
    return {
      projection: matrix4(camera.projectionMatrix, 'camera.projectionMatrix'),
      view: matrix4(camera.matrixWorldInverse, 'camera.matrixWorldInverse'),
    };
  }
  const projection = camera.projectionMatrix ?? camera.projection;
  const view = camera.matrixWorldInverse ?? camera.viewMatrix ?? camera.view ??
    (camera.matrixWorld ? matrix4(camera.matrixWorld, 'camera.matrixWorld').invert() : undefined);
  return {
    projection: matrix4(projection, 'camera.projectionMatrix'),
    view: matrix4(view, 'camera.viewMatrix'),
  };
}

/**
 * Build a DOM-free pixel view from three.js camera matrices. Mesh/world points
 * and returned rays use the engine's Blender Z-up coordinate convention.
 */
export function makeView(options) {
  const { camera, width, height } = options;
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new RangeError('width and height must be positive finite numbers');
  }
  const { projection, view: cameraView } = cameraMatrices(camera ?? options);
  const cameraWorld = cameraView.clone().invert();
  const cameraPosition = new Vector3().setFromMatrixPosition(cameraWorld).applyMatrix4(threeToBlender);
  const forward = new Vector3(0, 0, -1).transformDirection(cameraWorld).transformDirection(threeToBlender);
  const viewProjection = projection.clone().multiply(cameraView).multiply(blenderToThree);
  const inverseViewProjection = viewProjection.clone().invert();
  const perspective = Math.abs(projection.elements[15]) < 1e-12;
  return { width, height, cameraPosition, forward, perspective, viewProjection, inverseViewProjection };
}

/** Project a Blender-coordinate world point to top-left-origin pixels. */
export function project(view, worldPoint) {
  const point = vector(worldPoint);
  const clip = new Vector3().copy(point).applyMatrix4(view.viewProjection);
  const depth = point.sub(view.cameraPosition).dot(view.forward);
  const visible = depth > 0 && clip.z >= -1 && clip.z <= 1 && clip.x >= -1 && clip.x <= 1 &&
    clip.y >= -1 && clip.y <= 1;
  return {
    x: (clip.x + 1) * view.width / 2,
    y: (1 - clip.y) * view.height / 2,
    depth,
    visible,
  };
}

/** Return a THREE.Ray whose origin and direction are in Blender coordinates. */
export function ray(view, x, y) {
  const ndcX = 2 * x / view.width - 1;
  const ndcY = 1 - 2 * y / view.height;
  const near = new Vector3(ndcX, ndcY, -1).applyMatrix4(view.inverseViewProjection);
  const far = new Vector3(ndcX, ndcY, 1).applyMatrix4(view.inverseViewProjection);
  const origin = view.perspective ? view.cameraPosition.clone() : near;
  return new Ray(origin, far.sub(origin).normalize());
}
