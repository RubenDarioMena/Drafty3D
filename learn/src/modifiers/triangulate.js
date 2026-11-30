import { clipNgon } from './polyfill.js';
import { Mesh, edgeKey } from '../mesh.js';

const triangulateSources = new WeakMap();

export const triangulateDefaults = Object.freeze({
  quad_method: 'BEAUTY', ngon_method: 'BEAUTY', min_vertices: 4,
});

const copyCornerValue = value => value == null ? value : Array.from(value);

function distanceSq(a, b) {
  return a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0);
}

function triangleQuality(mesh, a, b, c) {
  const p = [a, b, c].map(id => mesh.verts.get(id));
  const lengths = [distanceSq(p[0], p[1]), distanceSq(p[1], p[2]), distanceSq(p[2], p[0])];
  if (lengths.some(length => length === 0)) return 0;
  const angles = [
    Math.acos(Math.max(-1, Math.min(1, (lengths[0] + lengths[2] - lengths[1]) / (2 * Math.sqrt(lengths[0] * lengths[2]))))),
    Math.acos(Math.max(-1, Math.min(1, (lengths[0] + lengths[1] - lengths[2]) / (2 * Math.sqrt(lengths[0] * lengths[1]))))),
    Math.acos(Math.max(-1, Math.min(1, (lengths[1] + lengths[2] - lengths[0]) / (2 * Math.sqrt(lengths[1] * lengths[2]))))),
  ];
  return Math.min(...angles);
}

function splitQuad(mesh, face, method) {
  const [a, b, c, d] = face;
  if (method === 'FIXED') return [[a, b, c], [a, c, d]];
  if (method === 'FIXED_ALTERNATE') return [[a, b, d], [b, c, d]];
  const ac = Math.min(triangleQuality(mesh, a, b, c), triangleQuality(mesh, a, c, d));
  const bd = Math.min(triangleQuality(mesh, a, b, d), triangleQuality(mesh, b, c, d));
  if (method === 'SHORTEST_DIAGONAL') {
    return distanceSq(mesh.verts.get(a), mesh.verts.get(c)) < distanceSq(mesh.verts.get(b), mesh.verts.get(d))
      ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
  }
  // Beauty maximizes the least angle in either half of the quad; ties use
  // the second diagonal, matching the stable winding of Blender's BMesh op.
  return ac > bd ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
}

function polygonProjection(mesh, face) {
  const points = face.map(id => mesh.verts.get(id));
  const normal = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const drop = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  return points.map(point => drop === 0 ? [point[1], point[2]] : drop === 1 ? [point[0], point[2]] : [point[0], point[1]]);
}

