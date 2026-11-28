import { Mesh } from '../mesh.js';

const marker = '$flashcraftProjectType';

function encode(value) {
  if (value instanceof Mesh) {
    return { [marker]: 'Mesh', properties: encode(Object.fromEntries(Object.entries(value))) };
  }
  if (value instanceof Map) return { [marker]: 'Map', entries: [...value].map(([key, item]) => [encode(key), encode(item)]) };
  if (value instanceof Set) return { [marker]: 'Set', values: [...value].map(encode) };
  if (value instanceof Float64Array) return { [marker]: 'Float64Array', values: [...value] };
  if (ArrayBuffer.isView(value)) return { [marker]: value.constructor.name, values: [...value] };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
  }
  return value;
}

function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (!value || typeof value !== 'object') return value;
  if (value[marker] === 'Map') return new Map(value.entries.map(([key, item]) => [decode(key), decode(item)]));
  if (value[marker] === 'Set') return new Set(value.values.map(decode));
  if (value[marker] === 'Float64Array') return new Float64Array(value.values);
  if (value[marker] === 'Float32Array') return new Float32Array(value.values);
  if (value[marker] === 'Uint8Array') return new Uint8Array(value.values);
  if (value[marker] === 'Uint16Array') return new Uint16Array(value.values);
  if (value[marker] === 'Uint32Array') return new Uint32Array(value.values);
  if (value[marker] === 'Int8Array') return new Int8Array(value.values);
  if (value[marker] === 'Int16Array') return new Int16Array(value.values);
  if (value[marker] === 'Int32Array') return new Int32Array(value.values);
  if (value[marker] === 'Mesh') {
    const mesh = new Mesh();
    Object.assign(mesh, decode(value.properties));
    return mesh;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
}

export function saveProject(scene) {
  const project = { format: 'flashcraft-project', version: 1, scene: encode(scene) };
  if (scene?.modifiers !== undefined) project.modifiers = encode(scene.modifiers);
  return JSON.stringify(project);
}

export function loadProject(text) {
  const project = JSON.parse(text);
  if (project?.format !== 'flashcraft-project') throw new TypeError('Not a FlashCraft project');
  if (project.version !== 1) throw new RangeError('Unsupported FlashCraft project version: ' + project.version);
  if (!project.scene || typeof project.scene !== 'object') throw new TypeError('Project scene is missing');
  const scene = decode(project.scene);
  if (project.modifiers !== undefined && scene.modifiers === undefined) scene.modifiers = decode(project.modifiers);
  return scene;
}
