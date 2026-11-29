// Blender 5.3 Adjust Last Operation fields, in panel units (including degrees).
const origin = [0, 0, 0];
const axes = ['x', 'y', 'z'];
const components = (name, vector) => Object.fromEntries(axes.map((axis, i) => [name + '.' + axis, vector[i]]));
const nested = (name, fields) => Object.fromEntries(Object.entries(fields).map(([key, v]) => [name + '.' + key, v]));

const primitive = { calc_uvs: true, align: 'WORLD', ...components('location', origin), ...components('rotation', origin) };
const transform = {
  orient_type: 'GLOBAL', mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH',
  proportional_size: 1, use_proportional_connected: false, use_proportional_projected: false,
};
const translate = { ...transform, ...components('value', origin) };
const shrinkFatten = { ...transform, value: 0, use_even_offset: false };
const defaults = {
  'mesh.primitive_cube_add': { ...primitive, size: 2 },
  'mesh.primitive_plane_add': { ...primitive, size: 2 },
  'mesh.primitive_grid_add': { ...primitive, size: 2, x_subdivisions: 10, y_subdivisions: 10 },
  'mesh.primitive_cylinder_add': { ...primitive, vertices: 32, radius: 1, depth: 2, end_fill_type: 'NGON' },
  'mesh.primitive_circle_add': { ...primitive, vertices: 32, radius: 1, fill_type: 'NOTHING' },
  'mesh.primitive_cone_add': { ...primitive, vertices: 32, radius1: 1, radius2: 0, depth: 2, end_fill_type: 'NGON' },
  'mesh.primitive_torus_add': { ...primitive, major_segments: 48, minor_segments: 12, major_radius: 1, minor_radius: 0.25 },
  'mesh.primitive_ico_sphere_add': { ...primitive, subdivisions: 2, radius: 1 },
  'mesh.primitive_uv_sphere_add': { ...primitive, segments: 32, ring_count: 16, radius: 1 },
  'transform.translate': translate,
  'transform.rotate': { ...transform, value: 0, orient_axis: 'Z' },
  'transform.resize': { ...transform, ...components('value', [1, 1, 1]) },
  'object.duplicate_move': { 'OBJECT_OT_duplicate.linked': false, ...nested('TRANSFORM_OT_translate', translate) },
  'object.vertex_group_add': {},
  'object.vertex_group_remove': { all: false, all_unlocked: false },
  'object.vertex_group_assign': { weight: 1 },
  'object.vertex_group_remove_from': { use_all_groups: false, use_all_verts: false },
  'object.vertex_group_select': {},
  'object.vertex_group_deselect': {},
  'object.vertex_group_normalize': {},
  'object.vertex_group_clean': { group_select_mode: 'ACTIVE', limit: 0.01, keep_single: false },
  'object.vertex_group_invert': { group_select_mode: 'ACTIVE', auto_assign: true, auto_remove: true },
  'object.shape_key_add': { from_mix: false },
  'object.shape_key_remove': { all: false, apply_mix: false },
  'object.shape_key_move': { type: 'UP' },
  'object.shape_key_clear': {},
  'object.shape_key_retime': {},
  'object.shape_key_mirror': { use_topology: false },
  'mesh.extrude_region_move': {
    'MESH_OT_extrude_region.use_normal_flip': false, 'MESH_OT_extrude_region.use_dissolve_ortho_edges': false,
    ...nested('TRANSFORM_OT_translate', { ...translate, orient_type: 'NORMAL' }),
  },
  'mesh.extrude_edges_move': {
    'MESH_OT_extrude_edges_indiv.use_normal_flip': false,
    'MESH_OT_extrude_edges_indiv.mirror': false,
    ...nested('TRANSFORM_OT_translate', translate),
  },
  'mesh.extrude_vertices_move': {
    'MESH_OT_extrude_verts_indiv.mirror': false,
    ...nested('TRANSFORM_OT_translate', translate),
  },
  'mesh.extrude_faces_move': {
    'MESH_OT_extrude_faces_indiv.mirror': false,
    ...nested('TRANSFORM_OT_shrink_fatten', shrinkFatten),
  },
  'mesh.extrude_region_shrink_fatten': {
    'MESH_OT_extrude_region.use_normal_flip': false,
    'MESH_OT_extrude_region.use_dissolve_ortho_edges': false,
    'MESH_OT_extrude_region.mirror': false,
    ...nested('TRANSFORM_OT_shrink_fatten', shrinkFatten),
  },
  'transform.shrink_fatten': shrinkFatten,
  'transform.tosphere': { ...transform, value: 0 },
  'mesh.inset': {
    use_boundary: true, use_even_offset: true, use_relative_offset: false, use_edge_rail: false,
    thickness: 0, depth: 0, use_outset: false, use_select_inset: false, use_individual: false, use_interpolate: true,
  },
  'mesh.rip': {
    mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH', proportional_size: 1,
    use_proportional_connected: false, use_proportional_projected: false, release_confirm: false,
    use_accurate: false, use_fill: false,
  },
  'mesh.split': null,
  'mesh.edge_split': { type: 'EDGE' },
  'mesh.bisect': {
    ...components('plane_co', origin), ...components('plane_no', [0, 0, 1]),
    use_fill: false, clear_inner: false, clear_outer: false, threshold: 0.0001,
  },
  'mesh.poke': { offset: 0, use_relative_offset: false, center_mode: 'MEDIAN_WEIGHTED' },
  'mesh.subdivide': { number_cuts: 1, smoothness: 0, ngon: true, quadcorner: 'STRAIGHT_CUT' },
  'mesh.vert_connect_path': null,
  'mesh.vert_connect': null,
  'mesh.edge_collapse': null,
  'mesh.fill_holes': { sides: 4 },
  'mesh.beautify_fill': { angle_limit: 3.1415927410125732 },
  'mesh.dissolve_degenerate': { threshold: 9.999999747378752e-5 },
  'mesh.face_make_planar': { factor: 1, repeat: 1 },
  'mesh.offset_edge_loops_slide': {
    'MESH_OT_offset_edge_loops.use_cap_endpoint': false,
    ...nested('TRANSFORM_OT_edge_slide', { value: 0, single_side: false, use_even: false,
      flipped: false, use_clamp: true, mirror: false, snap: false, snap_elements: '', use_snap_project: false,
      snap_target: 'CLOSEST', use_snap_self: true, use_snap_edit: true, use_snap_nonedit: true,
      use_snap_selectable: false, snap_point: 0, correct_uv: true, release_confirm: false,
      use_accurate: false }),
  },
  'mesh.symmetrize': { direction: 'NEGATIVE_X', threshold: 0.0001 },
  'mesh.vertices_smooth': { factor: 0, repeat: 1, xaxis: true, yaxis: true, zaxis: true },
  'mesh.duplicate': { mode: 1 },
  'mesh.bevel': {
    affect: 'EDGES', offset_type: 'OFFSET', offset_pct: 0, offset: 0, segments: 1, profile: 0.5,
    'profile.miter_profile_shape': 0.5, material: -1, harden_normals: false, clamp_overlap: false,
    loop_slide: true, mark_seam: false, mark_sharp: false, miter_outer: 'SHARP', miter_inner: 'SHARP',
    spread: 0.1, vmesh_method: 'ADJ', face_strength_mode: 'NONE', profile_type: 'SUPERELLIPSE',
  },
  'mesh.loopcut_slide': {
    ...nested('MESH_OT_loopcut', { number_cuts: 1, smoothness: 0, falloff: 'INVERSE_SQUARE' }),
    ...nested('TRANSFORM_OT_edge_slide', { value: 0, use_even: false, flipped: false,
      use_clamp: true, mirror: false, correct_uv: true }),
  },
  'mesh.bridge_edge_loops': {
    type: 'SINGLE', use_merge: false, merge_factor: 0.5, twist_offset: 0, number_cuts: 0,
    interpolation: 'PATH', smoothness: 1, profile_shape_factor: 0, profile_shape: 'SMOOTH',
  },
  'mesh.merge': { type: 'CENTER', uvs: false },
  'mesh.normals_make_consistent': { inside: false },
  'mesh.flip_normals': { only_clnors: false },
  'mesh.remove_doubles': { threshold: 9.999999747378752e-5, use_centroid: true, use_unselected: false,
    use_sharp_edge_from_normals: false },
  'mesh.convex_hull': { delete_unused: true, use_existing_faces: true, make_holes: false,
    join_triangles: true, face_threshold: 0.6981316804885864, shape_threshold: 0.6981316804885864,
    topology_influence: 0, uvs: false, vcols: false, seam: false, sharp: false,
    materials: false, deselect_joined: false },
  'mesh.fill_grid': { span: 1, offset: 0, use_interp_simple: false },
  'mesh.vertices_smooth_laplacian': { repeat: 1, lambda_factor: 1,
    lambda_border: 4.999999873689376e-5, use_x: true, use_y: true, use_z: true, preserve_volume: true },
  'mesh.sort_elements': { type: 'VIEW_ZAXIS', elements: '', reverse: false, seed: 0 },
  'mesh.tris_convert_to_quads': {
    face_threshold: 0.6981316804885864, shape_threshold: 0.6981316804885864,
    topology_influence: 0, uvs: false, vcols: false, seam: false, sharp: false,
    materials: false, deselect_joined: false,
  },
  'mesh.dissolve_limited': { angle_limit: 0.0872664600610733, use_dissolve_boundaries: false, delimit: [] },
  'mesh.quads_convert_to_tris': { quad_method: 'BEAUTY', ngon_method: 'BEAUTY' },
  'mesh.unsubdivide': { iterations: 2 },
  'mesh.edge_rotate': { use_ccw: false },
  'mesh.blend_from_shape': { shape: '', blend: 1, add: true },
  'mesh.shape_propagate_to_all': {},
  'mesh.delete_loose': { use_verts: true, use_edges: true, use_faces: false },
  'mesh.select_boundary_loop_multi': { extend: true },
  'mesh.region_to_loop': null,
  'mesh.loop_to_region': { select_bigger: false },
  'mesh.shortest_path_pick': { use_face_step: false, use_topology_distance: false },
  'mesh.shortest_path_select': { use_face_step: false, use_topology_distance: false },
  'mesh.select_nth': { skip: 1, nth: 1, offset: 0 },
  'mesh.select_similar': { type: 'FACE_AREA', compare: 'EQUAL', threshold: 0.01 },
  'mesh.select_face_by_sides': { number: 4, type: 'EQUAL', extend: true },
  'mesh.select_non_manifold': { extend: false, use_wire: true, use_boundary: true, use_multi_face: true, use_non_contiguous: true, use_verts: false },
  'mesh.select_loose': { extend: false },
  'mesh.select_interior_faces': null,
  'mesh.mark_seam': { clear: false },
  'mesh.mark_sharp': { clear: false, use_verts: false },
  'object.shade_smooth': null,
  'object.transform_apply': { location: true, rotation: true, scale: true, properties: true,
    corrective_flip_normals: true, isolate_users: false },
  'object.origin_set': { type: 'GEOMETRY_ORIGIN', center: 'MEDIAN' },
  'object.join': null,
  'object.modifier_apply': { modifier: '', report: false, merge_customdata: true,
    single_user: false, all_keyframes: false, use_selected_objects: false },
  'object.modifier_apply_as_shapekey': { modifier: '', keep_modifier: false, report: false,
    use_selected_objects: false },
  'object.shade_flat': null,
  'object.shade_smooth_by_angle': { angle: Math.PI / 6, keep_sharp_edges: true },
  'object.shade_auto_smooth': { use_auto_smooth: true, angle: Math.PI / 6 },
  'mesh.faces_shade_smooth': null,
  'mesh.faces_shade_flat': null,
  'mesh.set_normals_from_faces': null,
  'mesh.average_normals': { average_type: 'CUSTOM_NORMAL', weight: 50, threshold: 0.01 },
  'mesh.customdata_custom_splitnormals_clear': null,
  'object.select_all': null,
  'mesh.delete': null,
  'mesh.select_all': null,
  'mesh.edge_face_add': null,
  'mesh.select_edge_loop_multi': null,
  'mesh.knife_tool': null,
  'view3d.view_all': null,
  'view3d.view_axis': null,
};

