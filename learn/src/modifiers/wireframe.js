import { Mesh } from '../mesh.js';
import { cross, faceNormal, unit } from '../ops/geometry.js';

export const wireframeDefaults = Object.freeze({
  thickness: 0.02,
  offset: 0,
  use_even_offset: false,
  use_relative_offset: false,
  use_boundary: false,
  use_replace: true,
  use_crease: false,
});

const clampDot = value => Math.max(-1, Math.min(1, value));
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
const addScaled = (point, direction, distance) => point.map((value, axis) => value + direction[axis] * distance);

function angleBetween(a, b) {
  return Math.acos(clampDot(dot(unit(a), unit(b))));
}

function vertexNormals(mesh) {
  const sums = new Map(Array.from(mesh.verts.keys(), id => [id, [0, 0, 0]]));
  for (const [face, cycle] of mesh.faces) {
    const normal = faceNormal(mesh, face);
    for (let i = 0; i < cycle.length; i++) {
      const vertex = cycle[i];
      const point = mesh.verts.get(vertex);
      const before = subtract(mesh.verts.get(cycle[(i + cycle.length - 1) % cycle.length]), point);
      const after = subtract(mesh.verts.get(cycle[(i + 1) % cycle.length]), point);
      const angle = angleBetween(before, after);
      const sum = sums.get(vertex);
      for (let axis = 0; axis < 3; axis++) sum[axis] += normal[axis] * angle;
    }
  }
  return new Map([...sums].map(([vertex, sum]) => [vertex, unit(sum)]));
}

function relativeScales(mesh, useRelativeOffset) {
  const scales = new Map();
  for (const [vertex, edges] of mesh.vertexEdges) {
    if (!useRelativeOffset || !edges.size) {
      scales.set(vertex, 1);
      continue;
    }
    let length = 0;
    for (const edge of edges) {
      const [a, b] = mesh.edges.get(edge);
      length += Math.hypot(...subtract(mesh.verts.get(a), mesh.verts.get(b)));
    }
    scales.set(vertex, length / edges.size);
  }
  return scales;
}

function cornerBisector(mesh, cycle, index) {
  const vertex = cycle[index];
  const point = mesh.verts.get(vertex);
  const before = unit(subtract(mesh.verts.get(cycle[(index + cycle.length - 1) % cycle.length]), point));
  const after = unit(subtract(mesh.verts.get(cycle[(index + 1) % cycle.length]), point));
  const angle = angleBetween(before, after);
  return { direction: unit(before.map((value, axis) => value + after[axis])), angle };
}

function boundaryOffsets(mesh, normals, scales, thickness, offset, useEvenOffset, selectedFaces) {
  const incident = new Map();
  for (const [edge] of mesh.edges) {
    const [a, b] = mesh.edges.get(edge);
    const faces = [...mesh.facesOfEdge(edge)].filter(face => selectedFaces.has(face));
    if (faces.length !== 1) continue;
    const face = faces[0];
    const cycle = mesh.faces.get(face);
    let start, end;
    for (let i = 0; i < cycle.length; i++) {
      if (mesh.edgeBetween(cycle[i], cycle[(i + 1) % cycle.length]) === edge) {
        start = cycle[i];
        end = cycle[(i + 1) % cycle.length];
        break;
      }
    }
    if (start === undefined) continue;
    const record = { start, end, normal: faceNormal(mesh, face) };
    for (const vertex of [a, b]) {
      if (!incident.has(vertex)) incident.set(vertex, []);
      incident.get(vertex).push(record);
    }
  }

  const offsets = new Map();
  for (const [vertex, edges] of incident) {
    if (edges.length < 2) continue;
    const normal = normals.get(vertex);
    const [first, second] = edges;
    const plane = unit(first.normal.map((v, i) => v + second.normal[i]));
    const point = mesh.verts.get(vertex);
    const rays = [first, second].map(edge =>
      unit(subtract(mesh.verts.get(edge.start === vertex ? edge.end : edge.start), point)));
    const tangent = subtract(rays[1], rays[0]);
    let bisector = unit(cross(plane, tangent));
    // The face tangents point inward and disambiguate the outward sign.
    const inward = [first, second].map(edge =>
      unit(cross(edge.normal, subtract(mesh.verts.get(edge.end), mesh.verts.get(edge.start)))));
    if (dot(bisector, inward[0]) + dot(bisector, inward[1]) > 0) bisector = bisector.map(v => -v);
    const scale = scales.get(vertex);
    let evenScale = 1;
    if (useEvenOffset) {
      const projected = rays.map(ray => addScaled(ray, plane, -dot(ray, plane)));
      const halfTurn = (Math.PI - angleBetween(...projected)) / 2;
      if (halfTurn >= 1e-8) evenScale = 1 / Math.abs(Math.cos(halfTurn));
    }
    const center = thickness * scale * offset / 2;
    const width = thickness * scale * evenScale / 2;
    offsets.set(vertex, addScaled(mesh.verts.get(vertex), normal, center).map((value, axis) => value + bisector[axis] * width));
  }
  return offsets;
}

