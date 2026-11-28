import { Euler, Quaternion, Vector3 } from 'three';
import { Mesh } from '../mesh.js';

const identity = {
  location: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

function meshArrays(mesh = {}) {
  if (mesh.verts instanceof Map) {
    const ids = [...mesh.verts.keys()];
    const index = new Map(ids.map((id, i) => [id, i]));
    const faces = [...mesh.faces.values()].map(face => face.map(id => index.get(id)));
    return { verts: [...mesh.verts.values()].map(point => Array.from(point)), faces };
  }
  return { verts: mesh.verts ?? [], faces: mesh.faces ?? [] };
}

function worldPoint(point, object) {
  const location = object.location ?? identity.location;
  const rotation = object.rotation ?? identity.rotation;
  const scale = object.scale ?? identity.scale;
  const orientation = new Quaternion().setFromEuler(new Euler(...rotation.map(v => v * Math.PI / 180), 'XYZ'));
  const [x, y, z] = new Vector3(...point).multiply(new Vector3(...scale))
    .applyQuaternion(orientation).add(new Vector3(...location)).toArray();
  // Blender's OBJ exporter uses forward -Z and up Y.
  return [x, z, -y];
}

function fixed(value) {
  return (Math.abs(value) < 0.0000005 ? 0 : value).toFixed(6);
}

export function exportOBJ(scene) {
  const lines = [];
  let offset = 0;
  for (const object of scene.objects ?? []) {
    const { verts, faces } = meshArrays(object.mesh);
    lines.push('o ' + (object.name ?? 'Object'));
    for (const point of verts) lines.push('v ' + worldPoint(point, object).map(fixed).join(' '));
    lines.push('s 0');
    for (const face of faces) lines.push('f ' + face.map(index => index + offset + 1).join(' '));
    offset += verts.length;
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}

export function importOBJ(text) {
  if (typeof text !== 'string') throw new TypeError('OBJ input must be text');
  const vertices = [];
  const objects = [];
  let current = null;
  const ensureObject = () => {
    if (!current) {
      current = { name: 'Object', vertexIndices: [], faces: [] };
      objects.push(current);
    }
    return current;
  };

  for (const source of text.split(/\r?\n/)) {
    const line = source.trim();
    if (!line || line.startsWith('#')) continue;
    const [kind, ...args] = line.split(/\s+/);
    if (kind === 'o') {
      current = { name: args.join(' ') || 'Object', vertexIndices: [], faces: [] };
      objects.push(current);
    } else if (kind === 'v') {
      const point = args.slice(0, 3).map(Number);
      if (point.length !== 3 || !point.every(Number.isFinite)) throw new SyntaxError('Invalid OBJ vertex');
      vertices.push(point);
      ensureObject().vertexIndices.push(vertices.length - 1);
    } else if (kind === 'f') {
      if (args.length < 3) throw new SyntaxError('Invalid OBJ face');
      const face = args.map(token => {
        const raw = Number(token.split('/')[0]);
        if (!Number.isInteger(raw) || raw === 0) throw new SyntaxError('Invalid OBJ face index');
        const index = raw > 0 ? raw - 1 : vertices.length + raw;
        if (index < 0 || index >= vertices.length) throw new SyntaxError('OBJ face index is out of range');
        return index;
      });
      ensureObject().faces.push(face);
    }
  }

  const sceneObjects = objects.map(source => {
    const mesh = new Mesh();
    const indices = [...source.vertexIndices];
    const included = new Set(indices);
    for (const face of source.faces) for (const index of face) {
      if (!included.has(index)) { included.add(index); indices.push(index); }
    }
    const remap = new Map();
    for (const index of indices) {
      const [x, z, negY] = vertices[index];
      remap.set(index, mesh.addVert([x, -negY, z]));
    }
    for (const face of source.faces) mesh.addFace(face.map(index => remap.get(index)));
    return {
      name: source.name,
      collection: null,
      location: identity.location.slice(),
      rotation: identity.rotation.slice(),
      scale: identity.scale.slice(),
      hidden: false,
      mesh,
    };
  });
  return { objects: sceneObjects, collections: [], active: null, selected: [] };
}