// Return the visible panel. Starting an interactive tool keeps the previous
// panel until the viewport click. A confirmed drag supplies value in operator
// coordinates (a vector for translation/scale, degrees for rotation).
export function invoke(operator, { cursor = origin, proportional = false, previous = null,
  confirmed = false, value, thickness, offset } = {}) {
  if (!Object.hasOwn(defaults, operator)) throw new Error('Unknown operator ' + operator);
  if (operator === 'mesh.knife_tool' || (operator === 'mesh.loopcut_slide' && !confirmed)
      || operator.startsWith('view3d.')) return previous;
  if (!defaults[operator]) return null;

  const fields = { ...defaults[operator] };
  if (operator.startsWith('mesh.primitive_')) Object.assign(fields, components('location', cursor));
  const translatePrefix = Object.hasOwn(fields, 'TRANSFORM_OT_translate.value.z') ? 'TRANSFORM_OT_translate.' : '';
  const shrinkPrefix = Object.hasOwn(fields, 'TRANSFORM_OT_shrink_fatten.value') ? 'TRANSFORM_OT_shrink_fatten.' : '';
  const proportionalPrefix = shrinkPrefix || translatePrefix;
  if (Object.hasOwn(fields, proportionalPrefix + 'use_proportional_edit')) {
    fields[proportionalPrefix + 'use_proportional_edit'] = proportional;
  }
  if (value !== undefined) {
    if (operator === 'transform.rotate' || operator === 'transform.shrink_fatten' || operator === 'transform.tosphere') {
      fields.value = value;
    } else if (shrinkPrefix) {
      fields[shrinkPrefix + 'value'] = value;
    } else if (translatePrefix) {
      Object.assign(fields, components(translatePrefix + 'value', value));
    } else if (Object.hasOwn(fields, 'value.x')) {
      Object.assign(fields, components('value', value));
    }
  }
  if (operator === 'mesh.inset' && thickness !== undefined) fields.thickness = thickness;
  if (operator === 'mesh.bevel' && offset !== undefined) fields.offset = offset;
  return nested('redo.' + operator, fields);
}

export function adjust(params, stepId, value) {
  if (!params || !Object.hasOwn(params, stepId)) throw new Error('Unknown redo field ' + stepId);
  return { ...params, [stepId]: value };
}
