import { uvIslands } from './islands.js';

function activeLayer(mesh) {
  let name = mesh.activeUVLayer;
  if (!mesh.uvLayers) mesh.uvLayers = new Map();
  if (!name || !mesh.uvLayers.has(name)) {
    name ??= 'UVMap';
    mesh.activeUVLayer = name;
    mesh.uvLayers.set(name, new Map());
  }
  return mesh.uvLayers.get(name);
}

function uvArea(face, uvs) {
  let area = 0;
  for (let i = 0; i < face.length; i++) {
    const a = uvs[i], b = uvs[(i + 1) % face.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function sub(a, b) { return a.map((value, i) => value - b[i]); }

function faceArea3D(mesh, face) {
  const origin = mesh.verts.get(face[0]);
  let area = 0;
  for (let i = 1; i < face.length - 1; i++) {
    area += Math.hypot(...cross(sub(mesh.verts.get(face[i]), origin), sub(mesh.verts.get(face[i + 1]), origin))) / 2;
  }
  return area;
}

function islandBounds(faces, layer) {
  const points = faces.flatMap(face => layer.get(face) ?? []);
  return [0, 1].map(axis => [Math.min(...points.map(point => point[axis])),
    Math.max(...points.map(point => point[axis]))]);
}

/** Scale every UV island to the average UV-area / surface-area density. */
export function averageIslandsScale(mesh, { scaleUV = false, scale_uv, shear = false } = {}) {
  const layer = activeLayer(mesh);
  const islands = uvIslands(mesh);
  const stats = islands.map(island => {
    const faces = [...island].filter(face => mesh.faces.get(face)?.length >= 3 && layer.has(face));
    const uvAreaTotal = faces.reduce((sum, face) => sum + uvArea(mesh.faces.get(face), layer.get(face)), 0);
    const area3DTotal = faces.reduce((sum, face) => sum + faceArea3D(mesh, mesh.faces.get(face)), 0);
    return { faces, uvAreaTotal, area3DTotal, bounds: islandBounds(faces, layer) };
  }).filter(island => island.faces.length && island.uvAreaTotal > 1e-20 && island.area3DTotal > 1e-20);

  const totalUV = stats.reduce((sum, island) => sum + island.uvAreaTotal, 0);
  const total3D = stats.reduce((sum, island) => sum + island.area3DTotal, 0);
  if (!(totalUV > 0 && total3D > 0)) return mesh;
  const averageDensity = totalUV / total3D;

  for (const island of stats) {
    const scale = Math.sqrt(averageDensity * island.area3DTotal / island.uvAreaTotal);
    const center = island.bounds.map(([min, max]) => (min + max) / 2);
    for (const face of island.faces) {
      const values = layer.get(face);
      layer.set(face, values.map(([u, v]) => [center[0] + (u - center[0]) * scale,
        center[1] + (v - center[1]) * scale]));
    }
  }
  // Blender's `scale_uv` affects the mesh-space transform; this mesh model stores
  // local coordinates directly, so it does not change the UV result here.
  void (scale_uv ?? scaleUV);
  void shear;
  return mesh;
}
