const UV_EPSILON = 1e-5;

function activeLayer(mesh) {
  const name = mesh.activeUVLayer;
  return name ? mesh.uvLayers?.get(name) : null;
}

function sameUV(a, b, epsilon) {
  return a && b && Math.abs(a[0] - b[0]) <= epsilon && Math.abs(a[1] - b[1]) <= epsilon;
}

function edgeUVs(mesh, layer, faceId, a, b) {
  const face = mesh.faces.get(faceId);
  const uvs = layer?.get(faceId);
  if (!face || !uvs || uvs.length !== face.length) return null;
  const i = face.indexOf(a);
  const j = face.indexOf(b);
  if (i < 0 || j < 0 || (i + 1) % face.length !== j && (j + 1) % face.length !== i) return null;
  return [[a, uvs[i]], [b, uvs[j]]];
}

function facesShareUVEdge(mesh, layer, left, right, edge, epsilon) {
  const [a, b] = mesh.edges.get(edge);
  const leftUV = edgeUVs(mesh, layer, left, a, b);
  const rightUV = edgeUVs(mesh, layer, right, a, b);
  return leftUV && rightUV && leftUV.every(([vertex, uv]) =>
    sameUV(uv, rightUV.find(([other]) => other === vertex)?.[1], epsilon));
}

/** Return connected UV islands as arrays of stable face IDs. */
export function uvIslands(mesh, epsilon = UV_EPSILON) {
  if (epsilon && typeof epsilon === 'object') epsilon = epsilon.epsilon ?? epsilon.tolerance ?? UV_EPSILON;
  if (!(epsilon >= 0) || !Number.isFinite(epsilon)) throw new RangeError('UV tolerance must be non-negative');

  const layer = activeLayer(mesh);
  const adjacency = new Map([...mesh.faces.keys()].map(face => [face, new Set()]));
  if (layer) for (const [edge, incident] of mesh.edgeFaces) {
    const faces = [...incident];
    for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
      if (!facesShareUVEdge(mesh, layer, faces[i], faces[j], edge, epsilon)) continue;
      adjacency.get(faces[i]).add(faces[j]);
      adjacency.get(faces[j]).add(faces[i]);
    }
  }

  const islands = [];
  const visited = new Set();
  for (const face of mesh.faces.keys()) {
    if (visited.has(face)) continue;
    const island = new Set([face]);
    const queue = [face];
    visited.add(face);
    while (queue.length) for (const next of adjacency.get(queue.shift())) {
      if (visited.has(next)) continue;
      visited.add(next);
      island.add(next);
      queue.push(next);
    }
    islands.push(island);
  }
  return islands;
}

/** Mark geometry edges that separate UV islands as seams. */
export function seamsFromIslands(mesh) {
  if (!mesh.seams) mesh.seams = new Set();
  const layer = activeLayer(mesh);
  for (const [edge, incident] of mesh.edgeFaces) {
    const faces = [...incident];
    if (faces.length > 1 && faces.some((face, index) => faces.slice(index + 1)
      .some(other => !facesShareUVEdge(mesh, layer, face, other, edge, UV_EPSILON)))) mesh.seams.add(edge);
  }
  return mesh;
}
