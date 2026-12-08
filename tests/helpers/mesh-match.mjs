export function geometryMap(actual, expected, tol = 1e-4) {
  if (actual.verts.length !== expected.verts.length || actual.faces.length !== expected.faces.length) return null;
  const map = Array(actual.verts.length).fill(-1), used = new Set();
  for (let i = 0; i < actual.verts.length; i++) {
    const candidates = expected.verts.map((point, j) => ({ j,
      distance: Math.hypot(...point.map((value, axis) => value - actual.verts[i][axis])) }))
      .filter(candidate => candidate.distance <= tol && !used.has(candidate.j))
      .sort((a, b) => a.distance - b.distance);
    if (!candidates.length) return null;
    map[i] = candidates[0].j;
    used.add(map[i]);
  }
  const unmatched = new Set(expected.faces.map((_, i) => i));
  const matches = [];
  for (const face of actual.faces) {
    const mapped = face.map(index => map[index]);
    let match = null;
    for (const i of unmatched) {
      const target = expected.faces[i];
      if (target.length !== mapped.length) continue;
      const offset = target.findIndex(vertex => vertex === mapped[0]);
      if (offset < 0 || mapped.some((vertex, j) => vertex !== target[(offset + j) % target.length])) continue;
      match = { index: i, offset };
      break;
    }
    if (!match) return null;
    unmatched.delete(match.index);
    matches.push(match);
  }
  return matches;
}

export function maxUVError(actual, expected) {
  const matches = geometryMap(actual, expected);
  if (!matches || !actual.uv || !expected.uv) return Infinity;
  let max = 0;
  for (const [{ index, offset }, face] of matches.map((match, face) => [match, face])) {
    const left = actual.uv[face], right = expected.uv[index];
    if (!left || !right || left.length !== right.length) return Infinity;
    for (let corner = 0; corner < left.length; corner++) for (let axis = 0; axis < 2; axis++) {
      max = Math.max(max, Math.abs(left[corner][axis] - right[(offset + corner) % right.length][axis]));
    }
  }
  return max;
}

export function uvMatches(actual, expected, tolerance = 1e-5) {
  return maxUVError(actual, expected) <= tolerance;
}
