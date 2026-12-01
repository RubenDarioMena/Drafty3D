import { ShapeUtils, Vector2 } from 'three';

const f32 = Math.fround;
const add = (a, b) => f32(a + b);
const subtract = (a, b) => f32(a - b);
const multiply = (a, b) => f32(a * b);
const divide = (a, b) => f32(a / b);
const sub = (a, b) => a.map((value, i) => subtract(value, b[i]));
const sum = (a, b) => a.map((value, i) => add(value, b[i]));
const scale = (a, factor) => a.map(value => multiply(value, factor));
const offset = (a, direction, distance) => a.map((value, i) => add(value, multiply(direction[i], distance)));
const dot = (a, b) => a.map((value, i) => multiply(value, b[i])).reduce(add);
const cross = (a, b) => [0, 1, 2].map(i => {
  const j = (i + 1) % 3, k = (i + 2) % 3;
  return subtract(multiply(a[j], b[k]), multiply(a[k], b[j]));
});
const length = a => f32(Math.sqrt(dot(a, a)));
const unit = a => scale(a, divide(1, length(a)));
const determinant = (a, b) => subtract(multiply(a[0], b[1]), multiply(a[1], b[0]));

// Knife Project feeds ED_view3d_project_float_v2_m4's cutter pixels into
// EDBM_mesh_knife. Knife's own global projection uses a different expression.
export function matrixCamera(view) {
  const { perspective, projectionMatrix, projectionInverse, regionSize, viewMatrix,
    position, viewNormal, clipStart, clipEnd } = view;
  function project(point, cutter = false) {
    const homogeneous = [...point.map(f32), 1];
    const clip = projectionMatrix.map(row => dot(row, homogeneous));
    const w = Math.abs(clip[3]);
    const xy = regionSize.map((size, i) => {
      const half = size / 2;
      if (cutter) return w === clip[3] && w > 2 ** -23 ? add(half, divide(multiply(clip[i], half), w)) : 0;
      return multiply(half, add(1, multiply(clip[i], w ? divide(1, w) : 0)));
    });
    const z = perspective ? clip[3] : -dot(viewMatrix[2], homogeneous);
    return { xy, z };
  }
  function ray(xy) {
    const ndc = xy.map((value, i) => subtract(divide(multiply(2, value), regionSize[i]), 1));
    const clip = projectionInverse.map(row => dot(row, [...ndc, perspective ? -0.5 : 0, 1]));
    const point = clip.slice(0, 3).map(value => divide(value, Math.abs(clip[3])));
    const origin = perspective ? position : point;
    const direction = perspective ? unit(sub(point, position)) : unit(scale(viewNormal, -1));
    return { origin, direction,
      start: offset(origin, direction, perspective ? clipStart : -clipEnd / 2),
      end: offset(origin, direction, perspective ? clipEnd : clipEnd / 2) };
  }
  function fraction(t, a, b) {
    return perspective ? t * a / ((1 - t) * b + t * a) : t;
  }
  return { project, fraction, perspective, ray };
}

function faceTriangles(face) {
  const { cycle, xy } = face;
  if (cycle.length === 3) return [cycle];
  if (cycle.length === 4) {
    const diagonal = sub(xy[2], xy[0]);
    if (determinant(diagonal, sub(xy[1], xy[0])) * determinant(diagonal, sub(xy[3], xy[0])) < 0) {
      return [[cycle[0], cycle[1], cycle[2]], [cycle[0], cycle[2], cycle[3]]];
    }
  }
  return ShapeUtils.triangulateShape(xy.map(point => new Vector2(...point)), [])
    .map(triangle => triangle.map(i => cycle[i]));
}

// The initial BVH ray cast shears each triangle into the ray's coordinate
// system before evaluating its edge functions (isect_ray_tri_watertight_v3).
function closestRayHit({ start, direction }, triangles) {
  const [x, y, z] = direction.map(Math.abs);
  const kz = x > y ? (x > z ? 0 : 2) : (y > z ? 1 : 2);
  let kx = (kz + 1) % 3, ky = (kx + 1) % 3;
  if (direction[kz] < 0) [kx, ky] = [ky, kx];
  const sz = divide(1, direction[kz]), sx = multiply(direction[kx], sz), sy = multiply(direction[ky], sz);
  let nearest = Infinity;
  for (const { points } of triangles) {
    const relative = points.map(point => sub(point, start));
    const [a, b, c] = relative.map(p => [subtract(p[kx], multiply(sx, p[kz])), subtract(p[ky], multiply(sy, p[kz]))]);
    const weights = [determinant(c, b), determinant(a, c), determinant(b, a)];
    if (weights.some(w => w < 0) && weights.some(w => w > 0)) continue;
    const area = weights.reduce(add);
    if (!area) continue;
    const distance = multiply(multiply(sz, dot(weights, relative.map(p => p[kz]))), divide(1, area));
    if (distance >= 0 && distance < nearest) nearest = distance;
  }
  if (Number.isFinite(nearest)) return offset(start, direction, nearest);
}

