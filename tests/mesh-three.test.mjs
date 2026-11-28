import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Mesh } from '../learn/src/mesh.js';
import { meshToGeometry } from '../learn/src/mesh-three.js';

function point(attribute, index) {
  return new Vector3().fromBufferAttribute(attribute, index);
}

test('fixed quad diagonal, hard corners and editable IDs survive triangulation', () => {
  const mesh = new Mesh();
  for (const p of [[0,0,0], [2,0,0], [3,2,0], [0,1,0], [0,0,1]]) mesh.addVert(p);
  mesh.removeFace(mesh.addFace([0,1,4]));
  const quad = mesh.addFace([0,1,2,3]);
  const tri = mesh.addFace([1,0,4]);
  const { position, normal, faceId } = meshToGeometry(mesh).attributes;
  const corners = [0,1,2,0,2,3,1,0,4];
  assert.equal(position.count, corners.length);
  for (const [i, v] of corners.entries()) {
    const [x, y, z] = mesh.verts.get(v);
    assert.ok(point(position, i).equals(new Vector3(x, z, -y)));
    assert.equal(faceId.getX(i), i < 6 ? quad : tri);
    assert.ok(point(normal, i).equals(i < 6 ? new Vector3(0,1,0) : new Vector3(0,0,-1)));
  }
  assert.deepEqual(mesh.faces.get(quad), [0,1,2,3]);
  assert.equal(mesh.edgeBetween(0, 2), undefined);
});

test('concave vertical n-gons cover their interior and preserve either winding', () => {
  for (const reversed of [false, true]) {
    const mesh = new Mesh();
    const cycle = [[0,0], [3,0], [3,3], [2,1], [0,3]].map(([y,z]) => mesh.addVert([1,y,z]));
    const face = mesh.addFace(reversed ? cycle.reverse() : cycle);
    const { position, normal, faceId } = meshToGeometry(mesh).attributes;
    assert.equal(position.count, 9);
    let area = 0;
    for (let i = 0; i < position.count; i += 3) {
      const a = point(position, i);
      const cross = point(position, i+1).sub(a).cross(point(position, i+2).sub(a));
      area += cross.length() / 2;
      assert.ok(cross.normalize().equals(new Vector3(reversed ? -1 : 1, 0, 0)));
      for (let corner = i; corner < i+3; corner++) {
        assert.ok(point(normal, corner).equals(cross));
        assert.equal(faceId.getX(corner), face);
      }
    }
    assert.equal(area, 6);
  }
});

test('object scale, rotation and translation precede the single axis conversion', () => {
  const mesh = new Mesh();
  [[0,0,0], [1,0,1], [0,1,0]].forEach(p => mesh.addVert(p));
  mesh.addFace([0,1,2]);
  mesh.transform = { location: [1,2,3], rotation: [0,0,90], scale: [2,3,4] };
  const { position, normal } = meshToGeometry(mesh).attributes;
  const expected = [[1,3,-2], [1,7,-4], [-2,3,-2]];
  const direction = new Vector3(0,1,2).normalize();
  for (const [i, p] of expected.entries()) {
    assert.ok(point(position, i).distanceTo(new Vector3(...p)) < 1e-6);
    assert.ok(point(normal, i).distanceTo(direction) < 1e-6);
  }
  const local = meshToGeometry(mesh, {}).attributes.position;
  assert.ok(point(local, 0).equals(new Vector3()));
});

test('mirrored faces retain outward winding and carry their vertex masks', () => {
  const mesh = new Mesh();
  [[0,0,0], [1,0,0], [0,1,0]].forEach(p => mesh.addVert(p));
  mesh.addFace([0,1,2]);
  mesh.mask = new Map([[1, 0.5], [2, 1]]);
  const { position, normal, _mask } = meshToGeometry(mesh, { scale: [-2,3,1] }).attributes;
  const a = point(position, 0);
  const direction = point(position, 1).sub(a).cross(point(position, 2).sub(a)).normalize();
  assert.ok(direction.equals(new Vector3(0,1,0)));
  assert.ok(point(normal, 0).equals(direction));
  assert.deepEqual(Array.from(_mask.array), [1, 0.5, 0]);
});
