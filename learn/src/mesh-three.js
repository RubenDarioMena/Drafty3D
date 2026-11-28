import {
  BufferGeometry, Euler, Float32BufferAttribute, MathUtils, Matrix4,
  Quaternion, ShapeUtils, Uint32BufferAttribute, Vector2, Vector3,
} from 'three';
import { toThree } from './camera.js';
import { faceNormal } from './ops/geometry.js';

function triangles(mesh, cycle, normal) {
  if (cycle.length === 3) return [[0, 1, 2]];
  // The pipeline's FIXED quad split connects the first and third corners.
  if (cycle.length === 4) return [[0, 1, 2], [0, 2, 3]];

  // Project along the dominant normal axis so even vertical and concave faces
  // have a usable outline. Earcut emits counterclockwise projected triangles.
  const magnitude = normal.map(Math.abs);
  const axis = magnitude.indexOf(Math.max(...magnitude));
  const contour = cycle.map(id => {
    const point = mesh.verts.get(id);
    return new Vector2(point[(axis + 1) % 3], point[(axis + 2) % 3]);
  });
  const result = ShapeUtils.triangulateShape(contour, []);
  if (normal[axis] < 0) result.forEach(triangle => triangle.reverse());
  return result;
}

/** Render a local Blender mesh in three.js world coordinates. */
export function meshToGeometry(mesh, transform = mesh.transform ?? {}) {
  const { location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = transform;
  const euler = new Euler(...rotation.map(MathUtils.degToRad), 'ZYX');
  const orientation = new Quaternion().setFromEuler(euler);
  const world = new Matrix4().compose(new Vector3(...location), orientation, new Vector3(...scale));
  const [sx, sy, sz] = scale;
  const mirrored = sx * sy * sz < 0;
  // Cofactors transform area normals even when one scale component is zero.
  const normalScale = new Vector3(sy * sz, sz * sx, sx * sy);
  if (mirrored) normalScale.negate();
  const points = new Map();
  for (const [id, local] of mesh.verts) {
    points.set(id, toThree(new Vector3(...local).applyMatrix4(world)));
  }

  const positions = [], normals = [], faceIds = [], masks = [];
  for (const [face, cycle] of mesh.faces) {
    const localNormal = faceNormal(mesh, face);
    const normal = toThree(new Vector3(...localNormal).multiply(normalScale).applyQuaternion(orientation).normalize());
    for (const triangle of triangles(mesh, cycle, localNormal)) {
      if (mirrored) triangle.reverse();
      for (const corner of triangle) {
        const id = cycle[corner];
        positions.push(...points.get(id));
        normals.push(...normal);
        faceIds.push(face);
        if (mesh.mask) masks.push(mesh.mask.get(id) ?? 0);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  // Raycaster returns faceIndex; its editable ID is faceId.getX(3 * faceIndex).
  geometry.setAttribute('faceId', new Uint32BufferAttribute(faceIds, 1));
  if (mesh.mask) geometry.setAttribute('_mask', new Float32BufferAttribute(masks, 1));
  return geometry;
}