// Knife clips the orthographic segment around the edit mesh before the face
// hit test. Perspective face hits use the segment between the clip distances.
function faceRay(ray, bounds) {
  let { start, end } = ray;
  if (bounds) {
    const axis = unit(sub(start, end));
    const fromCenter = sub(start, bounds.center);
    // Keep the same operation order as projecting the offset onto the plane.
    const projected = sum(bounds.center, sub(fromCenter, scale(axis, dot(fromCenter, axis))));
    start = offset(projected, axis, bounds.radius);
    end = offset(projected, axis, -bounds.radius);
  }
  return { start, direction: unit(sub(end, start)) };
}

function faceHit({ start, direction }, [a, b, c]) {
  const ab = sub(b, a), ac = sub(c, a);
  const p = cross(direction, ac), denominator = dot(ab, p);
  if (!denominator) return;
  const inverse = divide(1, denominator);
  const from = sub(start, a), q = cross(from, ab);
  const u = multiply(inverse, dot(from, p)), v = multiply(inverse, dot(direction, q));
  // knife_linehit_face_test uses isect_ray_tri_epsilon_v3.
  const epsilon = f32(1e-5);
  if (u < -epsilon || v < -epsilon || u > add(1, epsilon) || add(u, v) > add(1, epsilon)) return;
  if (multiply(inverse, dot(ac, q)) >= 0) return [u, v];
}

export function knifeProjectView(view, camera, faces, world, local) {
  const { perspective, position, viewNormal, focus, projectionInverse } = view;
  const byFace = new Map(faces.map(face => [face, faceTriangles(face).map(vertices =>
    ({ vertices, points: vertices.map(v => world.get(v)) }))]));
  const triangles = [...byFace.values()].flat();
  let bounds;
  if (!perspective && world.size) {
    const low = [Infinity, Infinity, Infinity], high = low.map(value => -value);
    for (const point of world.values()) point.forEach((value, i) => {
      low[i] = Math.min(low[i], value);
      high[i] = Math.max(high[i], value);
    });
    bounds = { center: low.map((value, i) => multiply(add(value, high[i]), 0.5)),
      radius: add(multiply(length(sub(high, low)), 0.5), 10) };
  }
  function snap(point, previous) {
    const xy = camera.project(point, true).xy;
    const ray = camera.ray(xy);
    const { origin, direction, start } = ray;
    const hit = closestRayHit(ray, triangles);
    if (hit) return hit;

    // An off-mesh click lies on the view-parallel plane through the previous
    // click. knife_start_cut initializes that plane from the view's focus.
    if (!previous && perspective) {
      const distance = divide(dot(sub(focus, origin), viewNormal), dot(direction, viewNormal));
      previous = offset(origin, direction, Math.abs(distance));
    } else if (!previous) {
      const ndc = xy.map((value, i) => subtract(divide(multiply(2, value), view.regionSize[i]), 1));
      const originAtViewDepth = position.map((value, i) => add(value, dot(projectionInverse[i].slice(0, 2), ndc)));
      previous = offset(originAtViewDepth, viewNormal,
        divide(dot(sub(focus, originAtViewDepth), viewNormal), dot(viewNormal, viewNormal)));
    }
    const line = sub(offset(start, direction, 1), start);
    const denominator = dot(line, viewNormal);
    return Math.abs(denominator) > 2 ** -23
      ? offset(start, line, divide(-dot(sub(start, previous), viewNormal), denominator)) : previous;
  }

  function surface(xy, face) {
    const ray = faceRay(camera.ray(xy), bounds);
    for (const { points, vertices } of byFace.get(face)) {
      const uv = faceHit(ray, points);
      if (!uv) continue;
      const [u, v] = uv, [a, b, c] = vertices.map(id => local.get(id));
      const point = offset(offset(a, sub(b, a), u), sub(c, a), v);
      return { point, vertices, factors: [subtract(1, add(u, v)), u, v] };
    }
  }
  function edge(start, end, first, last) {
    const normal = perspective ? cross(sub(start, position), sub(end, position)) : cross(sub(end, start), viewNormal);
    const a = world.get(first), b = world.get(last), direction = sub(b, a);
    const denominator = dot(normal, direction);
    if (!denominator) return;
    // isect_ray_plane_v3 reconstructs the closest plane point to the origin.
    const planePoint = scale(normal, divide(dot(normal, start), dot(normal, normal)));
    const t = divide(-dot(normal, sub(a, planePoint)), denominator);
    if (t < 0 || t > 1) return;
    const from = local.get(first), to = local.get(last);
    return { t, point: offset(from, sub(to, from), t) };
  }
  return { snap, surface, edge };
}
