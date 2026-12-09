import { FormaEngine } from '../../learn/src/forma/engine.js';
import { fromEdit, toEdit } from '../../learn/src/mesh.js';
import { cube } from '../../learn/src/primitives.js';
import * as shapeKeyApi from '../../learn/src/shape-keys.js';
import { FormaView, gestureView } from '../../learn/src/forma/index.js';

export function commandEngine(command) {
  const base = cube();
  base.selection = { verts: base.verts.map((_, i) => i),
    edges: base.edges.map((_, i) => i), faces: base.faces.map((_, i) => i) };
  base.uvSelection = base.faces.map(face => face.map(() => true));
  base.uvEdgeSelection = base.faces.map(face => face.map(() => true));
  const primitive = command.id.startsWith('mesh.primitive_');
  const mode = !primitive && (command.id.startsWith('mesh.') || command.id.startsWith('uv.') ||
    command.mode === 'EDIT' || command.id.startsWith('transform.')) ? 'EDIT'
    : command.mode === 'SCULPT' ? 'SCULPT' : 'OBJECT';
  const engine = new FormaEngine({ objects: [{ name: 'Cube', collection: 'Collection', mesh: base,
    modifiers: [{ type: 'BEVEL', name: 'Bevel', amount: .1, segments: 1, angle: 30,
      clamp_overlap: true, show_viewport: true }] }], collections: [{ name: 'Collection' }],
    active: 'Cube', selected: ['Cube'], mode, cursor: [0, 0, 0] });
  const params = structuredClone(command.defaults);
  if (command.id === 'forma.mesh_from_data') {
    Object.assign(params, { vertices: base.verts, faces: base.faces });
  }
  if (command.id.startsWith('object.shape_key_') || command.id.startsWith('mesh.shape_') ||
      command.id === 'mesh.blend_from_shape' || command.id === 'object.shape_key_set_property') {
    let mesh = fromEdit(engine.state.objects[0].mesh);
    mesh = shapeKeyApi.shapeKeyAdd(mesh);
    mesh = shapeKeyApi.shapeKeyAdd(mesh);
    mesh.activeShapeKeyIndex = 1;
    engine.state.objects[0].mesh = toEdit(mesh);
    if (command.id === 'mesh.blend_from_shape') params.shape = 'Key 1';
  }
  if (command.id === 'object.modifier_apply_as_shapekey') {
    engine.state.objects[0].modifiers = [{ type: 'SIMPLE_DEFORM', name: 'TwistKey', mode: 'TWIST',
      angle: 45, axis: 'X', show_viewport: true }];
    params.modifier = 'TwistKey';
  }
  if (command.params.some(parameter => parameter.id === 'view') && command.mode === 'SCULPT') {
    // A gesture over the middle of a front view of the cube, as the viewport would send it.
    const view = new FormaView({ width: 400, height: 300, projection: 'ORTHO', orthoScale: 6 });
    view.setView('FRONT');
    params.view = gestureView(view.projectView);
    const gesture = { xmin: 150, xmax: 250, ymin: 100, ymax: 200, xstart: 100, ystart: 150, xend: 300, yend: 150,
      path: [[150, 100], [250, 100], [250, 200], [150, 200]] };
    for (const key of Object.keys(gesture)) if (Object.hasOwn(params, key)) params[key] = gesture[key];
  }
  if (command.id === 'object.select_set') params.name = 'Cube';
  if (command.id === 'object.rename') params.object = 'Cube';
  if (command.id === 'object.hide_collection') params.name = 'Collection';
  if (command.id === 'object.modifier_set_property') Object.assign(params,
    { modifier: 'Bevel', property: 'amount', value: .2 });
  if (command.params.some(parameter => parameter.id === 'modifier') &&
      command.id.startsWith('object.modifier_') && command.id !== 'object.modifier_apply_as_shapekey') params.modifier = 'Bevel';
  if (command.id === 'object.meshdeform_bind' || command.id === 'object.meshdeform_unbind') {
    const object = engine.state.objects[0];
    object.modifiers = [{ type: 'MESH_DEFORM', name: 'Deform', object: 'Cage', precision: 3,
      use_dynamic_bind: false, vertex_group: '', invert_vertex_group: false,
      is_bound: false, bind_data: null }];
    engine.state.objects.push({ name: 'Cage', mesh: structuredClone(object.mesh),
      location: [0, 0, 0], rotation: [0, 0, 0], scale: [1.5, 1.5, 1.5] });
    params.modifier = 'Deform';
  }
  if (command.id === 'mesh.bridge_edge_loops') {
    base.selection.faces = [0, 2];
    engine.state.objects[0].mesh.selection.faces = [0, 2];
  }
  if (command.id === 'mesh.edge_rotate' || command.id === 'mesh.edge_split') {
    engine.state.objects[0].mesh.selection.edges = [];
    engine.state.objects[0].mesh.selection.verts = [];
  }
  if (command.id === 'mesh.select_similar') {
    engine.state.selectMode = String(params.type).startsWith('FACE_') ? 'FACE' : 'EDGE';
    engine.state.objects[0].mesh.selection.faces = engine.state.selectMode === 'FACE' ? [0] : [];
    engine.state.objects[0].mesh.selection.edges = engine.state.selectMode === 'EDGE' ? [0] : [];
  }
  if (command.id === 'uv.unwrap') {
    engine.state.objects[0].mesh.seams = engine.state.objects[0].mesh.edges.map(edge => edge.slice());
  }
  if (command.id === 'mesh.shortest_path_select' || command.id === 'mesh.shortest_path_pick') {
    Object.assign(params, { vert_start: 0, vert_end: 6, edge_start: 0, edge_end: 6, face_start: 0, face_end: 5 });
  }
  if (command.id.startsWith('object.material_slot_') || command.id === 'material.new') {
    const object = engine.state.objects[0];
    object.materialSlots = ['Material', 'Material.001'];
    object.mesh.materialSlots = [...object.materialSlots];
    object.activeMaterialIndex = 1;
  }
  if (command.id === 'forma.material_slot_set') {
    params.material = engine.execute('material.new', { name: 'Steel' }).value;
    engine.execute('object.material_slot_add');
  }
  return { engine, params };
}