function orient2(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointInTriangle(point, a, b, c, winding) {
  const epsilon = 1e-12;
  return orient2(a, b, point) * winding >= -epsilon &&
    orient2(b, c, point) * winding >= -epsilon &&
    orient2(c, a, point) * winding >= -epsilon;
}

function triangulateNgon(mesh, face, method) {
  if (method === 'CLIP') return clipNgon(face, face.map(id => mesh.verts.get(id)));
  if (face.length === 3) return [face];
  const projected = polygonProjection(mesh, face);
  const area = projected.reduce((sum, point, i) => {
    const next = projected[(i + 1) % projected.length];
    return sum + point[0] * next[1] - next[0] * point[1];
  }, 0);
  const winding = area < 0 ? -1 : 1;
  if (face.length >= 6 && face.length % 2 === 0 && projected.every((point, i) =>
      orient2(projected[(i + projected.length - 1) % projected.length], point,
        projected[(i + 1) % projected.length]) * winding > 1e-12)) {
    // On an even convex polygon, clip alternating boundary ears first. This
    // leaves a smaller convex polygon of every other corner, which is then
    // triangulated with the same winding.
    const triangles = [];
    for (let i = 0; i < face.length; i += 2) {
      triangles.push([face[(i + face.length - 1) % face.length], face[i], face[(i + 1) % face.length]]);
    }
    const inner = face.filter((_, i) => i % 2 === 1);
    if (inner.length === 3) triangles.push(inner);
    else if (inner.length === 4) {
      const [a, b, c, d] = inner;
      triangles.push([a, b, d], [b, c, d]);
    } else {
      for (let i = 1; i < inner.length - 1; i++) triangles.push([inner[0], inner[i], inner[i + 1]]);
    }
    return triangles;
  }
  const remaining = [...face];
  const triangles = [];
  while (remaining.length > 3) {
    const ears = [];
    for (let i = 0; i < remaining.length; i++) {
      const previous = (i + remaining.length - 1) % remaining.length;
      const next = (i + 1) % remaining.length;
      const a = projected[face.indexOf(remaining[previous])];
      const b = projected[face.indexOf(remaining[i])];
      const c = projected[face.indexOf(remaining[next])];
      if (orient2(a, b, c) * winding <= 1e-12) continue;
      if (remaining.some((id, j) => j !== previous && j !== i && j !== next &&
          pointInTriangle(projected[face.indexOf(id)], a, b, c, winding))) continue;
      const triangle = [remaining[previous], remaining[i], remaining[next]];
      ears.push({ i, triangle, quality: triangleQuality(mesh, ...triangle) });
    }
    if (!ears.length) {
      // Degenerate polygons can have no strictly convex ear; clipping the
      // first corner still preserves orientation and avoids an infinite loop.
      const i = 0;
      ears.push({ i, triangle: [remaining.at(-1), remaining[0], remaining[1]], quality: -Infinity });
    }
    const ear = ears.reduce((best, current) =>
      current.quality > best.quality + 1e-4 ? current : best);
    triangles.push(ear.triangle);
    remaining.splice(ear.i, 1);
  }
  triangles.push(remaining);
  return triangles;
}

export function evaluateTriangulate(mesh, { quad_method, ngon_method, min_vertices }, _frame, context = {}) {
  if (!['BEAUTY', 'FIXED', 'FIXED_ALTERNATE', 'SHORTEST_DIAGONAL'].includes(quad_method)) {
    throw new RangeError('Invalid Triangulate quad method');
  }
  if (!['BEAUTY', 'CLIP'].includes(ngon_method)) throw new RangeError('Invalid Triangulate ngon method');
  if (!Number.isInteger(min_vertices) || min_vertices < 3) throw new RangeError('Invalid Triangulate minimum vertices');

  const displayOnly = context.displayOnly && context.dropCapabilities?.includes('connectivity') &&
    !mesh.smoothFaces.size && !mesh.customNormals.size;
  const preserveVertexAttributes = displayOnly && !context.dropCapabilities?.includes('vertexAttributes');
  const preserveCornerAttributes = displayOnly && !context.dropCapabilities?.includes('cornerAttributes');
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const remap = new Map();
  const reuseVertexIds = displayOnly && mesh.nextId.verts === mesh.verts.size;
  if (reuseVertexIds) {
    result.verts = mesh.verts;
    result.nextId.verts = mesh.nextId.verts;
  } else {
    for (const [id, point] of mesh.verts) remap.set(id, displayOnly
      ? result.nextId.verts++ : result.addVert(point));
    if (displayOnly) for (const [id, point] of mesh.verts) result.verts.set(remap.get(id), new Float64Array(point));
  }
  if (!displayOnly) for (const [a, b] of mesh.edges.values()) result.addEdge(remap.get(a), remap.get(b));
  const edgeCounts = displayOnly && !context.dropCapabilities?.includes('edgeBoundaryCounts') ? new Map() : null;
  const outputVertex = id => reuseVertexIds ? id : remap.get(id);
  if (preserveVertexAttributes) {
    result.vertexGroups = [...mesh.vertexGroups];
    result.activeVertexGroupIndex = mesh.activeVertexGroupIndex;
    for (const [id, weights] of mesh.vertexWeights) result.vertexWeights.set(outputVertex(id), new Map(weights));
    for (const [name, attribute] of mesh.colorAttributes) if (attribute.domain === 'POINT') {
      result.colorAttributes.set(name, { ...attribute, data: new Map([...attribute.data].map(([id, value]) =>
        [outputVertex(id), Array.from(value)])) });
    }
    result.activeColorAttribute = mesh.activeColorAttribute;
    result.renderColorAttribute = mesh.renderColorAttribute;
  }
  if (preserveCornerAttributes) {
    result.uvLayers = new Map([...mesh.uvLayers.keys()].map(name => [name, new Map()]));
    result.activeUVLayer = mesh.activeUVLayer;
    for (const [name, attribute] of mesh.colorAttributes) if (attribute.domain === 'CORNER') {
      result.colorAttributes.set(name, { ...attribute, data: new Map() });
    }
    result.activeColorAttribute = mesh.activeColorAttribute;
    result.renderColorAttribute = mesh.renderColorAttribute;
  }
  const addChildFace = (sourceId, sourceFace, cycle, materialIndex) => {
    const outputCycle = cycle.map(outputVertex);
    const child = displayOnly ? addDisplayFace(result, outputCycle, materialIndex, edgeCounts)
      : result.addFaceGenerated(outputCycle, materialIndex);
    if (mesh.smoothFaces.has(sourceId)) result.smoothFaces.add(child);
    if (preserveCornerAttributes) {
      for (const [name, layer] of mesh.uvLayers) {
        const corners = layer.get(sourceId);
        if (corners) result.uvLayers.get(name).set(child, cycle.map(vertex =>
          copyCornerValue(corners[sourceFace.indexOf(vertex)])));
      }
      for (const [name, attribute] of mesh.colorAttributes) if (attribute.domain === 'CORNER') {
        const corners = attribute.data.get(sourceId);
        if (corners) result.colorAttributes.get(name).data.set(child, cycle.map(vertex =>
          copyCornerValue(corners[sourceFace.indexOf(vertex)])));
      }
    }
    return child;
  };
  for (const [faceId, face] of mesh.faces) {
    const materialIndex = mesh.materialIndices.get(faceId) ?? 0;
    if (face.length < min_vertices) {
      addChildFace(faceId, face, face, materialIndex);
    } else if (face.length === 4) {
      for (const triangle of splitQuad(mesh, face, quad_method)) addChildFace(faceId, face, triangle, materialIndex);
    } else {
      for (const triangle of triangulateNgon(mesh, face, ngon_method)) addChildFace(faceId, face, triangle, materialIndex);
    }
  }
  if (edgeCounts) result.displayEdgeCounts = edgeCounts;
  triangulateSources.set(result, { outputVertex });
  return result;
}

export function updateTriangulatePositions(input, output, dirtyVertices) {
  const data = triangulateSources.get(output);
  if (!data) return null;
  const outputVertices = new Set();
  for (const source of dirtyVertices) {
    const targetId = data.outputVertex(source), target = output.verts.get(targetId), point = input.verts.get(source);
    if (!target || !point) return null;
    target.set(point);
    outputVertices.add(targetId);
  }
  return { mesh: output, dirtyVertices: outputVertices };
}

function addDisplayFace(mesh, cycle, materialIndex, edgeCounts) {
  const id = mesh.nextId.faces++;
  mesh.faces.set(id, cycle);
  if (materialIndex || mesh.materialIndicesExplicit) mesh.materialIndices.set(id, materialIndex);
  for (let index = 0; edgeCounts && index < cycle.length; index++) {
    const key = edgeKey(cycle[index], cycle[(index + 1) % cycle.length]);
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
  }
  return id;
}
