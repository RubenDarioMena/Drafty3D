import { Mesh } from '../mesh.js';

const marker = '$flashcraftProjectType';
export const LIBRARY_PROJECT_VERSION = 2;

const projectMigrations = new Map();

export class UnsupportedProjectVersionError extends RangeError {
  constructor(version) {
    super(`Unsupported FlashCraft project version: ${version} (current version: ${LIBRARY_PROJECT_VERSION})`);
  }
}

/** Register a pure migration from one library project version to the next. */
export function registerProjectMigration(fromVersion, migrate) {
  if (!Number.isInteger(fromVersion) || fromVersion < 1 || typeof migrate !== 'function') {
    throw new TypeError('A project migration needs a positive source version and a function');
  }
  const previous = projectMigrations.get(fromVersion);
  projectMigrations.set(fromVersion, migrate);
  return () => {
    if (projectMigrations.get(fromVersion) !== migrate) return;
    if (previous) projectMigrations.set(fromVersion, previous);
    else projectMigrations.delete(fromVersion);
  };
}

registerProjectMigration(1, project => ({
  ...project,
  version: 2,
  metadata: project.metadata ?? {},
}));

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

/** Serialize a Forma library document with editable project metadata. */
export function saveLibraryProject(scene, metadata = {}, fields = {}) {
  return JSON.stringify({ ...fields, format: 'flashcraft-project', version: LIBRARY_PROJECT_VERSION,
    metadata: encode(metadata), scene: encode(scene) });
}

/** Load and migrate library documents, returning decoded scene and metadata. */
export function loadLibraryProject(text) {
  let project = JSON.parse(text);
  if (project?.format !== 'flashcraft-project') throw new TypeError('Not a FlashCraft project');
  if (!Object.hasOwn(project, 'version')) project.version = 1;
  if (!Number.isInteger(project.version) || project.version < 1 || project.version > LIBRARY_PROJECT_VERSION) {
    throw new UnsupportedProjectVersionError(project.version);
  }
  while (project.version < LIBRARY_PROJECT_VERSION) {
    const migrate = projectMigrations.get(project.version);
    if (!migrate) throw new RangeError(`No FlashCraft project migration from version ${project.version}`);
    const previousVersion = project.version;
    const migrated = migrate(project);
    if (migrated?.version !== previousVersion + 1) {
      throw new Error(`Project migration from version ${previousVersion} must advance exactly one version`);
    }
    project = { ...project, ...migrated };
  }
  const { format, version, metadata, scene: encodedScene, ...fields } = project;
  if (!encodedScene || typeof encodedScene !== 'object' || Array.isArray(encodedScene)) {
    throw new TypeError('Project scene is missing');
  }
  const scene = decode(encodedScene);
  if (fields.modifiers !== undefined && scene.modifiers === undefined) scene.modifiers = decode(fields.modifiers);
  return { version, metadata: decode(metadata ?? {}), scene, fields };
}
