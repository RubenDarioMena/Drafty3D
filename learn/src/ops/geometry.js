export function unit(vector) {
  const length = Math.hypot(...vector);
  return vector.map(x => length ? x / length : 0);
}

export function cross(a, b) {
  return a.map((_, i) => {
    const j = (i + 1) % 3, k = (i + 2) % 3;
    return a[j] * b[k] - a[k] * b[j];
  });
}

function cycleOf(mesh, face) {
  const cycle = mesh.faces.get(face);
  if (!cycle) throw new RangeError('Unknown face');
  return cycle;
}

// Newell's method uses the entire oriented polygon, including collinear corners.
export function faceNormal(mesh, face) {
  return faceNormalInto(mesh, face, [0, 0, 0]);
}

export function faceNormalInto(mesh, face, output, offset = 0) {
  const cycle = cycleOf(mesh, face);
  let x = 0, y = 0, z = 0;
  const first = mesh.verts.get(cycle[0]);
  let a = first;
  for (let i = 1; i <= cycle.length; i++) {
    const b = i === cycle.length ? first : mesh.verts.get(cycle[i]);
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
    a = b;
  }
  const length = Math.hypot(x, y, z);
  output[offset] = length ? x / length : 0;
  output[offset + 1] = length ? y / length : 0;
  output[offset + 2] = length ? z / length : 0;
  return output;
}

export function faceCenter(mesh, face) {
  const cycle = cycleOf(mesh, face);
  let x = 0, y = 0, z = 0;
  for (const vertex of cycle) {
    const point = mesh.verts.get(vertex);
    x += point[0]; y += point[1]; z += point[2];
  }
  return [x / cycle.length, y / cycle.length, z / cycle.length];
}

export function cornerAngle(mesh, face, vertex) {
  const cycle = cycleOf(mesh, face);
  const i = cycle.indexOf(vertex);
  if (i < 0) throw new RangeError('Vertex is not part of face');
  const point = mesh.verts.get(vertex);
  const previous = mesh.verts.get(cycle[(i + cycle.length - 1) % cycle.length]);
  const next = mesh.verts.get(cycle[(i + 1) % cycle.length]);
  const a = unit(previous.map((x, axis) => x - point[axis]));
  const b = unit(next.map((x, axis) => x - point[axis]));
  const cosine = Math.max(-1, Math.min(1, a.reduce((sum, x, axis) => sum + x * b[axis], 0)));
  return Math.acos(cosine);
}

// BMesh's vertex normal is the angle-weighted mean of its incident face normals.
export function vertexNormal(mesh, vertex, faces = mesh.faces.keys()) {
  const normal = [0, 0, 0];
  for (const face of faces) {
    if (!mesh.faces.get(face)?.includes(vertex)) continue;
    const angle = cornerAngle(mesh, face, vertex);
    faceNormal(mesh, face).forEach((x, axis) => { normal[axis] += x * angle; });
  }
  return unit(normal);
}

// Even offset averages each incident face's reciprocal normal projection.
export function evenNormalOffset(mesh, vertex, normal, faces, distance) {
  let weightedScale = 0;
  let totalAngle = 0;
  for (const face of faces) {
    if (!mesh.faces.get(face)?.includes(vertex)) continue;
    const angle = cornerAngle(mesh, face, vertex);
    const projection = faceNormal(mesh, face).reduce((sum, x, axis) => sum + x * normal[axis], 0);
    weightedScale += angle * (Math.abs(projection) > 1e-12 ? 1 / projection : 0);
    totalAngle += angle;
  }
  const scale = distance * (totalAngle ? weightedScale / totalAngle : 1);
  return normal.map(x => x * scale);
}

export function regionNormal(mesh, faces) {
  const sum = [0, 0, 0];
  for (const face of faces) {
    faceNormal(mesh, face).forEach((x, i) => { sum[i] += x; });
  }
  return unit(sum);
}

export function normalOffset(mesh, faces, distance) {
  if (!Number.isFinite(distance)) throw new RangeError('Invalid distance');
  const scale = mesh.transform?.scale ?? [1, 1, 1];
  if (scale.includes(0)) throw new RangeError('Cannot invert zero scale');
  // Transform the normal by inverse transpose and normalize in world units.
  // Object rotation cancels when transforming the translation back to local space.
  const direction = unit(regionNormal(mesh, faces).map((x, i) => x / scale[i]));
  return direction.map((x, i) => distance * x / scale[i]);
}
