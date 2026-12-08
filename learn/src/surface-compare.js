import { Box3, Line3, Triangle, Vector3 } from 'three';

// Triangle soup has no shared indices. Connect triangles at coincident corners,
// including corners duplicated by the GLB exporter at hard normals and UV seams.
function describe(triangles) {
  const parents = triangles.map((_, i) => i);
  function root(i) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  }

  const bounds = new Box3();
  const corners = new Map();
  let components = triangles.length;
  const faces = triangles.map((triangle, i) => {
    const points = triangle.map(point => {
      const vector = new Vector3().fromArray(point);
      bounds.expandByPoint(vector);
      const key = point.join(',');
      if (corners.has(key)) {
        const a = root(i), b = root(corners.get(key));
        if (a !== b) {
          parents[a] = b;
          components--;
        }
      } else corners.set(key, i);
      return vector;
    });
    return new Triangle(...points);
  });
  return { faces, bounds, components };
}

// Index face AABBs in a bounded uniform grid. Only cells intersecting the
// tolerance box can contain a triangle within tolerance of the query.
function proximityTest({ faces, bounds }, tol) {
  const size = bounds.getSize(new Vector3());
  const width = Math.max(size.x, size.y, size.z) / Math.ceil(Math.cbrt(faces.length)) || 1;
  const cell = (v, axis) => Math.floor((v - bounds.min[axis]) / width);
  const buckets = new Map();
  function visit(min, max, callback) {
    const x0 = cell(Math.max(bounds.min.x, min.x), 'x'), x1 = cell(Math.min(bounds.max.x, max.x), 'x');
    const y0 = cell(Math.max(bounds.min.y, min.y), 'y'), y1 = cell(Math.min(bounds.max.y, max.y), 'y');
    const z0 = cell(Math.max(bounds.min.z, min.z), 'z'), z1 = cell(Math.min(bounds.max.z, max.z), 'z');
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          if (callback([x, y, z].join(','))) return true;
        }
      }
    }
    return false;
  }
  const box = new Box3();
  for (const face of faces) {
    box.setFromPoints([face.a, face.b, face.c]);
    visit(box.min, box.max, key => {
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(face);
    });
  }

  const closest = new Vector3(), segment = new Line3(), tolSq = tol * tol;
  return point => {
    box.min.copy(point).addScalar(-tol);
    box.max.copy(point).addScalar(tol);
    return visit(box.min, box.max, key => buckets.get(key)?.some(face => {
      if (face.getArea() > 0) {
        return face.closestPointToPoint(point, closest).distanceToSquared(point) <= tolSq;
      }
      return [[face.a, face.b], [face.b, face.c], [face.c, face.a]].some(([a, b]) =>
        (a.equals(b) ? a : segment.set(a, b).closestPointToPoint(point, true, closest))
          .distanceToSquared(point) <= tolSq);
    }));
  };
}

function covered(source, target, tol) {
  const near = proximityTest(target, tol);
  const sample = new Vector3();
  for (const { a, b, c } of source.faces) {
    if (![a, b, c].every(near)) return false;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      if (!near(sample.addVectors(p, q).multiplyScalar(0.5))) return false;
    }
    if (!near(sample.copy(a).add(b).add(c).multiplyScalar(1 / 3))) return false;
  }
  return true;
}

export function compareSurface(actualTriangles, expectedTriangles, { tol = 1e-4 } = {}) {
  if (!Number.isFinite(tol) || tol < 0) throw new RangeError('Invalid surface tolerance');
  const actual = describe(actualTriangles), expected = describe(expectedTriangles);
  if (actual.components !== expected.components) {
    return { ok: false, reason: 'Different component counts', actual: actual.components, expected: expected.components };
  }
  if (!actual.faces.length) return { ok: true };
  for (const side of ['min', 'max']) {
    for (const axis of ['x', 'y', 'z']) {
      if (Math.abs(actual.bounds[side][axis] - expected.bounds[side][axis]) > tol) {
        return { ok: false, reason: 'Different bounding boxes', side, axis };
      }
    }
  }
  if (!covered(actual, expected, tol)) return { ok: false, reason: 'Actual sample outside tolerance' };
  if (!covered(expected, actual, tol)) return { ok: false, reason: 'Expected sample outside tolerance' };
  return { ok: true };
}
