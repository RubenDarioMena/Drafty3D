// Feedback that explains. A wrong pick still counts no error, but instead of "Not this one yet"
// the learner hears what the thing they picked does, and a nudge toward the right place
// (same submenu, same header menu, or another menu) without giving the answer away.
// Pure functions: everything comes from blender-ui.json and the step.

const MEANINGS = {
  'menu.transform_object.move': 'Move slides the selection without turning it.',
  'menu.transform.move': 'Move slides the selection without turning it.',
  'menu.transform_object.rotate': 'Rotate turns the selection around an axis.',
  'menu.transform_object.scale': 'Scale makes the selection bigger or smaller.',
  'menu.transform.scale': 'Scale makes the selection bigger or smaller.',
  'menu.object.duplicate_objects': 'Duplicate Objects makes a copy and starts moving it.',
  'menu.mesh_add.cube': 'Cube adds a new box at the 3D cursor.',
  'menu.mesh_add.cylinder': 'Cylinder adds a new round column at the 3D cursor.',
  'menu.mesh_add.uv_sphere': 'UV Sphere adds a new ball at the 3D cursor.',
  'menu.mesh_add.grid': 'Grid adds a flat, divided sheet.',
  'menu.select_object.all': 'Select ▸ All selects every object in the scene.',
  'menu.select_edit_mesh.all': 'Select ▸ All selects every part of the mesh.',
  'menu.select_edit_mesh.none': 'Select ▸ None clears the selection.',
  'menu.view.frame_all': 'Frame All fits everything in the view.',
  'menu.view_viewpoint.front': 'Front looks straight at the front of the scene.',
  'menu.view_viewpoint.right': 'Right looks at the right side.',
  'menu.view_viewpoint.top': 'Top looks down from above.',
  'menu.edit_mesh.knife_topology_tool': 'Knife cuts new edges across faces.',
  'menu.edit_mesh_delete.faces': 'Delete ▸ Faces removes the selected faces.',
  'menu.edit_mesh_edges.bevel_edges': 'Bevel Edges rounds or chamfers the selected edges.',
  'menu.edit_mesh_edges.bridge_edge_loops': 'Bridge Edge Loops joins two open loops with faces.',
  'menu.edit_mesh_edges.loop_cut_and_slide': 'Loop Cut and Slide adds a ring of edges around the mesh.',
  'menu.edit_mesh_faces.extrude_faces': 'Extrude Faces pulls new faces out of the selected ones.',
  'menu.edit_mesh_faces.inset_faces': 'Inset Faces makes a smaller face inside each selected one.',
  'menu.edit_mesh_merge.at_center': 'Merge ▸ At Center welds the selected points into one.',
  'menu.edit_mesh_select_loops.boundary_loops': 'Boundary Loop selects the edge around the selection.',
  'menu.edit_mesh_select_loops.edge_loops': 'Edge Loops selects a whole ring of edges.',
  'menu.edit_mesh_vertices.new_edge_face_from_vertices': 'New Edge/Face from Vertices fills between the selected points.',
};

const MODE_MEANINGS = {
  OBJECT: 'Object Mode moves, turns and sizes whole objects.',
  EDIT: 'Edit Mode changes the shape, point by point.',
  SCULPT: 'Sculpt Mode shapes the surface like clay.',
};

/** Where an item lives: its label, shortcut and the chain of menus above it (header menu first). */
export function locate(ui, itemId) {
  const view3d = ui.view3d;
  const headers = Object.values(view3d.header).flat();
  const parentOf = key => {
    for (const [menuKey, menu] of Object.entries(view3d.menus)) {
      const item = menu.items.find(candidate => candidate.kind === 'menu' && candidate.menu === key);
      if (item) return { menuKey, item };
    }
    return null;
  };
  for (const [menuKey, menu] of Object.entries(view3d.menus)) {
    const item = menu.items.find(candidate => candidate.id === itemId);
    if (!item) continue;
    const chain = [menuKey];
    for (let parent = parentOf(menuKey); parent; parent = parentOf(parent.menuKey)) chain.unshift(parent.menuKey);
    const header = headers.find(entry => entry.menu === chain[0]);
    return { item, label: item.label, shortcut: item.shortcut?.keys ?? null, menu: menuKey, chain, header: header?.label ?? null };
  }
  return null;
}

export function meaningOf(ui, itemId) {
  if (MEANINGS[itemId]) return MEANINGS[itemId];
  const place = locate(ui, itemId);
  return place ? `${place.label}${place.shortcut ? ` (${place.shortcut.join(' ')})` : ''} is not this step.` : 'Not this one yet.';
}

/** A menu item the step does not want: what it does, then how close the learner was. */
export function wrongMenuItem(ui, pickedId, step) {
  const meaning = meaningOf(ui, pickedId);
  const picked = locate(ui, pickedId);
  const wanted = step?.action === 'menu' ? locate(ui, step.id) : null;
  if (!picked || !wanted) return `${meaning} Not this one yet.`;
  if (picked.menu === wanted.menu) return `${meaning} Right menu: this step needs another item in it.`;
  if (picked.chain[0] === wanted.chain[0]) return `${meaning} Right menu (${wanted.header}), another part of it.`;
  return `${meaning} This step is in another header menu.`;
}

/** The mode menu: what the picked mode is for. */
export function wrongMode(pickedMode) {
  return `${MODE_MEANINGS[pickedMode] ?? 'That mode is for later.'} Not this one yet.`;
}

/** A click in the 3D Viewport that missed: the object it hit (if any), then the step again. */
export function wrongObject(hitName, step, desktop) {
  const verb = desktop ? 'Click' : 'Tap';
  if (!hitName) return `${verb} right on the object. ${step.text}`;
  return `That's ${hitName}. ${step.text}`;
}

/** An Outliner row that is not this step's. */
export function wrongRow(name, step) {
  return `That's ${name}. ${step.text}`;
}

/**
 * A number committed in Adjust Last Operation that does not match yet: says where it stands and
 * what the step asks for. A different field of the same panel gets a pointer to the right one.
 */
export function wrongValue({ field, value, wanted, wantedField, formatted, wantedText }) {
  if (field.id !== wantedField.id) {
    return `${field.title ?? field.label} changed. This step is about ${wantedField.title ?? wantedField.label}.`;
  }
  if (value === wanted) return null;
  return `${field.title ?? field.label} is ${formatted} now. The step asks for ${wantedText}.`;
}
