// Mesh diagnostics for agents (plan F1, docs/learn/PLAN_AGENTES_FORMA.md).
// Pure functions over polygon topology: no engine state, no DOM, no Three.js.
// Flat typed arrays and one union-find pass over corners keep 50 000 faces
// within the plan budget.

// Blender object matrix: translation · Rz · Ry · Rx (XYZ Euler) · scale.
export function objectMatrix({ location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  const [x, y, z] = rotation;
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  const r = [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
  return r.map((row, i) => [row[0] * scale[0], row[1] * scale[1], row[2] * scale[2], location[i]]);
}

// Positions as a flat Float64Array, faces as offsets into a corner array.
export function readTopology(source, copyPositions = true) {
  let positions;
  if (source.positions) positions = !copyPositions && source.positions instanceof Float64Array
    ? source.positions : Float64Array.from(source.positions);
  else {
    const verts = source.verts ?? [];
    positions = new Float64Array(verts.length * 3);
    verts.forEach((v, i) => { positions[3 * i] = v[0]; positions[3 * i + 1] = v[1]; positions[3 * i + 2] = v[2]; });
  }
  let offsets, corners;
  if (source.faceOffsets && source.faceIndices) {
    offsets = source.faceOffsets;
    corners = source.faceIndices;
  } else if (source.indices) {
    corners = Int32Array.from(source.indices);
    offsets = Int32Array.from({ length: Math.floor(corners.length / 3) + 1 }, (_, i) => 3 * i);
  } else {
    const faces = source.faces ?? [];
    offsets = new Int32Array(faces.length + 1);
    faces.forEach((face, i) => { offsets[i + 1] = offsets[i] + face.length; });
    corners = new Int32Array(offsets[faces.length]);
    faces.forEach((face, i) => corners.set(face, offsets[i]));
  }
  return { positions, offsets, corners };
}

function transformInPlace(positions, matrix) {
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    for (let a = 0; a < 3; a++) {
      const row = matrix[a];
      positions[i + a] = row[0] * x + row[1] * y + row[2] * z + row[3];
    }
  }
}

// Exactly coincident corners (split by display buffers at normal or UV seams)
// become one vertex, so that triangle buffers keep their topology.
function weld(topology) {
  const { positions, corners } = topology;
  const count = positions.length / 3;
  const ids = new Map();
  const remap = new Int32Array(count);
  const welded = [];
  for (let v = 0; v < count; v++) {
    const key = `${positions[3 * v]},${positions[3 * v + 1]},${positions[3 * v + 2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = welded.length / 3;
      ids.set(key, id);
      welded.push(positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]);
    }
    remap[v] = id;
  }
  return { positions: Float64Array.from(welded), offsets: topology.offsets, corners: corners.map(v => remap[v]) };
}

function unionFind(size) {
  const parent = new Int32Array(size);
  for (let i = 0; i < size; i++) parent[i] = i;
  const find = i => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  return { find, union };
}

function smallestShellPoint(positions, finite, sets, shellId, count) {
  const boxes = Array.from({ length: count }, () => ({
    min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], point: null,
  }));
  for (let v = 0; v < finite.length; v++) {
    if (!finite[v]) continue;
    const box = boxes[shellId[sets.find(v)]];
    box.point ??= Array.from(positions.subarray(3 * v, 3 * v + 3));
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[3 * v + axis];
      box.min[axis] = Math.min(box.min[axis], value);
      box.max[axis] = Math.max(box.max[axis], value);
    }
  }
  let shortest = Infinity, point = null;
  for (const { min, max, point: witness } of boxes) {
    const size = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    if (size < shortest) { shortest = size; point = witness; }
  }
  return point;
}

/**
 * Diagnose one mesh.
 *
 * `source` is any of:
 * - the Edit Mode cage format: `{ positions, faceOffsets, faceIndices }`;
 * - the Forma mesh format: `{ verts: [[x, y, z]], faces: [[i, j, k, ...]] }`;
 * - a triangle buffer from `engine.meshes()`: `{ positions, indices }`.
 *
 * Options: `transform` (`{ location, rotation, scale }`, radians) maps points to
 * world space; `weld` (default: true for triangle buffers) merges exactly
 * coincident corners first. With `shellWitnessAbove`, include a point on the
 * smallest shell when the shell count exceeds that limit.
 * With `issueWitnesses`, include a point for each located solidness issue.
 */
export function diagnose(source, options = {}) {
  const triangles = Boolean(source.indices) && !source.faceOffsets;
  let topology = readTopology(source, Boolean(options.transform));
  if (options.transform) transformInPlace(topology.positions, objectMatrix(options.transform));
  if (options.weld ?? triangles) topology = weld(topology);
  const { positions: P, offsets, corners } = topology;
  const pointCount = P.length / 3;
  const faceCount = offsets.length - 1;
  const cornerCount = offsets[faceCount] ?? 0;

  // Vertices: use, finiteness and bounds.
  const used = new Uint8Array(pointCount);
  for (let c = 0; c < cornerCount; c++) used[corners[c]] = 1;
  let nan = 0, loose = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const finite = new Uint8Array(pointCount);
  for (let v = 0; v < pointCount; v++) {
    if (!used[v]) { loose++; continue; }
    const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2];
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) { nan++; continue; }
    finite[v] = 1;
    if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
    if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
    if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
  }
  const hasBounds = Number.isFinite(min[0]);
  const size = hasBounds ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]] : [0, 0, 0];
  const diagonal = Math.hypot(...size);
  const areaEpsilon = (diagonal * 1e-7) ** 2;
  const witnesses = options.issueWitnesses ? {} : null;
  const point = vertex => Array.from(P.subarray(3 * vertex, 3 * vertex + 3));
  const midpoint = (a, b) => point(a).map((value, axis) => (value + P[3 * b + axis]) / 2);

  // Faces: area, signed volume (fan triangles) and degeneracy.
  let degenerate = 0, area = 0, signedVolume = 0;
  let areaX = 0, areaY = 0, areaZ = 0;
  for (let f = 0; f < faceCount; f++) {
    const start = offsets[f], end = offsets[f + 1], n = end - start;
    let distinct = 0, allFinite = true;
    for (let i = start; i < end; i++) {
      if (!finite[corners[i]]) allFinite = false;
      let repeated = false;
      for (let j = start; j < i; j++) if (corners[j] === corners[i]) { repeated = true; break; }
      if (!repeated) distinct++;
    }
    let faceArea = 0;
    if (distinct >= 3 && allFinite) {
      const a = 3 * corners[start];
      const ax = P[a], ay = P[a + 1], az = P[a + 2];
      let nx = 0, ny = 0, nz = 0;
      for (let i = 1; i + 1 < n; i++) {
        const b = 3 * corners[start + i], c = 3 * corners[start + i + 1];
        const bx = P[b], by = P[b + 1], bz = P[b + 2], cx = P[c], cy = P[c + 1], cz = P[c + 2];
        const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
        nx += uy * wz - uz * wy; ny += uz * wx - ux * wz; nz += ux * wy - uy * wx;
      }
      // Each fan shares a vertex. Moving the volume origin to the bounds
      // keeps the sign reliable for closed meshes far from the world origin.
      signedVolume += ((ax - min[0]) * nx + (ay - min[1]) * ny + (az - min[2]) * nz) / 6;
      areaX += nx; areaY += ny; areaZ += nz;
      faceArea = Math.hypot(nx, ny, nz) / 2;
      area += faceArea;
    }
    if (distinct < 3 || faceArea <= areaEpsilon) {
      degenerate++;
      if (witnesses && !witnesses.degenerateFaces) {
        for (let c = start; c < end; c++) {
          if (finite[corners[c]]) {
            witnesses.degenerateFaces = point(corners[c]);
            break;
          }
        }
      }
    }
  }

  // Edges. Each undirected edge keeps its use count, the direction of its first
  // use and the corners of that use at its lower and higher vertex. Edges are
  // found through buckets keyed by their lower vertex (no hash map).
  const bucketStart = new Int32Array(pointCount + 1);
  for (let f = 0; f < faceCount; f++) {
    const start = offsets[f], end = offsets[f + 1];
    for (let c = start; c < end; c++) {
      const a = corners[c], b = corners[c + 1 < end ? c + 1 : start];
      if (a !== b) bucketStart[(a < b ? a : b) + 1]++;
    }
  }
  for (let v = 0; v < pointCount; v++) bucketStart[v + 1] += bucketStart[v];
  const bucketEnd = bucketStart.slice(0, pointCount);
  const bucketHi = new Int32Array(bucketStart[pointCount]);
  const bucketEdge = new Int32Array(bucketStart[pointCount]);
  const edgeA = new Int32Array(cornerCount), edgeB = new Int32Array(cornerCount), uses = new Int32Array(cornerCount);
  const firstForward = new Uint8Array(cornerCount);
  const lowCorner = new Int32Array(cornerCount), highCorner = new Int32Array(cornerCount);
  let edgeCount = 0, flipped = 0;
  // Corners around one vertex join when their faces share an edge at it: a
  // vertex is manifold when all its corners end in one fan.
  const fans = unionFind(cornerCount);
  for (let f = 0; f < faceCount; f++) {
    const start = offsets[f], end = offsets[f + 1];
    for (let c = start; c < end; c++) {
      const next = c + 1 < end ? c + 1 : start;
      const a = corners[c], b = corners[next];
      if (a === b) continue;
      const forward = a < b;
      const lo = forward ? a : b, hi = forward ? b : a;
      const atLo = forward ? c : next, atHi = forward ? next : c;
      let e = -1;
      for (let k = bucketStart[lo]; k < bucketEnd[lo]; k++) if (bucketHi[k] === hi) { e = bucketEdge[k]; break; }
      if (e === -1) {
        e = edgeCount++;
        bucketHi[bucketEnd[lo]] = hi;
        bucketEdge[bucketEnd[lo]++] = e;
        edgeA[e] = lo; edgeB[e] = hi; uses[e] = 1; firstForward[e] = forward ? 1 : 0;
        lowCorner[e] = atLo; highCorner[e] = atHi;
        continue;
      }
      uses[e]++;
      if (uses[e] === 2 && firstForward[e] === (forward ? 1 : 0)) {
        flipped++;
        if (witnesses && finite[a] && finite[b]) witnesses.flippedEdges ??= midpoint(a, b);
      }
      fans.union(lowCorner[e], atLo);
      fans.union(highCorner[e], atHi);
    }
  }

  let boundary = 0, nonManifoldEdges = 0;
  const loops = unionFind(pointCount);
  for (let e = 0; e < edgeCount; e++) {
    const a = edgeA[e], b = edgeB[e];
    if (uses[e] === 1) {
      boundary++;
      loops.union(a, b);
      if (witnesses && finite[a] && finite[b]) witnesses.boundaryEdges ??= midpoint(a, b);
    } else if (uses[e] > 2) {
      nonManifoldEdges++;
      if (witnesses && finite[a] && finite[b]) witnesses.nonManifoldEdges ??= midpoint(a, b);
    }
  }

  // A vertex is non-manifold when its corners form more than one fan.
  const fanOf = new Int32Array(pointCount).fill(-1);
  const brokenVertex = new Uint8Array(pointCount);
  for (let c = 0; c < cornerCount; c++) {
    const v = corners[c], root = fans.find(c);
    if (fanOf[v] === -1) fanOf[v] = root;
    else if (fanOf[v] !== root) brokenVertex[v] = 1;
  }
  let nonManifoldVerts = 0;
  for (let v = 0; v < pointCount; v++) {
    nonManifoldVerts += brokenVertex[v];
    if (witnesses && brokenVertex[v] && finite[v]) witnesses.nonManifoldVerts ??= point(v);
  }

  // Shells: faces connected through shared vertices, with their own χ and loops.
  const shellSets = unionFind(pointCount);
  for (let f = 0; f < faceCount; f++) {
    for (let c = offsets[f] + 1; c < offsets[f + 1]; c++) shellSets.union(corners[offsets[f]], corners[c]);
  }
  const shellId = new Int32Array(pointCount).fill(-1);
  const shellEuler = [], shellLoops = [];
  const shellOfVertex = v => {
    const root = shellSets.find(v);
    if (shellId[root] === -1) { shellId[root] = shellEuler.length; shellEuler.push(0); shellLoops.push(0); }
    return shellId[root];
  };
  for (let v = 0; v < pointCount; v++) if (used[v]) shellEuler[shellOfVertex(v)]++;
  for (let f = 0; f < faceCount; f++) if (offsets[f + 1] > offsets[f]) shellEuler[shellOfVertex(corners[offsets[f]])]++;
  const loopSeen = new Uint8Array(pointCount);
  for (let e = 0; e < edgeCount; e++) {
    const s = shellOfVertex(edgeA[e]);
    shellEuler[s]--;
    if (uses[e] === 1) {
      const root = loops.find(edgeA[e]);
      if (!loopSeen[root]) { loopSeen[root] = 1; shellLoops[s]++; }
    }
  }

  const verts = pointCount - loose;
  const euler = verts - edgeCount + faceCount;
  const manifold = nonManifoldEdges === 0 && nonManifoldVerts === 0;
  // Genus of an orientable surface with b boundary loops: χ = 2 − 2g − b.
  const genus = manifold
    ? shellEuler.reduce((sum, chi, s) => sum + (2 - chi - shellLoops[s]) / 2, 0)
    : null;
  const watertight = faceCount > 0 && boundary === 0 && nonManifoldEdges === 0;
  const consistentWinding = flipped === 0;
  // Retain the world-origin convention when the oriented surface is open.
  if (hasBounds && !(watertight && consistentWinding)) {
    signedVolume += (min[0] * areaX + min[1] * areaY + min[2] * areaZ) / 6;
  }
  const volumeEpsilon = diagonal ** 3 * 1e-12;
  const inverted = watertight && consistentWinding && signedVolume < -volumeEpsilon;
  if (witnesses && inverted && finite[corners[0]]) witnesses.inverted = point(corners[0]);
  const solid = watertight && manifold && consistentWinding && nan === 0 && degenerate === 0 &&
    signedVolume > volumeEpsilon;

  return {
    source: triangles ? 'triangles' : 'polygons',
    verts, edges: edgeCount, faces: faceCount,
    loose, euler, genus, shells: shellEuler.length,
    watertight, solid, consistentWinding, inverted,
    boundaryEdges: boundary, nonManifoldEdges, nonManifoldVerts, flippedEdges: flipped,
    degenerateFaces: degenerate, nanVerts: nan,
    volume: Math.abs(signedVolume), signedVolume, area,
    bbox: hasBounds ? { min, max } : null, size,
    ...(witnesses ? { witnesses } : {}),
    ...(shellEuler.length > (options.shellWitnessAbove ?? Infinity)
      ? { smallestShellPoint: smallestShellPoint(P, finite, shellSets, shellId, shellEuler.length) } : {}),
  };
}

// Four significant digits; whole numbers from 1000 up; never "-0".
export function formatNumber(value) {
  if (!Number.isFinite(value)) return 'nan';
  if (Math.abs(value) >= 1000) return String(Math.round(value) || 0);
  const rounded = Number(value.toPrecision(4));
  return String(rounded === 0 ? 0 : rounded);
}

const vector = values => `[${values.map(formatNumber).join(',')}]`;

/**
 * One compact line per object, the same in the CLI and in MCP answers. Healthy
 * fields always appear (WT, NM, B, g, shells, vol, size); the others only when
 * something is wrong, so a clean model costs few tokens.
 */
export function formatDiagnosis(name, d) {
  const count = d.source === 'triangles' ? `T=${d.faces}` : `F=${d.faces}`;
  const parts = [`- ${name}: V=${d.verts} ${count}`, `WT=${d.watertight ? 'ok' : 'no'}`, `NM=${d.nonManifoldEdges}`,
    `B=${d.boundaryEdges}`];
  if (d.nonManifoldVerts) parts.push(`NMV=${d.nonManifoldVerts}`);
  if (!d.consistentWinding) parts.push(`CW=no(${d.flippedEdges})`);
  if (d.inverted) parts.push('inverted');
  if (d.degenerateFaces) parts.push(`deg=${d.degenerateFaces}`);
  if (d.nanVerts) parts.push(`nan=${d.nanVerts}`);
  if (d.loose) parts.push(`loose=${d.loose}`);
  parts.push(`g=${d.genus ?? '?'}`, `shells=${d.shells}`, `vol=${formatNumber(d.volume)}`);
  if (d.bbox) parts.push(`size=${vector(d.size)}`, `bbox=${vector(d.bbox.min)}..${vector(d.bbox.max)}`);
  return parts.join(' ');
}

/**
 * Diagnose every visible object of a Forma engine through its public API, with
 * modifiers evaluated and in world space. Until `engine.evaluatedMesh(name)`
 * exists (plan F0), this reads the triangle buffers of `engine.meshes()`, so the
 * face count is a triangle count (`T=`).
 */
export function diagnoseEngine(engine, { names } = {}) {
  return engine.meshes()
    .filter(mesh => !names || names.includes(mesh.name))
    .map(mesh => ({
      name: mesh.name,
      diagnosis: diagnose({ positions: mesh.positions, indices: mesh.indices },
        { transform: { location: mesh.location, rotation: mesh.rotation, scale: mesh.scale } }),
    }));
}
