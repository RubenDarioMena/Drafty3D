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

function distance(a, b) { return Math.hypot(...a.map((value, i) => value - b[i])); }

function edgeLength(mesh, a, b) { return distance(mesh.verts.get(a), mesh.verts.get(b)); }

function faceEdgeIndex(face, a, b) {
  return face.findIndex((vertex, i) => vertex === a && face[(i + 1) % face.length] === b ||
    vertex === b && face[(i + 1) % face.length] === a);
}

function uvAt(face, values, vertex) { return values[face.indexOf(vertex)]; }

// Opposite edges of a quad belong to the same ring. Count each mesh edge
// once, including the terminal edges of open rings.
function ringMeanLengths(mesh) {
  const means = new Map();
  for (const first of mesh.edges.keys()) {
    if (means.has(first)) continue;
    const ring = new Set([first]);
    let sum = 0;
    // Set iteration also visits the opposite edges discovered along the way.
    for (const edge of ring) {
      const [a, b] = mesh.edges.get(edge);
      sum += edgeLength(mesh, a, b);
      for (const faceId of mesh.edgeFaces.get(edge)) {
        const face = mesh.faces.get(faceId);
        if (face.length !== 4) continue;
        const i = faceEdgeIndex(face, a, b);
        ring.add(mesh.edgeBetween(face[(i + 2) % 4], face[(i + 3) % 4]));
      }
    }
    const mean = sum / ring.size;
    for (const edge of ring) means.set(edge, mean);
  }
  return means;
}

function extendFace(mesh, layer, sourceId, targetId, edgeId, mode, means) {
  const source = mesh.faces.get(sourceId), target = mesh.faces.get(targetId);
  if (source.length !== 4 || target.length !== 4) return false;
  const [edgeA, edgeB] = mesh.edges.get(edgeId);
  const index = faceEdgeIndex(source, edgeA, edgeB);
  if (index < 0) return false;
  const sourceUV = layer.get(sourceId);
  if (!sourceUV || sourceUV.length !== 4) return false;

  const a = source[index], b = source[(index + 1) % 4];
  const aInside = source[(index + 3) % 4], bInside = source[(index + 2) % 4];
  const aOut = target.find(vertex => vertex !== a && vertex !== b &&
    mesh.edgeBetween(a, vertex) !== undefined);
  const bOut = target.find(vertex => vertex !== a && vertex !== b &&
    mesh.edgeBetween(b, vertex) !== undefined);
  if (aOut === undefined || bOut === undefined) return false;

  let ratio = 1;
  if (mode === 'LENGTH_AVERAGE') {
    const inner = means.get(mesh.edgeBetween(a, aInside));
    const outer = means.get(mesh.edgeBetween(a, aOut));
    ratio = inner > 0 ? outer / inner : 1;
  } else if (mode === 'LENGTH') {
    const inner = edgeLength(mesh, a, aInside) + edgeLength(mesh, b, bInside);
    const outer = edgeLength(mesh, a, aOut) + edgeLength(mesh, b, bOut);
    ratio = inner > 1e-20 ? outer / inner : 1;
  }

  const aUV = uvAt(source, sourceUV, a), bUV = uvAt(source, sourceUV, b);
  const aInsideUV = uvAt(source, sourceUV, aInside), bInsideUV = uvAt(source, sourceUV, bInside);
  const next = Array(4);
  const targetA = target.indexOf(a), targetB = target.indexOf(b);
  next[targetA] = aUV.slice();
  next[targetB] = bUV.slice();
  const add = (point, inside) => point.map((value, axis) => value + (value - inside[axis]) * ratio);
  next[target.indexOf(aOut)] = add(aUV, aInsideUV);
  next[target.indexOf(bOut)] = add(bUV, bInsideUV);
  layer.set(targetId, next);
  return true;
}

export function followActiveQuads(mesh, { activeFace, mode = 'EVEN' } = {}) {
  const modes = new Set(['EVEN', 'LENGTH', 'LENGTH_AVERAGE']);
  mode = String(mode).toUpperCase();
  if (!modes.has(mode)) throw new RangeError(`Unknown Follow Active Quads mode: ${mode}`);
  const ids = [...mesh.faces.keys()];
  const faceId = mesh.indexMap?.faces?.[activeFace] ?? ids[activeFace];
  if (!Number.isInteger(activeFace) || !mesh.faces.has(faceId)) throw new RangeError('Invalid active face index');
  if (mesh.faces.get(faceId).length !== 4) throw new RangeError('Active face must be a quad');

  const layer = activeLayer(mesh);
  if (!layer.has(faceId) || layer.get(faceId).length !== 4) {
    throw new RangeError('Active face has no four-corner UV mapping');
  }

  const means = mode === 'LENGTH_AVERAGE' ? ringMeanLengths(mesh) : null;
  const visited = new Set([faceId]);
  const queue = [faceId];
  while (queue.length) {
    const sourceId = queue.shift();
    const face = mesh.faces.get(sourceId);
    if (face.length !== 4) continue;
    for (let i = 0; i < 4; i++) {
      const edge = mesh.edgeBetween(face[i], face[(i + 1) % 4]);
      for (const targetId of mesh.edgeFaces.get(edge) ?? []) {
        if (targetId === sourceId || visited.has(targetId) || mesh.faces.get(targetId).length !== 4) continue;
        if (!extendFace(mesh, layer, sourceId, targetId, edge, mode, means)) continue;
        visited.add(targetId);
        queue.push(targetId);
      }
    }
  }
  return mesh;
}
