// Project into the face plane using Blender's axis_dominant_v3_to_m3 basis.
const f32 = Math.fround;
const dot = (a, b) => f32(f32(f32(a[0] * b[0]) + f32(a[1] * b[1])) + f32(a[2] * b[2]));

function project(points) {
  const normal = [0, 0, 0];
  let previous = points.at(-1);
  for (const point of points) {
    for (let axis = 0; axis < 3; axis++) {
      const j = (axis + 1) % 3, k = (axis + 2) % 3;
      const term = f32(f32(previous[j] - point[j]) * f32(previous[k] + point[k]));
      normal[axis] = f32(normal[axis] + term);
    }
    previous = point;
  }
  const length = f32(Math.sqrt(dot(normal, normal)));
  const [x, y, z] = length ? normal.map(v => f32(v * f32(1 / length))) : [0, 0, 1];
  const xy = f32(f32(x * x) + f32(y * y));
  if (xy <= 2 ** -23) return points.map(p => [z < 0 ? -p[0] : p[0], p[1]]);
  const scale = f32(1 / f32(Math.sqrt(xy)));
  const u = [f32(y * scale), f32(-x * scale), 0];
  const v = [f32(-z * u[1]), f32(z * u[0]), f32(f32(x * u[1]) - f32(y * u[0]))];
  return points.map(p => [dot(u, p), dot(v, p)]);
}

function side(a, b, point) {
  const dx = f32(b[0] - a[0]), dy = f32(b[1] - a[1]);
  return f32(f32(f32(a[0] * dy) - f32(a[1] * dx)) +
    f32(f32(dx * point[1]) - f32(dy * point[0])));
}

// BLI_polyfill_calc emits corners in face order, including the final triangle
// starting at the first surviving corner of the original cycle.
export function clipNgon(face, coordinates) {
  const points = project(coordinates.map(p => p.map(f32)));
  const ring = face.map((_, i) => i);
  const at = i => ring[(i + ring.length) % ring.length];
  const turn = i => Math.sign(side(points[at(i - 1)], points[at(i)], points[at(i + 1)]));
  const turns = ring.map((_, i) => turn(i));
  const triangles = [];
  let start = 0, direction = 1;
  while (ring.length > 3) {
    let ear = -1;
    // Try convex ears first, then tangential ears in degenerate faces.
    for (const sign of [1, 0]) {
      for (let step = 0; step < ring.length; step++) {
        const i = (start + direction * step + ring.length) % ring.length;
        if (turns[at(i)] !== sign) continue;
        const a = at(i - 1), b = at(i), c = at(i + 1);
        if (ring.some(p => turns[p] !== 1 && p !== a && p !== b && p !== c &&
          side(points[a], points[b], points[p]) >= 0 && side(points[b], points[c], points[p]) >= 0 &&
          side(points[c], points[a], points[p]) >= 0)) continue;
        ear = i;
        break;
      }
      if (ear >= 0) break;
    }
    if (ear < 0) {
      ear = start;
      for (let i = 0; i < ring.length && turns[at(ear)] < 0; i++) ear = (ear + 1) % ring.length;
    }
    triangles.push([face[at(ear - 1)], face[at(ear)], face[at(ear + 1)]]);
    ring.splice(ear, 1);
    for (const i of [ear - 1, ear]) {
      if (turns[at(i)] !== 1) turns[at(i)] = turn(i);
    }
    start = (ear + (direction === 1 ? 1 : -2) + ring.length) % ring.length;
    // When the next candidate is reflex or flat, step past it and scan back.
    if (turns[at(start)] !== 1) {
      start = (start + direction + ring.length) % ring.length;
      direction = -direction;
    }
  }
  triangles.push(ring.map(i => face[i]));
  return triangles;
}
