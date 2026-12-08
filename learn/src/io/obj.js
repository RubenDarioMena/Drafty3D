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
    const faceIds = [...mesh.faces.keys()];
    const faces = faceIds.map(id => mesh.faces.get(id).map(vertex => index.get(vertex)));
    const uv = faceIds.map(id => mesh.uvLayers?.get(mesh.activeUVLayer)?.get(id));
    return { verts: [...mesh.verts.values()].map(point => Array.from(point)), faces, uv };
  }
  return { verts: mesh.verts ?? [], faces: mesh.faces ?? [], uv: mesh.uv ?? [] };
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
  let uvOffset = 0;
  for (const object of scene.objects ?? []) {
    const { verts, faces, uv = [] } = meshArrays(object.mesh);
    lines.push('o ' + (object.name ?? 'Object'));
    for (const point of verts) lines.push('v ' + worldPoint(point, object).map(fixed).join(' '));
    const uvIndices = faces.map((face, faceIndex) => face.map((_, corner) => {
      const value = uv[faceIndex]?.[corner];
      if (!value) return null;
      lines.push('vt ' + value.map(fixed).join(' '));
      return ++uvOffset;
    }));
    lines.push('s 0');
    for (const [faceIndex, face] of faces.entries()) lines.push('f ' + face.map((index, corner) => {
      const vertex = index + offset + 1;
      const texture = uvIndices[faceIndex][corner];
      return texture ? vertex + '/' + texture : String(vertex);
    }).join(' '));
    offset += verts.length;
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}

export function importOBJ(text) {
  if (typeof text !== 'string') throw new TypeError('OBJ input must be text');
  const vertices = [];
  const texcoords = [];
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
    } else if (kind === 'vt') {
      const uv = args.slice(0, 2).map(Number);
      if (uv.length !== 2 || !uv.every(Number.isFinite)) throw new SyntaxError('Invalid OBJ texture coordinate');
      texcoords.push(uv);
    } else if (kind === 'f') {
      if (args.length < 3) throw new SyntaxError('Invalid OBJ face');
      const parsed = args.map(token => {
        const [vertexToken, textureToken = ''] = token.split('/');
        const raw = Number(vertexToken);
        if (!Number.isInteger(raw) || raw === 0) throw new SyntaxError('Invalid OBJ face index');
        const index = raw > 0 ? raw - 1 : vertices.length + raw;
        if (index < 0 || index >= vertices.length) throw new SyntaxError('OBJ face index is out of range');
        let texture;
        if (textureToken) {
          const textureRaw = Number(textureToken);
          if (!Number.isInteger(textureRaw) || textureRaw === 0) throw new SyntaxError('Invalid OBJ texture index');
          texture = textureRaw > 0 ? textureRaw - 1 : texcoords.length + textureRaw;
          if (texture < 0 || texture >= texcoords.length) throw new SyntaxError('OBJ texture index is out of range');
        }
        return { vertex: index, texture };
      });
      ensureObject().faces.push({ vertices: parsed.map(item => item.vertex),
        uv: parsed.every(item => item.texture !== undefined) ? parsed.map(item => texcoords[item.texture]) : null });
    }
  }

  const sceneObjects = objects.map(source => {
    const mesh = new Mesh();
    const indices = [...source.vertexIndices];
    const included = new Set(indices);
    for (const face of source.faces) for (const index of face.vertices) {
      if (!included.has(index)) { included.add(index); indices.push(index); }
    }
    const remap = new Map();
    for (const index of indices) {
      const [x, z, negY] = vertices[index];
      remap.set(index, mesh.addVert([x, -negY, z]));
    }
    for (const face of source.faces) {
      const id = mesh.addFace(face.vertices.map(index => remap.get(index)));
      if (face.uv) {
        if (!mesh.uvLayers.has('UVMap')) mesh.uvLayers.set('UVMap', new Map());
        mesh.uvLayers.get('UVMap').set(id, face.uv.map(value => value.slice()));
      }
    }
    if (mesh.uvLayers.has('UVMap')) mesh.activeUVLayer = 'UVMap';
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
