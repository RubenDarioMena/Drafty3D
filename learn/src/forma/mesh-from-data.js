import { Mesh } from '../mesh.js';
import { available, select } from '../scene-ops.js';
import { FormaParameterError } from './command-validation.js';

export const meshFromDataCommand = 'forma.mesh_from_data';

function fail(paramId, reason) {
  throw new FormaParameterError(meshFromDataCommand, paramId, reason);
}

function vertexTriples(vertices) {
  if (vertices === null) fail('vertices', 'required');
  if (Array.isArray(vertices[0])) {
    for (const point of vertices) {
      if (!Array.isArray(point) || point.length !== 3 || !Array.from(point).every(Number.isFinite)) {
        fail('vertices', 'wrong-type');
      }
    }
    return vertices;
  }
  if (vertices.length % 3 || !vertices.every(Number.isFinite)) fail('vertices', 'wrong-type');
  const points = [];
  for (let i = 0; i < vertices.length; i += 3) points.push(vertices.slice(i, i + 3));
  return points;
}

function validateIndices(cycle, vertexCount, paramId) {
  for (const index of cycle) {
    if (!Number.isInteger(index)) fail(paramId, 'wrong-type');
    if (index < 0 || index >= vertexCount) fail(paramId, 'index-out-of-range');
  }
  if (new Set(cycle).size !== cycle.length) fail(paramId, 'repeated-vertex');
}

export function addMeshFromData(scene, { name, vertices, faces, edges, location, rotation }) {
  const points = vertexTriples(vertices);
  if (faces === null) fail('faces', 'required');
  const degrees = rotation.map(value => value / (Math.PI / 180));
  if (!degrees.every(Number.isFinite)) fail('rotation', 'out-of-range');

  const mesh = new Mesh({ vertexCapacity: points.length });
  const vertexIds = points.map(point => mesh.addVert(point));
  for (const face of faces) {
    if (face.length < 3) fail('faces', 'too-few-vertices');
    validateIndices(face, points.length, 'faces');
    mesh.addFaceOwned(face.map(index => vertexIds[index]));
  }
  for (const edge of edges) {
    if (edge.length !== 2) fail('edges', 'wrong-type');
    validateIndices(edge, points.length, 'edges');
    mesh.addEdge(vertexIds[edge[0]], vertexIds[edge[1]]);
  }

  const objectName = available(scene.objects, name || 'Mesh');
  const object = { name: objectName, mesh, location, rotation: degrees };
  return select({ ...scene, objects: [...scene.objects, object] }, objectName);
}
