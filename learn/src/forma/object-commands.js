import { rnaProperties } from './command-descriptors.js';
import { runScene } from './object-scene.js';
import { selectObjects } from './object-selection.js';
import { modifierCommand, materialCommand } from './object-modifiers.js';
import { groupCommand } from './object-weights.js';
import { shapeCommand, transferCommand, skinCommand, uvCommand } from './object-data.js';

const operatorModes = {
  OBJECT: `add align collection_instance_add collection_objects_select convert delete duplicate
    duplicate_move_linked duplicates_make_real empty_add join_shapes laplaciandeform_bind
    make_links_data make_single_user material_slot_remove_all material_slot_remove_unused
    parent_inverse_apply randomize_transform select_by_type select_grouped select_less select_linked
    select_mirror select_more select_pattern select_random select_same_collection shape_key_copy
    shape_key_transfer`,
  EDIT: `skin_loose_mark_clear skin_radii_equalize skin_root_mark vertex_group_assign_new
    vertex_group_smooth vertex_parent_set`,
  ANY: `correctivesmooth_bind data_transfer datalayout_transfer editmode_toggle join_uvs location_clear
    material_slot_copy mode_set_with_submode modifier_convert modifier_copy modifier_copy_to_selected
    modifier_move_to_index modifier_set_active modifiers_clear modifiers_copy_to_selected origin_clear
    parent_clear parent_no_inverse_set parent_set rotation_clear scale_clear select_hierarchy
    shape_key_apply_to_basis shape_key_lock shape_key_make_basis subdivision_set surfacedeform_bind
    vertex_group_copy vertex_group_copy_to_selected vertex_group_levels vertex_group_limit_total
    vertex_group_lock vertex_group_mirror vertex_group_move vertex_group_normalize_all
    vertex_group_quantize vertex_group_set_active vertex_group_sort visual_geometry_to_objects
    visual_transform_apply`,
};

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
  for (const [mode, operators] of Object.entries(operatorModes)) {
    for (const op of operators.split(/\s+/)) {
      const id = 'object.' + op;
      const run = handler(op);
      const defaults = Object.fromEntries([...rnaProperties(id)].map(([key, property]) => [key, property.default]));
      register(id, op, mode, (engine, p, context) => run(engine, op, p, context, find),
        { ...defaults, ...({ collection_objects_select: { collection: '' }, modifier_convert: { particle_paths: [] },
          visual_transform_apply: { world_matrices: {} } }[op] ?? {}) }, supported[op]);
      if (['add', 'empty_add', 'collection_instance_add'].includes(op)) {
        find(id).resolveDefaults = (engine, values, supplied) => {
          if (!Object.hasOwn(supplied, 'location')) values.location = [...engine.state.cursor];
        };
      }
    }
  }
}