export function evaluateWireframe(mesh, {
  thickness, offset, use_even_offset, use_relative_offset, use_boundary, use_replace, use_crease,
  faceIds = [...mesh.faces.keys()], normalMesh = mesh,
}) {
  if (!Number.isFinite(thickness) || thickness < 0 || !Number.isFinite(offset) || offset < -1 || offset > 1 ||
      [use_even_offset, use_relative_offset, use_boundary, use_replace, use_crease].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Wireframe settings');
  }
  if (!thickness) return use_replace ? new Mesh() : mesh;

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const original = new Map();
  if (!use_replace) {
    for (const [id, point] of mesh.verts) original.set(id, result.addVert(point));
    for (const [a, b] of mesh.edges.values()) result.addEdge(original.get(a), original.get(b));
    for (const [face, cycle] of mesh.faces) {
      const outputFace = result.addFace(cycle.map(id => original.get(id)), mesh.materialIndices.get(face) ?? 0);
      if (mesh.smoothFaces.has(face)) result.smoothFaces.add(outputFace);
    }
  }

  const selectedFaces = new Set(faceIds.filter(face => mesh.faces.has(face)));
  const normals = vertexNormals(normalMesh);
  const scales = relativeScales(normalMesh, use_relative_offset);
  const layers = new Map();
  const surfaceVertices = new Set();
  for (const face of selectedFaces) for (const vertex of mesh.faces.get(face)) surfaceVertices.add(vertex);
  for (const vertex of mesh.verts.keys()) {
    if (!surfaceVertices.has(vertex)) continue;
    const normal = normals.get(vertex);
    const scale = scales.get(vertex);
    const center = thickness * scale * offset / 2;
    const half = thickness * scale / 2;
    const point = mesh.verts.get(vertex);
    layers.set(vertex, {
      low: result.addVert(addScaled(point, normal, center - half)),
      high: result.addVert(addScaled(point, normal, center + half)),
    });
  }

  const corners = new Map();
  for (const face of selectedFaces) {
    const cycle = mesh.faces.get(face);
    const faceCorners = new Map();
    for (let i = 0; i < cycle.length; i++) {
      const vertex = cycle[i];
      const point = mesh.verts.get(vertex);
      const { direction, angle } = cornerBisector(mesh, cycle, i);
      const scale = scales.get(vertex);
      const evenScale = use_even_offset ? 1 / Math.max(Math.sin(angle / 2), 1e-12) : 1;
      const center = thickness * scale * offset / 2;
      const width = thickness * scale * evenScale / 2;
      const corner = addScaled(addScaled(point, normals.get(vertex), center), direction, width);
      faceCorners.set(vertex, result.addVert(corner));
    }
    corners.set(face, faceCorners);
  }

  const boundary = use_boundary
    ? boundaryOffsets(mesh, normals, scales, thickness, offset, use_even_offset, selectedFaces)
    : new Map();
  const boundaryIds = new Map([...boundary].map(([vertex, point]) => [vertex, result.addVert(point)]));

  const orderedEdges = [];
  const visitedEdges = new Set();
  for (const face of selectedFaces) {
    const cycle = mesh.faces.get(face);
    for (let index = 0; index < cycle.length; index++) {
      const edge = mesh.edgeBetween(cycle[index], cycle[(index + 1) % cycle.length]);
      if (!visitedEdges.has(edge)) { visitedEdges.add(edge); orderedEdges.push(edge); }
    }
  }
  for (const edge of orderedEdges) {
    const [a, b] = mesh.edges.get(edge);
    const faces = [...mesh.facesOfEdge(edge)].filter(face => selectedFaces.has(face));
    if (!faces.length) continue;
    const layersA = layers.get(a), layersB = layers.get(b);
    if (!layersA || !layersB) continue;
    const emitFaceSide = (face, start, end) => {
      const faceCorners = corners.get(face);
      const startCorner = faceCorners.get(start), endCorner = faceCorners.get(end);
      const startLayers = layers.get(start), endLayers = layers.get(end);
      const material = mesh.materialIndices.get(face) ?? 0;
      const low = result.addFace([startCorner, endCorner, endLayers.low, startLayers.low], material);
      const high = result.addFace([endCorner, startCorner, startLayers.high, endLayers.high], material);
      if (mesh.smoothFaces.has(face)) { result.smoothFaces.add(low); result.smoothFaces.add(high); }
    };
    for (const face of faces) {
      const cycle = mesh.faces.get(face);
      for (let i = 0; i < cycle.length; i++) {
        const start = cycle[i], end = cycle[(i + 1) % cycle.length];
        if (mesh.edgeBetween(start, end) === edge) {
          emitFaceSide(face, start, end);
          break;
        }
      }
    }
    if (faces.length === 1 && use_boundary && boundaryIds.has(a) && boundaryIds.has(b)) {
      const cycle = mesh.faces.get(faces[0]);
      for (let i = 0; i < cycle.length; i++) {
        const start = cycle[i], end = cycle[(i + 1) % cycle.length];
        if (mesh.edgeBetween(start, end) !== edge) continue;
        const startLayers = layers.get(start), endLayers = layers.get(end);
        const material = mesh.materialIndices.get(faces[0]) ?? 0;
        const low = result.addFace([boundaryIds.get(end), boundaryIds.get(start), startLayers.low, endLayers.low], material);
        const high = result.addFace([boundaryIds.get(start), boundaryIds.get(end), endLayers.high, startLayers.high], material);
        if (mesh.smoothFaces.has(faces[0])) { result.smoothFaces.add(low); result.smoothFaces.add(high); }
        break;
      }
    }
  }
  const orderedVertices = [...original.values()];
  const inserted = new Set(orderedVertices);
  const append = vertex => {
    if (vertex !== undefined && !inserted.has(vertex)) { inserted.add(vertex); orderedVertices.push(vertex); }
  };
  for (const vertex of mesh.verts.keys()) {
    const pair = layers.get(vertex);
    if (pair) { append(pair.low); append(pair.high); }
  }
  for (const face of selectedFaces) {
    const cycle = mesh.faces.get(face), faceCorners = corners.get(face);
    for (let index = 0; index < cycle.length; index++) {
      const start = cycle[index], end = cycle[(index + 1) % cycle.length];
      append(faceCorners.get(start));
      append(boundaryIds.get(start));
      append(boundaryIds.get(end));
      append(faceCorners.get(end));
    }
  }
  for (const id of result.verts.keys()) append(id);
  result.verts = new Map(orderedVertices.map(id => [id, result.verts.get(id)]));
  return result;
}
