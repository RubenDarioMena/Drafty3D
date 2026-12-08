const TAU = 2 * Math.PI;

function selectedFaces(mesh) {
  return [...(mesh.selection?.faces ?? [])].filter(id => mesh.faces.has(id));
}

function activeLayer(mesh) {
  if (!mesh.uvLayers) mesh.uvLayers = new Map();
  let name = mesh.activeUVLayer;
  if (!name || !mesh.uvLayers.has(name)) {
    name = name ?? 'UVMap';
    if (!mesh.uvLayers.has(name)) mesh.uvLayers.set(name, new Map());
    mesh.activeUVLayer = name;
  }
  return mesh.uvLayers.get(name);
}

function position(mesh, vertex) { return mesh.verts.get(vertex); }

function normal(mesh, face) {
  const n = [0, 0, 0];
  face.forEach((id, i) => {
    const a = position(mesh, id), b = position(mesh, face[(i + 1) % face.length]);
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  const length = Math.hypot(...n) || 1;
  return n.map(value => value / length);
}

function dominantAxis(n) {
  return n.reduce((best, value, i) => Math.abs(value) > Math.abs(n[best]) ? i : best, 0);
}

function boundOptions(uvs, { clipToBounds = false, scaleToBounds = false } = {}) {
  if (scaleToBounds && uvs.length) {
    for (let axis = 0; axis < 2; axis++) {
      const min = Math.min(...uvs.map(uv => uv[axis]));
      const max = Math.max(...uvs.map(uv => uv[axis]));
      const span = max - min;
      for (const uv of uvs) uv[axis] = span > 1e-20 ? (uv[axis] - min) / span : .5;
    }
  }
  if (clipToBounds) for (const uv of uvs) {
    uv[0] = Math.max(0, Math.min(1, uv[0]));
    uv[1] = Math.max(0, Math.min(1, uv[1]));
  }
  return uvs;
}

function writeProjection(mesh, project, options = {}) {
  const faces = selectedFaces(mesh);
  if (!faces.length) return mesh;
  const layer = activeLayer(mesh);
  const all = [];
  for (const id of faces) {
    const face = mesh.faces.get(id);
    const values = project(face, id).map(([u, v]) => [u, v]);
    layer.set(id, values);
    all.push(...values);
  }
  boundOptions(all, options);
  return mesh;
}

export function cubeProject(mesh, { cubeSize = 1, cube_size, correctAspect = true, correct_aspect,
  clipToBounds = false, clip_to_bounds, scaleToBounds = false, scale_to_bounds } = {}) {
  const size = cube_size ?? cubeSize;
  if (!(size > 0)) throw new RangeError('cubeSize must be positive');
  return writeProjection(mesh, face => {
    const axis = dominantAxis(normal(mesh, face));
    return face.map(id => {
      const [x, y, z] = position(mesh, id);
      const point = axis === 0 ? [y, z] : axis === 1 ? [x, z] : [x, y];
      return [point[0] / size + .5, point[1] / size + .5];
    });
  }, { correctAspect: correct_aspect ?? correctAspect,
    clipToBounds: clip_to_bounds ?? clipToBounds, scaleToBounds: scale_to_bounds ?? scaleToBounds });
}

export function cylinderProject(mesh, { direction = 'ALIGN_TO_OBJECT', align = 'POLAR_ZX', radius = 1,
  correctAspect = true, correct_aspect, clipToBounds = false, clip_to_bounds,
  scaleToBounds = false, scale_to_bounds } = {}) {
  if (!(radius > 0)) throw new RangeError('radius must be positive');
  return writeProjection(mesh, face => {
    const values = face.map(id => {
    const [x, y, z] = position(mesh, id);
    const projected = ((.5 - Math.atan2(x, y) / TAU) % 1 + 1) % 1;
    return [projected, .5 + z / (2 * radius)];
    });
    const points = face.map(id => position(mesh, id));
    const verticalFace = Math.max(...points.map(point => point[2])) - Math.min(...points.map(point => point[2])) > 1e-10;
    if (!verticalFace) {
      for (const uv of values) if (uv[0] < 1e-12) uv[0] = 1;
    } else if (face.length === 4 && values[0][0] < 1e-12 &&
        Math.hypot(points[0][0] - points[1][0], points[0][1] - points[1][1]) < 1e-10) {
      values[0][0] = values[1][0] = 1;
    }
    return values;
  }, { correctAspect: correct_aspect ?? correctAspect,
    clipToBounds: clip_to_bounds ?? clipToBounds, scaleToBounds: scale_to_bounds ?? scaleToBounds });
}

export function sphereProject(mesh, { direction = 'ALIGN_TO_OBJECT', align = 'POLAR_ZX', radius = 1,
  correctAspect = true, correct_aspect, clipToBounds = false, clip_to_bounds,
  scaleToBounds = false, scale_to_bounds } = {}) {
  if (!(radius > 0)) throw new RangeError('radius must be positive');
  return writeProjection(mesh, face => {
    const values = face.map(id => {
      const [x, y, z] = position(mesh, id);
      return [((.5 - Math.atan2(x, y) / TAU) % 1 + 1) % 1,
        .5 + Math.asin(Math.max(-1, Math.min(1, z / radius))) / Math.PI];
    });
    // Keep triangles continuous around the longitude seam, while leaving
    // separate faces free to use distinct loop UVs.
    const ring = values.map((uv, i) => ({ uv, point: position(mesh, face[i]) }))
      .filter(({ point: [x, y] }) => Math.hypot(x, y) > 1e-10);
    if (ring.length > 1) {
      for (let i = 1; i < ring.length; i++) {
        const previous = ring[i - 1].uv[0], current = ring[i].uv[0];
        if (current - previous > .5) ring[i - 1].uv[0] += 1;
        else if (current - previous < -.5) ring[i].uv[0] += 1;
      }
    }
    return values;
  }, { correctAspect: correct_aspect ?? correctAspect,
    clipToBounds: clip_to_bounds ?? clipToBounds, scaleToBounds: scale_to_bounds ?? scaleToBounds });
}

export function resetUVs(mesh) {
  return writeProjection(mesh, face => {
    if (face.length === 4) return [[0,0],[1,0],[1,1],[0,1]];
    if (face.length === 3) return [[0,0],[1,0],[0,1]];
    const n = normal(mesh, face), axis = dominantAxis(n);
    const points = face.map(id => {
      const [x, y, z] = position(mesh, id);
      return axis === 0 ? [y, z] : axis === 1 ? [x, z] : [x, y];
    });
    const min = [0, 1].map(a => Math.min(...points.map(p => p[a])));
    const max = [0, 1].map(a => Math.max(...points.map(p => p[a])));
    return points.map(point => point.map((value, a) =>
      max[a] - min[a] > 1e-20 ? (value - min[a]) / (max[a] - min[a]) : .5));
  });
}

export const reset = resetUVs;
