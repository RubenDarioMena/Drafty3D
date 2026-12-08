import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { Matrix4, Vector3 } from 'three';

export const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
});

export function glbObjects(document) {
  const root = document.getRoot();
  const objects = new Map();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  scene.traverse(node => {
    if (!node.getMesh()) return;
    const name = node.getName();
    if (objects.has(name)) throw new Error('Duplicate object name: ' + name);
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    const local = [], world = [];
    for (const primitive of node.getMesh().listPrimitives()) {
      if (primitive.getMode() !== 4) throw new Error('Expected a triangle primitive');
      const positions = primitive.getAttribute('POSITION');
      const indices = primitive.getIndices()?.getArray();
      const count = indices?.length ?? positions.getCount();
      for (let i = 0; i < count; i += 3) {
        const corners = [i, i + 1, i + 2].map(j =>
          new Vector3().fromArray(positions.getElement(indices?.[j] ?? j, [])));
        local.push(corners.map(({ x, y, z }) => [x, -z, y]));
        world.push(corners.map(point => {
          const { x, y, z } = point.applyMatrix4(matrix);
          return [x, -z, y];
        }));
      }
    }
    objects.set(name, { local, world, matrix });
  });
  return objects;
}

export async function loadGLB(path) {
  return glbObjects(await io.read(path instanceof URL ? fileURLToPath(path) : path));
}
