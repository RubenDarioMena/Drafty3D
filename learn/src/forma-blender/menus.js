// Menu definitions that mirror Blender 5.3's 3D Viewport and top bar menus. Every entry runs a
// real engine command; entries Forma does not implement are shown greyed out with a tooltip,
// so the menu reads like Blender's while staying honest about what works.

const NOT_IN_FORMA = { title: 'Not available in Forma', description: 'Shown to match Blender’s layout. Forma does not implement this yet.' };

export function createMenus(ctx) {
  const { has, run, snap } = ctx;
  const editMode = () => snap().mode === 'EDIT';

  /** Menu entry for an engine command. */
  const op = (id, label, { params = {}, shortcut, icon, open = true, then } = {}) => {
    const available = has(id);
    return {
      label: label ?? ctx.label(id), shortcut, icon, disabled: !available,
      tip: available ? { title: label ?? ctx.label(id), description: ctx.description(id), python: `bpy.ops.${id}()`, shortcut } : NOT_IN_FORMA,
      action: () => { if (run(id, params, { open })) then?.(); },
    };
  };
  const off = (label, shortcut) => ({ label, shortcut, disabled: true, tip: NOT_IN_FORMA });
  const sep = { separator: true };
  const sub = (label, items, icon) => ({ label, icon, submenu: typeof items === 'function' ? items : () => items });

  const primitives = [
    ['plane', 'Plane'], ['cube', 'Cube'], ['circle', 'Circle'], ['uv_sphere', 'UV Sphere'], ['ico_sphere', 'Ico Sphere'],
    ['cylinder', 'Cylinder'], ['cone', 'Cone'], ['torus', 'Torus'], null, ['grid', 'Grid'], ['monkey', 'Monkey'], ['quad_sphere', 'Quad Sphere'],
  ];
  const meshItems = () => primitives.map(entry => entry ? op(`mesh.primitive_${entry[0]}_add`, entry[1], { icon: 'meshData', open: true }) : sep);

  // ── 3D Viewport header ─────────────────────────────────────────────────
  const view = () => [
    { label: 'Toolbar', shortcut: 'T', checked: ctx.ui.toolbar, action: ctx.toggleToolbar },
    { label: 'Sidebar', shortcut: 'N', checked: ctx.ui.sidebar, action: ctx.toggleSidebar },
    { label: 'Tool Settings', checked: ctx.ui.toolSettings, action: ctx.toggleToolSettings },
    { label: 'Adjust Last Operation', shortcut: 'F9', checked: ctx.ui.adjustPanel, action: ctx.toggleAdjust },
    sep,
    { label: 'Frame Selected', shortcut: 'Numpad .', action: ctx.frameSelected },
    { label: 'Frame All', shortcut: 'Home', action: ctx.frameAll },
    sep,
    { label: 'Perspective/Orthographic', shortcut: 'Numpad 5', action: ctx.toggleOrtho },
    off('Local View', 'Numpad /'),
    sep,
    off('Cameras'),
    sub('Viewpoint', [
      { label: 'Top', shortcut: 'Numpad 7', action: () => ctx.setView('TOP') },
      { label: 'Bottom', shortcut: 'Ctrl Numpad 7', action: () => ctx.setView('BOTTOM') },
      sep,
      { label: 'Front', shortcut: 'Numpad 1', action: () => ctx.setView('FRONT') },
      { label: 'Back', shortcut: 'Ctrl Numpad 1', action: () => ctx.setView('BACK') },
      sep,
      { label: 'Right', shortcut: 'Numpad 3', action: () => ctx.setView('RIGHT') },
      { label: 'Left', shortcut: 'Ctrl Numpad 3', action: () => ctx.setView('LEFT') },
    ]),
    sub('Navigation', [
      { label: 'Orbit Left', shortcut: 'Numpad 4', action: () => ctx.orbitStep(-15, 0) },
      { label: 'Orbit Right', shortcut: 'Numpad 6', action: () => ctx.orbitStep(15, 0) },
      { label: 'Orbit Up', shortcut: 'Numpad 8', action: () => ctx.orbitStep(0, 15) },
      { label: 'Orbit Down', shortcut: 'Numpad 2', action: () => ctx.orbitStep(0, -15) },
      sep,
      { label: 'Zoom In', shortcut: 'Numpad +', action: () => ctx.zoom(0.25) },
      { label: 'Zoom Out', shortcut: 'Numpad -', action: () => ctx.zoom(-0.25) },
    ]),
    sep,
    sub('Area', [{ label: 'Toggle Maximize Area', shortcut: 'Ctrl Space', action: ctx.toggleMaximize }]),
  ];

  const select = () => editMode() ? [
    op('mesh.select_all', 'All', { params: { action: 'SELECT' }, shortcut: 'A', open: false }),
    op('mesh.select_all', 'None', { params: { action: 'DESELECT' }, shortcut: 'Alt A', open: false }),
    op('mesh.select_all', 'Invert', { params: { action: 'INVERT' }, shortcut: 'Ctrl I', open: false }),
    sep,
    { label: 'Box Select', shortcut: 'B', action: () => ctx.setTool('select_box') },
    off('Circle Select', 'C'),
    sep,
    op('mesh.select_random', 'Select Random'),
    op('mesh.select_nth', 'Checker Deselect'),
    sep,
    op('mesh.edges_select_sharp', 'Select Sharp Edges'),
    op('mesh.faces_select_linked_flat', 'Select Linked Flat Faces'),
    sep,
    sub('Select All by Trait', [
      op('mesh.select_non_manifold', 'Non Manifold'), op('mesh.select_loose', 'Loose Geometry'),
      op('mesh.select_interior_faces', 'Interior Faces'), op('mesh.select_face_by_sides', 'Faces by Sides'),
      op('mesh.select_by_pole_count', 'By Pole Count'), op('mesh.select_ungrouped', 'Ungrouped Vertices'),
    ]),
    sep,
    sub('Select More/Less', [
      op('mesh.select_more', 'More', { shortcut: 'Ctrl Numpad +', open: false }), op('mesh.select_less', 'Less', { shortcut: 'Ctrl Numpad -', open: false }),
      sep, op('mesh.select_next_item', 'Next Active', { open: false }), op('mesh.select_prev_item', 'Previous Active', { open: false }),
    ]),
    sub('Select Loops', [
      op('mesh.select_edge_loop_multi', 'Edge Loops'), op('mesh.select_edge_ring_multi', 'Edge Rings'),
      op('mesh.select_boundary_loop_multi', 'Boundary Loops'), sep,
      op('mesh.loop_to_region', 'Loop Inner-Region'), op('mesh.region_to_loop', 'Boundary of Selected'),
    ]),
    sub('Select Linked', [op('mesh.select_linked', 'Linked', { shortcut: 'Ctrl L' }), op('mesh.shortest_path_select', 'Shortest Path')]),
    sub('Select Similar', [op('mesh.select_similar', 'Similar', { shortcut: 'Shift G' }), op('mesh.select_similar_region', 'Face Regions')]),
    op('mesh.select_axis', 'Side of Active'),
    op('mesh.select_mirror', 'Select Mirror', { shortcut: 'Shift Ctrl M' }),
  ] : [
    op('object.select_all', 'All', { params: { action: 'SELECT' }, shortcut: 'A', open: false }),
    op('object.select_all', 'None', { params: { action: 'DESELECT' }, shortcut: 'Alt A', open: false }),
    op('object.select_all', 'Invert', { params: { action: 'INVERT' }, shortcut: 'Ctrl I', open: false }),
    sep,
    { label: 'Box Select', shortcut: 'B', action: () => ctx.setTool('select_box') },
    off('Circle Select', 'C'),
    sep,
    op('object.select_random', 'Select Random'),
    op('object.select_mirror', 'Select Mirror', { shortcut: 'Shift Ctrl M' }),
    sep,
    op('object.select_by_type', 'Select All by Type'),
    op('object.select_grouped', 'Select Grouped', { shortcut: 'Shift G' }),
    op('object.select_linked', 'Select Linked', { shortcut: 'Shift L' }),
    op('object.select_pattern', 'Select Pattern…'),
    sep,
    sub('Select More/Less', [
      op('object.select_more', 'More', { shortcut: 'Ctrl Numpad +', open: false }), op('object.select_less', 'Less', { shortcut: 'Ctrl Numpad -', open: false }),
      sep, op('object.select_hierarchy', 'Parent', { params: { direction: 'PARENT' } }), op('object.select_hierarchy', 'Child', { params: { direction: 'CHILD' } }),
    ]),
  ];

  const add = () => editMode() ? meshItems() : [
    sub('Mesh', meshItems, 'meshData'),
    off('Curve'), off('Surface'), off('Metaball'), off('Text'), off('Volume'), off('Grease Pencil'),
    sep,
    off('Armature'), off('Lattice'),
    sep,
    sub('Empty', ['PLAIN_AXES', 'ARROWS', 'SINGLE_ARROW', 'CIRCLE', 'CUBE', 'SPHERE', 'CONE']
      .map(type => op('object.empty_add', type.split('_').map(w => w[0] + w.slice(1).toLowerCase()).join(' '), { params: { type } }))),
    off('Image'),
    sep,
    off('Light'), off('Light Probe'),
    sep,
    off('Camera'),
    sep,
    off('Speaker'),
    sep,
    off('Force Field'),
    sep,
    op('object.collection_instance_add', 'Collection Instance'),
  ];

  const transformItems = () => [
    { label: 'Move', shortcut: 'G', action: () => ctx.modal('G') },
    { label: 'Rotate', shortcut: 'R', action: () => ctx.modal('R') },
    { label: 'Scale', shortcut: 'S', action: () => ctx.modal('S') },
    sep,
    op('transform.tosphere', 'To Sphere', { shortcut: 'Shift Alt S' }),
    op('transform.shear', 'Shear', { shortcut: 'Shift Ctrl Alt S' }),
    op('transform.bend', 'Bend', { shortcut: 'Shift W' }),
    op('transform.push_pull', 'Push/Pull'),
    op('transform.vertex_warp', 'Warp'),
    op('transform.vertex_random', 'Randomize'),
    op('transform.shrink_fatten', 'Shrink/Fatten', { shortcut: 'Alt S' }),
  ];
  const mirrorItems = () => ['X', 'Y', 'Z'].map((axis, index) => op('transform.mirror', `${axis} Global`, {
    params: { orient_type: 'GLOBAL', constraint_axis: [index === 0, index === 1, index === 2] } }));

  const originItems = () => [
    op('object.origin_set', 'Geometry to Origin', { params: { type: 'GEOMETRY_ORIGIN' } }),
    op('object.origin_set', 'Origin to Geometry', { params: { type: 'ORIGIN_GEOMETRY' } }),
    op('object.origin_set', 'Origin to 3D Cursor', { params: { type: 'ORIGIN_CURSOR' } }),
    op('object.origin_set', 'Origin to Center of Mass (Surface)', { params: { type: 'ORIGIN_CENTER_OF_MASS' } }),
    op('object.origin_set', 'Origin to Center of Mass (Volume)', { params: { type: 'ORIGIN_CENTER_OF_VOLUME' } }),
  ];
  const parentItems = () => [
    op('object.parent_set', 'Object', { shortcut: 'Ctrl P' }),
    op('object.parent_no_inverse_set', 'Object (Without Inverse)'),
    sep,
    op('object.parent_clear', 'Clear Parent', { params: { type: 'CLEAR' }, shortcut: 'Alt P' }),
    op('object.parent_clear', 'Clear and Keep Transformation', { params: { type: 'CLEAR_KEEP_TRANSFORM' } }),
  ];
  const mergeItems = () => [
    op('mesh.merge', 'At Center', { params: { type: 'CENTER' } }),
    op('mesh.merge', 'At Cursor', { params: { type: 'CURSOR' } }),
    op('mesh.merge', 'Collapse', { params: { type: 'COLLAPSE' } }),
    op('mesh.merge', 'At First', { params: { type: 'FIRST' } }),
    op('mesh.merge', 'At Last', { params: { type: 'LAST' } }),
    sep,
    op('mesh.remove_doubles', 'By Distance'),
  ];
  const separateItems = () => [
    op('mesh.separate', 'Selection', { params: { type: 'SELECTED' } }),
    off('By Material'),
    op('mesh.separate', 'By Loose Parts', { params: { type: 'LOOSE' } }),
  ];

  const applyItems = () => [
    op('object.transform_apply', 'Location', { params: { location: true, rotation: false, scale: false } }),
    op('object.transform_apply', 'Rotation', { params: { location: false, rotation: true, scale: false } }),
    op('object.transform_apply', 'Scale', { params: { location: false, rotation: false, scale: true } }),
    op('object.transform_apply', 'All Transforms', { params: { location: true, rotation: true, scale: true } }),
    op('object.transform_apply', 'Rotation & Scale', { params: { location: false, rotation: true, scale: true } }),
    sep,
    op('object.visual_transform_apply', 'Visual Transform'),
    op('object.convert', 'Visual Geometry to Mesh', { params: { target: 'MESH' } }),
    op('object.duplicates_make_real', 'Make Instances Real'),
    op('object.parent_inverse_apply', 'Parent Inverse'),
  ];

  const object = () => [
    sub('Transform', [
      { label: 'Move', shortcut: 'G', action: () => ctx.modal('G') },
      { label: 'Rotate', shortcut: 'R', action: () => ctx.modal('R') },
      { label: 'Scale', shortcut: 'S', action: () => ctx.modal('S') },
      sep,
      op('object.randomize_transform', 'Randomize Transform'),
      op('object.align', 'Align Objects'),
    ]),
    sub('Set Origin', originItems),
    sub('Apply', applyItems),
    sub('Mirror', mirrorItems),
    sub('Clear', [
      op('object.location_clear', 'Location', { shortcut: 'Alt G' }),
      op('object.rotation_clear', 'Rotation', { shortcut: 'Alt R' }),
      op('object.scale_clear', 'Scale', { shortcut: 'Alt S' }),
      op('object.origin_clear', 'Origin', { shortcut: 'Alt O' }),
    ]),
    off('Snap'),
    sep,
    off('Copy Objects', 'Ctrl C'), off('Paste Objects', 'Ctrl V'),
    sep,
    { label: 'Duplicate Objects', shortcut: 'Shift D', disabled: !has('object.duplicate'), action: ctx.duplicate },
    op('object.duplicate_move_linked', 'Duplicate Linked', { shortcut: 'Alt D' }),
    op('object.join', 'Join', { shortcut: 'Ctrl J' }),
    sep,
    sub('Parent', parentItems),
    sub('Collection', [
      op('object.move_to_collection', 'Move to Collection', { shortcut: 'M' }),
      op('object.link_to_collection', 'Link to Collection', { shortcut: 'Shift M' }),
      sep,
      op('collection.create', 'Create New Collection'),
      op('collection.objects_remove_all', 'Remove from All Collections'),
    ]),
    off('Constraint'), off('Track'),
    sep,
    sub('Convert', [op('object.convert', 'Mesh', { params: { target: 'MESH' } })]),
    sep,
    sub('Show/Hide', [
      op('object.hide_view_clear', 'Show Hidden Objects', { shortcut: 'Alt H', open: false }),
      op('object.hide_view_set', 'Hide Selected', { shortcut: 'H', open: false }),
      op('object.hide_view_set', 'Hide Unselected', { params: { unselected: true }, shortcut: 'Shift H', open: false }),
    ]),
    sep,
    op('object.delete', 'Delete', { shortcut: 'X', open: false }),
    off('Delete Globally'),
    sep,
    op('object.shade_smooth', 'Shade Smooth'),
    op('object.shade_auto_smooth', 'Shade Auto Smooth'),
    op('object.shade_flat', 'Shade Flat'),
  ];

  const deleteItems = () => [
    op('mesh.delete', 'Vertices', { params: { type: 'VERT' } }),
    op('mesh.delete', 'Edges', { params: { type: 'EDGE' } }),
    op('mesh.delete', 'Faces', { params: { type: 'FACE' } }),
    op('mesh.delete', 'Only Edges & Faces', { params: { type: 'EDGE_FACE' } }),
    op('mesh.delete', 'Only Faces', { params: { type: 'ONLY_FACE' } }),
    sep,
    op('mesh.dissolve_verts', 'Dissolve Vertices'),
    op('mesh.dissolve_edges', 'Dissolve Edges'),
    op('mesh.dissolve_faces', 'Dissolve Faces'),
    op('mesh.dissolve_limited', 'Limited Dissolve'),
    sep,
    op('mesh.edge_collapse', 'Collapse Edges & Faces'),
    op('mesh.delete_edgeloop', 'Edge Loops'),
  ];

  const mesh = () => [
    sub('Transform', transformItems),
    sub('Mirror', mirrorItems),
    off('Snap'),
    sep,
    { label: 'Duplicate', shortcut: 'Shift D', disabled: !has('mesh.duplicate'), action: ctx.duplicate },
    sub('Extrude', [
      { label: 'Extrude Region', shortcut: 'E', action: ctx.extrude },
      op('mesh.extrude_region_shrink_fatten', 'Extrude Region and Shrink/Fatten'),
      op('mesh.extrude_faces_move', 'Extrude Individual Faces'),
      op('mesh.extrude_manifold', 'Extrude Manifold'),
      op('mesh.extrude_edges_move', 'Extrude Edges'),
      op('mesh.extrude_vertices_move', 'Extrude Vertices'),
      op('mesh.extrude_repeat', 'Extrude Repeat'),
      op('mesh.spin', 'Spin'),
      op('mesh.screw', 'Screw'),
    ]),
    sep,
    sub('Merge', mergeItems),
    sub('Split', [
      op('mesh.split', 'Selection'),
      op('mesh.edge_split', 'Faces by Edges', { params: { type: 'EDGE' } }),
      op('mesh.edge_split', 'Faces & Edges by Vertices', { params: { type: 'VERT' } }),
    ]),
    sub('Separate', separateItems),
    sep,
    op('mesh.bisect', 'Bisect'),
    op('mesh.knife_project', 'Knife Project'),
    off('Knife Topology Tool', 'K'),
    op('mesh.convex_hull', 'Convex Hull'),
    sep,
    op('mesh.symmetrize', 'Symmetrize'),
    op('mesh.symmetry_snap', 'Snap to Symmetry'),
    sep,
    sub('Normals', [
      op('mesh.flip_normals', 'Flip'),
      op('mesh.normals_make_consistent', 'Recalculate Outside', { params: { inside: false }, shortcut: 'Shift N' }),
      op('mesh.normals_make_consistent', 'Recalculate Inside', { params: { inside: true }, shortcut: 'Shift Ctrl N' }),
      sep,
      op('mesh.set_normals_from_faces', 'Set from Faces'),
      op('mesh.average_normals', 'Average'),
      op('mesh.smooth_normals', 'Smooth Vectors'),
      op('mesh.merge_normals', 'Merge'),
      op('mesh.split_normals', 'Split'),
    ]),
    sub('Shading', [op('mesh.faces_shade_smooth', 'Smooth Faces'), op('mesh.faces_shade_flat', 'Flat Faces'), sep,
      op('mesh.mark_sharp', 'Mark Sharp'), op('mesh.mark_sharp', 'Clear Sharp', { params: { clear: true } }),
      op('mesh.set_sharpness_by_angle', 'Set Sharpness by Angle')]),
    op('mesh.sort_elements', 'Sort Elements…'),
    sep,
    sub('Show/Hide', [
      op('mesh.reveal', 'Reveal Hidden', { shortcut: 'Alt H', open: false }),
      op('mesh.hide', 'Hide Selected', { params: { unselected: false }, shortcut: 'H', open: false }),
      op('mesh.hide', 'Hide Unselected', { params: { unselected: true }, shortcut: 'Shift H', open: false }),
    ]),
    sub('Clean Up', [
      op('mesh.delete_loose', 'Delete Loose'),
      op('mesh.decimate', 'Decimate Geometry'),
      op('mesh.dissolve_degenerate', 'Degenerate Dissolve'),
      op('mesh.dissolve_limited', 'Limited Dissolve'),
      op('mesh.face_make_planar', 'Make Planar Faces'),
      op('mesh.vert_connect_nonplanar', 'Split Non-Planar Faces'),
      op('mesh.vert_connect_concave', 'Split Concave Faces'),
      op('mesh.remove_doubles', 'Merge by Distance'),
      op('mesh.fill_holes', 'Fill Holes'),
    ]),
    sub('Delete', deleteItems),
  ];

  const vertex = () => [
    op('mesh.extrude_vertices_move', 'Extrude Vertices'),
    off('Bevel Vertices', 'Shift Ctrl B'),
    sep,
    op('mesh.edge_face_add', 'New Edge/Face from Vertices', { shortcut: 'F' }),
    op('mesh.vert_connect_path', 'Connect Vertex Path', { shortcut: 'J' }),
    op('mesh.vert_connect', 'Connect Vertex Pairs'),
    sep,
    op('mesh.rip_move', 'Rip Vertices', { shortcut: 'V' }),
    op('mesh.rip_move', 'Rip Vertices and Fill', { params: { 'MESH_OT_rip.use_fill': true }, shortcut: 'Alt V' }),
    op('mesh.rip_edge_move', 'Rip Vertices and Extend', { shortcut: 'Alt D' }),
    sep,
    op('transform.vert_slide', 'Slide Vertices', { shortcut: 'Shift V' }),
    op('mesh.vertices_smooth', 'Smooth Vertices'),
    op('mesh.vertices_smooth_laplacian', 'Smooth Laplacian'),
    sep,
    op('mesh.blend_from_shape', 'Blend from Shape'),
    op('mesh.shape_propagate_to_all', 'Propagate to Shapes'),
    sep,
    op('object.vertex_parent_set', 'Make Vertex Parent', { shortcut: 'Ctrl P' }),
  ];

  const edge = () => [
    op('mesh.extrude_edges_move', 'Extrude Edges'),
    op('mesh.bevel', 'Bevel Edges', { params: { affect: 'EDGES' }, shortcut: 'Ctrl B' }),
    op('mesh.bridge_edge_loops', 'Bridge Edge Loops'),
    op('mesh.screw', 'Screw'),
    sep,
    op('mesh.subdivide', 'Subdivide'),
    op('mesh.subdivide_edgering', 'Subdivide Edge-Ring'),
    op('mesh.unsubdivide', 'Un-Subdivide'),
    sep,
    op('mesh.edge_rotate', 'Rotate Edge CW', { params: { use_ccw: false } }),
    op('mesh.edge_rotate', 'Rotate Edge CCW', { params: { use_ccw: true } }),
    sep,
    op('transform.edge_slide', 'Edge Slide'),
    op('mesh.offset_edge_loops_slide', 'Offset Edge Slide'),
    op('mesh.loopcut_slide', 'Loop Cut and Slide', { shortcut: 'Ctrl R' }),
    sep,
    op('mesh.mark_seam', 'Mark Seam'),
    op('mesh.mark_seam', 'Clear Seam', { params: { clear: true } }),
    sep,
    op('mesh.mark_sharp', 'Mark Sharp'),
    op('mesh.mark_sharp', 'Clear Sharp', { params: { clear: true } }),
    op('mesh.set_sharpness_by_angle', 'Set Sharpness by Angle'),
    sep,
    op('transform.edge_bevelweight', 'Edge Bevel Weight'),
    op('transform.edge_crease', 'Edge Crease', { shortcut: 'Shift E' }),
  ];

  const face = () => [
    { label: 'Extrude Faces', shortcut: 'E', action: ctx.extrude },
    op('mesh.extrude_region_shrink_fatten', 'Extrude Faces Along Normals'),
    op('mesh.extrude_faces_move', 'Extrude Individual Faces'),
    sep,
    op('mesh.inset', 'Inset Faces', { shortcut: 'I' }),
    op('mesh.poke', 'Poke Faces'),
    op('mesh.quads_convert_to_tris', 'Triangulate Faces', { shortcut: 'Ctrl T' }),
    op('mesh.tris_convert_to_quads', 'Triangles to Quads', { shortcut: 'Alt J' }),
    op('mesh.solidify', 'Solidify Faces'),
    op('mesh.wireframe', 'Wireframe'),
    sep,
    op('mesh.fill', 'Fill', { shortcut: 'Alt F' }),
    op('mesh.fill_grid', 'Grid Fill'),
    op('mesh.beautify_fill', 'Beautify Faces', { shortcut: 'Shift Alt F' }),
    sep,
    op('mesh.intersect', 'Intersect (Knife)'),
    op('mesh.intersect_boolean', 'Intersect (Boolean)'),
    op('mesh.face_split_by_edges', 'Weld Edges into Faces'),
    sep,
    op('mesh.faces_shade_smooth', 'Shade Smooth'),
    op('mesh.faces_shade_flat', 'Shade Flat'),
    sep,
    sub('Face Data', [
      op('mesh.uvs_rotate', 'Rotate UVs'), op('mesh.uvs_reverse', 'Reverse UVs'),
      op('mesh.colors_rotate', 'Rotate Colors'), op('mesh.colors_reverse', 'Reverse Colors'),
      sep, op('mesh.flip_quad_tessellation', 'Flip Quad Tessellation'),
    ]),
  ];

  const uv = () => [
    sub('Unwrap', [
      op('uv.unwrap', 'Angle Based', { params: { method: 'ANGLE_BASED' } }),
      op('uv.unwrap', 'Conformal', { params: { method: 'CONFORMAL' } }),
    ]),
    op('uv.smart_project', 'Smart UV Project'),
    op('uv.lightmap_pack', 'Lightmap Pack'),
    op('uv.follow_active_quads', 'Follow Active Quads'),
    sep,
    op('uv.cube_project', 'Cube Projection'),
    op('uv.cylinder_project', 'Cylinder Projection'),
    op('uv.sphere_project', 'Sphere Projection'),
    sep,
    op('uv.project_from_view', 'Project from View'),
    op('uv.project_from_view', 'Project from View (Bounds)', { params: { scale_to_bounds: true } }),
    sep,
    op('mesh.mark_seam', 'Mark Seam'),
    op('mesh.mark_seam', 'Clear Seam', { params: { clear: true } }),
    sep,
    op('uv.reset', 'Reset'),
  ];

  // ── Context menus (right click) ────────────────────────────────────────
  const objectContext = () => [
    op('object.shade_smooth', 'Shade Smooth'),
    op('object.shade_auto_smooth', 'Shade Auto Smooth'),
    op('object.shade_flat', 'Shade Flat'),
    sep,
    sub('Convert To', [op('object.convert', 'Mesh', { params: { target: 'MESH' } })]),
    sub('Set Origin', originItems),
    sep,
    off('Copy Objects', 'Ctrl C'), off('Paste Objects', 'Ctrl V'),
    sep,
    { label: 'Duplicate Objects', shortcut: 'Shift D', disabled: !has('object.duplicate'), action: ctx.duplicate },
    op('object.duplicate_move_linked', 'Duplicate Linked', { shortcut: 'Alt D' }),
    sep,
    { label: 'Rename Active Object', shortcut: 'F2', action: ctx.rename },
    sep,
    sub('Mirror', mirrorItems),
    off('Snap'),
    sub('Parent', parentItems),
    op('object.move_to_collection', 'Move to Collection', { shortcut: 'M' }),
    sep,
    off('Insert Keyframe', 'I'),
    sep,
    op('object.delete', 'Delete', { shortcut: 'X', open: false }),
  ];

  const editContext = () => {
    const mode = snap().selectMode;
    const title = { VERT: 'Vertex Context Menu', EDGE: 'Edge Context Menu', FACE: 'Face Context Menu' }[mode];
    const common = mode === 'VERT' ? [
      op('mesh.subdivide', 'Subdivide'), op('mesh.extrude_vertices_move', 'Extrude Vertices'), off('Bevel Vertices'),
      sep, op('mesh.edge_face_add', 'New Edge/Face from Vertices', { shortcut: 'F' }), op('mesh.vert_connect_path', 'Connect Vertex Path', { shortcut: 'J' }),
      sep, op('mesh.vertices_smooth', 'Smooth Vertices'), op('mesh.vertices_smooth_laplacian', 'Smooth Laplacian'),
      sep, sub('Merge Vertices', mergeItems), op('mesh.split', 'Split'), sub('Separate', separateItems),
      sep, op('mesh.dissolve_verts', 'Dissolve Vertices'), sub('Delete Vertices', deleteItems),
    ] : mode === 'EDGE' ? [
      op('mesh.subdivide', 'Subdivide'), op('mesh.subdivide_edgering', 'Subdivide Edge-Ring'), op('mesh.unsubdivide', 'Un-Subdivide'),
      sep, op('mesh.extrude_edges_move', 'Extrude Edges'), op('mesh.bevel', 'Bevel Edges', { params: { affect: 'EDGES' }, shortcut: 'Ctrl B' }),
      op('mesh.bridge_edge_loops', 'Bridge Edge Loops'), sep,
      op('mesh.edge_rotate', 'Rotate Edge CW', { params: { use_ccw: false } }), op('mesh.edge_rotate', 'Rotate Edge CCW', { params: { use_ccw: true } }),
      sep, op('mesh.mark_seam', 'Mark Seam'), op('mesh.mark_seam', 'Clear Seam', { params: { clear: true } }),
      op('mesh.mark_sharp', 'Mark Sharp'), op('mesh.mark_sharp', 'Clear Sharp', { params: { clear: true } }),
      sep, op('mesh.dissolve_edges', 'Dissolve Edges'), sub('Delete Edges', deleteItems),
    ] : [
      op('mesh.subdivide', 'Subdivide'), op('mesh.unsubdivide', 'Un-Subdivide'),
      sep, { label: 'Extrude Faces', shortcut: 'E', action: ctx.extrude }, op('mesh.extrude_region_shrink_fatten', 'Extrude Faces Along Normals'),
      op('mesh.extrude_faces_move', 'Extrude Individual Faces'), sep,
      op('mesh.inset', 'Inset Faces', { shortcut: 'I' }), op('mesh.poke', 'Poke Faces'),
      sep, op('mesh.faces_shade_smooth', 'Shade Smooth'), op('mesh.faces_shade_flat', 'Shade Flat'),
      sep, op('mesh.quads_convert_to_tris', 'Triangulate Faces', { shortcut: 'Ctrl T' }), op('mesh.tris_convert_to_quads', 'Triangles to Quads', { shortcut: 'Alt J' }),
      sep, op('mesh.dissolve_faces', 'Dissolve Faces'), sub('Delete Faces', deleteItems),
    ];
    return { title, items: common };
  };

  // ── Top bar ────────────────────────────────────────────────────────────
  const file = () => [
    { label: 'New', icon: 'copy', shortcut: 'Ctrl N', action: ctx.fileNew },
    { label: 'Open…', shortcut: 'Ctrl O', action: ctx.fileOpen },
    off('Open Recent', 'Shift Ctrl O'),
    off('Revert'),
    off('Recover'),
    sep,
    { label: 'Save', shortcut: 'Ctrl S', action: ctx.fileSave },
    { label: 'Save As…', shortcut: 'Shift Ctrl S', action: ctx.fileSaveAs },
    off('Save Copy…'),
    sep,
    off('Link…'), off('Append…'), off('Data Previews'),
    sep,
    sub('Import', [
      { label: 'Wavefront (.obj)', action: () => ctx.fileImport('obj') },
      { label: 'glTF 2.0 (.glb)', action: () => ctx.fileImport('glb') },
    ]),
    sub('Export', [
      { label: 'Wavefront (.obj)', action: () => ctx.fileExport('obj') },
      { label: 'glTF 2.0 (.glb)', action: () => ctx.fileExport('glb') },
    ]),
    sep,
    off('External Data'), off('Clean Up'),
    sep,
    off('Defaults'),
    sep,
    off('Quit', 'Ctrl Q'),
  ];

  const edit = () => {
    const { history } = snap();
    return [
      { label: history.canUndo ? `Undo ${history.undoLabel}` : 'Undo', icon: 'undo', shortcut: 'Ctrl Z', disabled: !history.canUndo, action: ctx.undo },
      { label: history.canRedo ? `Redo ${history.redoLabel}` : 'Redo', icon: 'redo', shortcut: 'Shift Ctrl Z', disabled: !history.canRedo, action: ctx.redo },
      sep,
      sub('Undo History', ctx.undoHistoryItems),
      sep,
      { label: 'Repeat Last', shortcut: 'Shift R', disabled: !history.lastCommand, action: ctx.repeatLast },
      off('Repeat History…'),
      sep,
      { label: 'Adjust Last Operation…', shortcut: 'F9', disabled: !history.lastCommand, action: ctx.showAdjust },
      sep,
      { label: 'Menu Search', shortcut: 'F3', action: ctx.menuSearch },
      { label: 'Operator Search', action: ctx.operatorSearch },
      sep,
      { label: 'Rename Active Item…', shortcut: 'F2', disabled: !snap().active, action: ctx.rename },
      off('Batch Rename…', 'Ctrl F2'),
      sep,
      off('Lock Object Modes'),
      sep,
      off('Preferences…'),
    ];
  };

  const render = () => [
    off('Render Image', 'F12'), off('Render Animation', 'Ctrl F12'), sep,
    off('Render Audio…'), sep, off('View Render', 'F11'), off('View Animation', 'Ctrl F11'), sep, off('Lock Interface'),
  ];

  const windowMenu = () => [
    off('New Window'), off('New Main Window'),
    { label: 'Toggle Window Fullscreen', action: ctx.toggleFullscreen },
    sep,
    { label: 'Next Workspace', shortcut: 'Ctrl PageDown', action: () => ctx.cycleWorkspace(1) },
    { label: 'Previous Workspace', shortcut: 'Ctrl PageUp', action: () => ctx.cycleWorkspace(-1) },
    sep,
    { label: 'Show Status Bar', checked: ctx.ui.statusBar, action: ctx.toggleStatusBar },
    sep,
    off('Save Screenshot'),
  ];

  const help = () => [
    { label: 'Blender Manual (online)', action: () => open('https://docs.blender.org/manual/en/latest/', '_blank', 'noopener') },
    { label: 'Blender 5.3 Release Notes (online)', action: () => open('https://developer.blender.org/docs/release_notes/5.3/', '_blank', 'noopener') },
    sep,
    { label: 'Keyboard Shortcuts', action: ctx.showShortcuts },
    sep,
    { label: 'About this UI study', action: ctx.showAbout },
  ];

  return { applyItems, mergeItems, view, select, add, object, mesh, vertex, edge, face, uv, objectContext, editContext, deleteItems,
    file, edit, render, window: windowMenu, help };
}
