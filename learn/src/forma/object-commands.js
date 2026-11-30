import catalog from './object-rna.js';
import { runScene } from './object-scene.js';
import { selectObjects } from './object-selection.js';
import { modifierCommand, materialCommand } from './object-modifiers.js';
import { groupCommand } from './object-weights.js';
import { shapeCommand, transferCommand, skinCommand, uvCommand } from './object-data.js';

// Only offer enum variants with a corresponding Forma data model and execution path.
const supported = {
  add: { type: ['EMPTY', 'MESH'], align: ['WORLD'] }, empty_add: { align: ['WORLD'] },
  collection_instance_add: { align: ['WORLD'] }, convert: { target: ['MESH'] },
  mode_set_with_submode: { mode: ['OBJECT', 'EDIT'] }, parent_set: { type: ['OBJECT'] },
  select_grouped: { type: ['CHILDREN_RECURSIVE', 'CHILDREN', 'PARENT', 'SIBLINGS', 'TYPE', 'COLLECTION', 'PASS'] },
  select_linked: { type: ['OBDATA', 'MATERIAL', 'DUPGROUP'] },
  make_links_data: { type: ['OBDATA', 'MATERIAL', 'MODIFIERS'] },
  shape_key_transfer: { mode: ['OFFSET'] }, vertex_group_sort: { sort_type: ['NAME'] },
  datalayout_transfer: { data_type: ['', 'VGROUP_WEIGHTS'] },
  data_transfer: { data_type: ['VGROUP_WEIGHTS'] },
};

function handler(op) {
  if (op.startsWith('select_') || op === 'collection_objects_select') return selectObjects;
  if (op.startsWith('modifier') || op.endsWith('_bind') || op === 'subdivision_set') return modifierCommand;
  if (op.startsWith('material_slot')) return materialCommand;
  if (op.startsWith('vertex_group')) return groupCommand;
  if (op.startsWith('shape_key') || op === 'join_shapes') return shapeCommand;
  if (op.startsWith('skin_')) return skinCommand;
  if (op === 'data_transfer' || op === 'datalayout_transfer') return transferCommand;
  if (op === 'join_uvs') return uvCommand;
  return runScene;
}

export function registerObjectCommands(register, find) {
  for (const [op, [label, mode, defaults, enums, numeric]] of Object.entries(catalog)) {
    const run = handler(op);
    const choices = { ...enums, ...supported[op] };
    if ('group_select_mode' in defaults) choices.group_select_mode = ['', 'ACTIVE', 'ALL'];
    register('object.' + op, label, mode, (engine, p, context) => run(engine, op, p, context, find),
      { ...defaults, ...({ collection_objects_select: { collection: '' }, modifier_convert: { particle_paths: [] },
        visual_transform_apply: { world_matrices: {} } }[op] ?? {}) }, choices);
    const command = find('object.' + op);
    for (const param of command.params) if (numeric[param.id]) {
      const [type, min, max] = numeric[param.id];
      param.type = type === 'INT' ? 'integer' : 'number';
      param.range = { min, max };
    }
    if (['add', 'empty_add', 'collection_instance_add'].includes(op)) {
      command.resolveDefaults = (engine, values, supplied) => {
        if (!Object.hasOwn(supplied, 'location')) values.location = [...engine.state.cursor];
      };
    }
  }
}
