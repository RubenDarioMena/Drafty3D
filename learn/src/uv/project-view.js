function activeLayer(mesh) {
  let name = mesh.activeUVLayer, values = name ? mesh.uvLayers?.get(name) : null;
  if (!values) { if (!mesh.uvLayers) mesh.uvLayers = new Map(); name ??= 'UVMap'; mesh.activeUVLayer = name; values = mesh.uvLayers.get(name) ?? new Map(); mesh.uvLayers.set(name, values); }
  return values;
}
function selectedFaces(mesh) {
  const selected = [...(mesh.selection?.faces ?? [])].filter(face => mesh.faces.has(face));
  return selected.length ? selected : [...mesh.faces.keys()];
}
function flatMatrix(matrix) {
  if (!matrix) return null;
  if (Array.isArray(matrix) && matrix.length === 16 && !Array.isArray(matrix[0])) return matrix;
  return Array.from(matrix, row => Array.from(row)).flat();
}
function transformPoint(matrix, point) {
  const [x, y, z] = point;
  if (!matrix) return [x, y, z, 1];
  // Inputs are row-major matrices; Blender mathutils Matrix objects iterate by row.
  return [0, 1, 2, 3].map(row => matrix[row * 4] * x + matrix[row * 4 + 1] * y + matrix[row * 4 + 2] * z + matrix[row * 4 + 3]);
}
function inverse4(m) {
  const a = Array.from({ length: 4 }, (_, r) => [...m.slice(r * 4, r * 4 + 4), ...[0, 1, 2, 3].map(c => +(r === c))]);
  for (let c = 0; c < 4; c++) {
    let pivot = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    if (Math.abs(a[pivot][c]) < 1e-15) throw new RangeError('Camera matrix is singular');
    [a[c], a[pivot]] = [a[pivot], a[c]];
    const div = a[c][c]; for (let k = 0; k < 8; k++) a[c][k] /= div;
    for (let r = 0; r < 4; r++) if (r !== c) { const factor = a[r][c]; for (let k = 0; k < 8; k++) a[r][k] -= factor * a[c][k]; }
  }
  return a.flatMap(row => row.slice(4));
}
function cameraProjection(camera, aspect) {
  const type = String(camera.type ?? camera.data?.type ?? 'PERSP').toUpperCase();
  if (camera.projectionMatrix || camera.projection_matrix) return flatMatrix(camera.projectionMatrix ?? camera.projection_matrix);
  if (type === 'ORTHO' || type === 'ORTHOGRAPHIC') {
    const scale = Number(camera.ortho_scale ?? camera.data?.ortho_scale ?? 6);
    const width = aspect >= 1 ? scale : scale * aspect, height = aspect >= 1 ? scale / aspect : scale;
    return [2 / width, 0, 0, 0, 0, 2 / height, 0, 0, 0, 0, -1, -0.1, 0, 0, -1, 0];
  }
  const lens = Number(camera.lens ?? camera.data?.lens ?? 50), sensor = Number(camera.sensor_width ?? camera.data?.sensor_width ?? 36);
  const f = 2 * lens / sensor;
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0002, -0.20002, 0, 0, -1, 0];
}
function multiply4(a, b) {
  return Array.from({ length: 16 }, (_, index) => {
    const row = Math.floor(index / 4), col = index % 4;
    return a[row * 4] * b[col] + a[row * 4 + 1] * b[4 + col] + a[row * 4 + 2] * b[8 + col] + a[row * 4 + 3] * b[12 + col];
  });
}

/** Project selected mesh loops through explicit 3D view or camera matrices. */
export function projectFromView(mesh, options = {}) {
  const camera = options.camera ?? null;
  const aspect = Number(options.aspect ?? options.region_aspect ?? 1);
  let view = flatMatrix(options.view_matrix ?? options.viewMatrix ?? options.view_matrix_world);
  let projection = flatMatrix(options.projection_matrix ?? options.projectionMatrix ?? options.perspective_matrix);
  if (camera) {
    const world = flatMatrix(camera.matrix_world ?? camera.matrixWorld ?? camera.matrix_world_matrix);
    if (world) view = inverse4(world);
    projection = flatMatrix(camera.projectionMatrix ?? camera.projection_matrix) ?? cameraProjection(camera, aspect);
  }
  if (!projection) {
    // Orthographic camera-space coordinates map directly to the unit square.
    projection = options.orthographic === false ? cameraProjection({ type: 'PERSP', lens: 50 }, aspect)
      : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
  }
  const matrix = view ? multiply4(projection, view) : projection;
  const layer = activeLayer(mesh), all = [];
  const cameraBounds = options.camera_bounds ?? options.cameraBounds;
  const [bx, by, bw, bh] = Array.isArray(cameraBounds) ? cameraBounds : [0, 0, 1, 1];
  for (const faceId of selectedFaces(mesh)) {
    const face = mesh.faces.get(faceId); if (!face) continue;
    const uv = face.map(vertex => {
      const point = mesh.verts.get(vertex);
      let u, v;
      if (options.orthographic !== false && view) {
        // Blender's orthographic UV projection uses the view axes directly;
        // the viewport's pan/depth translation does not affect the projected UVs.
        u = view[0] * point[0] + view[1] * point[1] + view[2] * point[2];
        v = view[4] * point[0] + view[5] * point[1] + view[6] * point[2];
      } else {
        const clip = transformPoint(matrix, point);
        if (Math.abs(clip[3]) < 1e-20) return [0.5, 0.5];
        const correctAspect = options.correct_aspect ?? options.correctAspect ?? true;
        const aspectY = correctAspect ? Number(options.aspect ?? options.region_aspect ?? 1) : 1;
        u = (clip[0] / clip[3] + 1) * 0.5; v = (clip[1] / aspectY / clip[3] + 1) * 0.5;
      }
      if (cameraBounds) { u = bx + u * bw; v = by + v * bh; }
      return [u, v];
    });
    layer.set(faceId, uv); all.push(...uv);
  }
  if (options.scale_to_bounds ?? options.scaleToBounds) for (let axis = 0; axis < 2; axis++) {
    const min = Math.min(...all.map(p => p[axis])), max = Math.max(...all.map(p => p[axis])), span = max - min;
    for (const point of all) point[axis] = span > 1e-20 ? (point[axis] - min) / span : 0.5;
  }
  if (options.clip_to_bounds ?? options.clipToBounds) for (const point of all) for (let axis = 0; axis < 2; axis++) point[axis] = Math.max(0, Math.min(1, point[axis]));
  void (options.correct_aspect ?? options.correctAspect ?? true);
  void (options.orthographic ?? true);
  return mesh;
}

export const projectUVFromView = projectFromView;
