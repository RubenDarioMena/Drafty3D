import { clipNgon } from '../modifiers/polyfill.js';
import { unitScales } from './units.js';

export function exportSTL(meshes, units) {
  let triangleCount = 0;
  for (const { faceIndices, faceOffsets } of meshes) {
    triangleCount += faceIndices.length - 2 * (faceOffsets.length - 1);
  }

  const bytes = new Uint8Array(84 + 50 * triangleCount);
  bytes.set(new TextEncoder().encode(`Forma STL units=${units}`));
  const view = new DataView(bytes.buffer);
  view.setUint32(80, triangleCount, true);
  const scale = unitScales[units];
  let offset = 84;

  for (const { positions, faceOffsets, faceIndices, flipWinding } of meshes) {
    for (let face = 0; face + 1 < faceOffsets.length; face++) {
      const cycle = Array.from(faceIndices.subarray(faceOffsets[face], faceOffsets[face + 1]));
      // Clip around a local origin to keep the triangulator's float32 projection precise.
      const origin = cycle[0] * 3;
      const points = cycle.length > 3 ? cycle.map(vertex => {
        const start = vertex * 3;
        return [positions[start] - positions[origin], positions[start + 1] - positions[origin + 1],
          positions[start + 2] - positions[origin + 2]];
      }) : null;
      const triangles = points ? clipNgon(cycle, points) : [cycle];
      for (const [first, second, third] of triangles) {
        const a = first * 3, b = (flipWinding ? third : second) * 3, c = (flipWinding ? second : third) * 3;
        const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1];
        const uz = positions[b + 2] - positions[a + 2];
        const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1];
        const vz = positions[c + 2] - positions[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz) || 1;
        view.setFloat32(offset, nx / length, true);
        view.setFloat32(offset + 4, ny / length, true);
        view.setFloat32(offset + 8, nz / length, true);
        offset += 12;
        for (const start of [a, b, c]) {
          for (let axis = 0; axis < 3; axis++, offset += 4) {
            view.setFloat32(offset, positions[start + axis] * scale, true);
          }
        }
        offset += 2; // Zero attribute byte count.
      }
    }
  }
  return bytes;
}
