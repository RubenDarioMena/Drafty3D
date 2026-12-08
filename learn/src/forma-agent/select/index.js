import { evaluateSelector, modes } from './evaluate.js';
import { FormaSelectError, parseSelector } from './parse.js';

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

  const ids = evaluateSelector(engine.editOverlay(), domain, tree, { transform, unitScale });
  const mode = modes[domain];
  engine.execute('mesh.select_mode', { type: mode });
  engine.execute('forma.select', { domain: mode, ids, operation });
  return ids;
}
