import { evaluateSelector, modes } from './evaluate.js';
import { FormaSelectError, parseSelector, tagNamePattern } from './parse.js';

export { evaluateSelector, FormaSelectError, parseSelector };

/** Enter Edit Mode for the named mesh and apply the selector through Forma commands. */
export function select(engine, objectName, domain, text, { operation = 'SET', unitScale = 1 } = {}) {
  const tree = parseSelector(text);
  if (!Object.hasOwn(modes, domain)) throw new FormaSelectError(`Unknown selection domain: ${domain}`);

  const snapshot = engine.snapshot();
  const object = snapshot.objects.find(item => item.name === objectName);
  if (!object || object.type !== 'MESH' || !object.visible) {
    throw new FormaSelectError(`select: expected a visible mesh named '${objectName}'`);
  }
  const { location, rotation, scale } = engine.meshes().find(mesh => mesh.name === objectName);
  const transform = { location, rotation: rotation.map(degrees => degrees * Math.PI / 180), scale };

  if (snapshot.active !== objectName) {
    if (snapshot.mode === 'EDIT') engine.execute('object.mode_set', { mode: 'OBJECT' });
    engine.execute('forma.select', { domain: 'OBJECT', ids: [objectName], operation: 'SET' });
  }
  if (snapshot.mode !== 'EDIT' || snapshot.active !== objectName) {
    engine.execute('object.mode_set', { mode: 'EDIT' });
  }

  const ids = evaluateSelector(selectorCage(engine, objectName), domain, tree, { transform, unitScale });
  const mode = modes[domain];
  engine.execute('mesh.select_mode', { type: mode });
  engine.execute('forma.select', { domain: mode, ids, operation });
  return ids;
}

/**
 * The Edit Mode cage of the named object, with its face attributes read lazily
 * for tag selectors. The saved base mesh shares the overlay's face indices.
 */
export function selectorCage(engine, objectName) {
  let attributes;
  return {
    ...engine.editOverlay(),
    get attributes() {
      if (!attributes) {
        const { scene } = JSON.parse(engine.saveDesign());
        attributes = scene.objects.find(item => item.name === objectName)?.mesh.attributes ?? {};
      }
      return attributes;
    },
  };
}

/** Save the current face selection as a boolean attribute on the active edit mesh. */
export function tag(engine, objectName, name) {
  if (typeof name !== 'string' || !tagNamePattern.test(name)) {
    throw new FormaSelectError('tag: expected a name matching [A-Za-z_][A-Za-z0-9_]*');
  }
  const cage = engine.editOverlay();
  if (!cage || cage.object !== objectName || !cage.faces.length) {
    throw new FormaSelectError(`tag: expected selected faces on '${objectName}' in Edit Mode`);
  }

  const { faces, faceOffsets, activeElement } = cage;
  const selected = new Set(faces);
  const remaining = [];
  for (let id = 0; id + 1 < faceOffsets.length; id++) {
    if (!selected.has(id)) remaining.push(id);
  }
  const attribute = { attribute_name: `tag_${name}`, domain: 'FACE', data_type: 'BOOLEAN' };
  if (remaining.length) {
    engine.execute('forma.select', { domain: 'FACE', ids: remaining, operation: 'SET' });
    engine.execute('mesh.attribute_set', { ...attribute, value_bool: false });
    const active = activeElement?.domain === 'faces' ? activeElement.index : null;
    engine.execute('forma.select', { domain: 'FACE', ids: faces, operation: 'SET', active });
  }
  engine.execute('mesh.attribute_set', { ...attribute, value_bool: true });
}
