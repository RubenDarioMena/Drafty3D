// Checkpoint flashcards: one deck after every two chapters (Watch + Your turn pairs).
//
// A card names the lesson and the recorded step it comes from; build-quizzes.mjs fills in the answer
// from that step as Blender recorded it (menu path, label, shortcut and its context), so an answer
// never drifts from the lessons. Cards with `a` are ideas rather than a button: `a` is the answer text,
// and `lesson` still says where it was taught.
//
//   { q, lesson: 'module/example', step: 'recorded step id' [, label] [, note] }
//   { q, lesson: 'module/example', a: 'answer' [, note] }

export const QUIZZES = [
  // ---------------------------------------------------------------- Level 1
  {
    id: 'basics-1', after: 'basics/add-objects', title: 'Checkpoint: views and new objects',
    cards: [
      { q: 'How do you look at the scene from the front?', lesson: 'basics/look-around', step: 'menu.view_viewpoint.front' },
      { q: 'How do you look straight down from above?', lesson: 'basics/look-around', step: 'menu.view_viewpoint.top' },
      { q: 'How do you slide the view sideways (pan)?', lesson: 'basics/look-around', step: 'view3d.move' },
      { q: 'How do you fit every object in the view?', lesson: 'basics/look-around', step: 'menu.view.frame_all' },
      { q: 'How do you add a cylinder?', lesson: 'basics/add-objects', step: 'menu.mesh_add.cylinder', note: 'Shift A opens the Add menu.' },
      { q: 'You just added a sphere. Where do you change its segments?', lesson: 'basics/add-objects',
        a: 'Adjust Last Operation', note: 'The panel at the bottom left of the 3D Viewport, right after adding.' },
    ],
  },
  {
    id: 'basics-2', after: 'basics/fence', title: 'Checkpoint: move, copy, organize',
    cards: [
      { q: 'How do you move the selected object?', lesson: 'basics/move-rotate-scale', step: 'menu.transform_object.move' },
      { q: 'How do you rotate it?', lesson: 'basics/move-rotate-scale', step: 'menu.transform_object.rotate' },
      { q: 'How do you scale it?', lesson: 'basics/move-rotate-scale', step: 'menu.transform_object.scale' },
      { q: 'How do you duplicate an object?', lesson: 'basics/fence', step: 'menu.object.duplicate_objects' },
      { q: 'How do you select every object?', lesson: 'basics/fence', step: 'menu.select_object.all' },
      { q: 'Where do you rename or hide an object by name?', lesson: 'basics/fence',
        a: 'The Outliner', note: 'Double-click a name to rename it (F2); the eye hides it.' },
    ],
  },
  {
    id: 'basics-3', after: 'basics/project-table', title: 'Checkpoint: modes',
    cards: [
      { q: 'How do you switch to Edit Mode to change the shape itself?', lesson: 'basics/modes', step: 'object.mode.edit' },
      { q: 'In Edit Mode, how do you pick whole faces?', lesson: 'basics/modes', step: 'mesh.select_mode.face' },
      { q: 'How do you move the selected faces?', lesson: 'basics/modes', step: 'menu.transform.move' },
      { q: 'Which mode shapes a mesh with brushes, like clay?', lesson: 'basics/modes', a: 'Sculpt Mode' },
      { q: 'How did the table top become thin and flat?', lesson: 'basics/project-table', step: 'menu.transform_object.scale',
        note: 'A cube, scaled down on Z.' },
    ],
  },

  // ---------------------------------------------------------------- Level 2
  {
    id: 'modeling-1', after: 'modeling/extrude-arm', title: 'Checkpoint: select and extrude',
    cards: [
      { q: 'In Edit Mode, how do you pick edges (lines)?', lesson: 'modeling/select-parts', step: 'mesh.select_mode.edge' },
      { q: 'How do you deselect everything?', lesson: 'modeling/select-parts', step: 'menu.select_edit_mesh.none' },
      { q: 'How do you select a whole ring of edges at once?', lesson: 'modeling/select-parts', step: 'menu.edit_mesh_select_loops.edge_loops',
        note: 'Alt + click an edge does the same.' },
      { q: 'How do you pull new geometry out of a face?', lesson: 'modeling/extrude-arm', step: 'menu.edit_mesh_faces.extrude_faces' },
    ],
  },
  {
    id: 'modeling-2', after: 'modeling/loop-cut-barrel', title: 'Checkpoint: inset and loop cut',
    cards: [
      { q: 'How do you make a smaller face inside a face?', lesson: 'modeling/inset-planter', step: 'menu.edit_mesh_faces.inset_faces' },
      { q: 'How do you make a hollow, like a planter?', lesson: 'modeling/inset-planter', a: 'Inset, then extrude inward',
        note: 'A negative extrude goes into the object.' },
      { q: 'How do you add a ring of edges around an object?', lesson: 'modeling/loop-cut-barrel', step: 'menu.edit_mesh_edges.loop_cut_and_slide' },
      { q: 'How do you scale the selection in Edit Mode?', lesson: 'modeling/loop-cut-barrel', step: 'menu.transform.scale' },
    ],
  },
  {
    id: 'modeling-3', after: 'modeling/cut-and-join', title: 'Checkpoint: bevel, cut and join',
    cards: [
      { q: 'How do you round off a sharp edge?', lesson: 'modeling/bevel-edges', step: 'menu.edit_mesh_edges.bevel_edges' },
      { q: 'How do you draw your own cut across faces?', lesson: 'modeling/cut-and-join', step: 'menu.edit_mesh.knife_topology_tool' },
      { q: 'How do you finish a knife cut?', lesson: 'modeling/cut-and-join', step: 'view3d.knife' },
      { q: 'How do you merge the selected points into one?', lesson: 'modeling/cut-and-join', step: 'menu.edit_mesh_merge.at_center' },
      { q: 'How do you fill a hole with a new face?', lesson: 'modeling/cut-and-join', step: 'menu.edit_mesh_vertices.new_edge_face_from_vertices' },
    ],
  },
  {
    id: 'modeling-4', after: 'modeling/project-mug', title: 'Checkpoint: soft edits and the mug',
    cards: [
      { q: 'How do you make a move pull its neighbours too, like a hill?', lesson: 'modeling/proportional-hill', step: 'tool.proportional_edit' },
      { q: 'How do you add a flat grid?', lesson: 'modeling/proportional-hill', step: 'menu.mesh_add.grid' },
      { q: 'How do you connect two edge loops, like the mug handle?', lesson: 'modeling/project-mug', step: 'menu.edit_mesh_edges.bridge_edge_loops' },
      { q: 'How was the inside of the mug made?', lesson: 'modeling/project-mug', a: 'Inset the top face, then extrude it down' },
    ],
  },

  // ---------------------------------------------------------------- Level 3
  {
    id: 'modifiers-1', after: 'modifiers/twisted-column', title: 'Checkpoint: first modifiers',
    cards: [
      { q: 'Where do you add a modifier?', lesson: 'modifiers/cup', a: 'Modifier Properties ▸ Add Modifier',
        note: 'The blue wrench tab of the Properties editor.' },
      { q: 'Which modifier gives a surface thickness?', lesson: 'modifiers/cup', step: 'modifier.solidify.add' },
      { q: 'Which modifier smooths a blocky shape?', lesson: 'modifiers/cup', step: 'modifier.subsurf.add' },
      { q: 'Which modifier rounds every edge without editing the mesh?', lesson: 'modifiers/cup', step: 'modifier.bevel.add' },
      { q: 'Which modifier twists a column?', lesson: 'modifiers/twisted-column', step: 'modifier.simple_deform.add',
        note: 'Set it to Twist and choose an Angle.' },
    ],
  },
  {
    id: 'modifiers-2', after: 'modifiers/array-stairs', title: 'Checkpoint: mirror and array',
    cards: [
      { q: 'Which modifier builds the other half for you?', lesson: 'modifiers/mirror-table', step: 'modifier.mirror.add' },
      { q: 'Which modifier repeats an object in a row?', lesson: 'modifiers/array-stairs', step: 'modifier.array.add' },
      { q: 'In Array, which field sets how many copies?', lesson: 'modifiers/array-stairs', step: 'modifier.array.count' },
      { q: 'A table from one corner: what does Mirror need?', lesson: 'modifiers/mirror-table', a: 'The axes to mirror across',
        note: 'X and Y give four legs from one.' },
    ],
  },
  {
    id: 'modifiers-3', after: 'modifiers/curve-garden-path', title: 'Checkpoint: boolean and curve',
    cards: [
      { q: 'Which modifier cuts a hole with another object?', lesson: 'modifiers/boolean-birdhouse', step: 'modifier.boolean.add' },
      { q: 'In Boolean, which field picks the cutting object?', lesson: 'modifiers/boolean-birdhouse', step: 'modifier.boolean.object' },
      { q: 'Which modifier bends a mesh along a path?', lesson: 'modifiers/curve-garden-path', step: 'modifier.curve.add' },
      { q: 'In Curve, which field picks the direction that follows the path?', lesson: 'modifiers/curve-garden-path', step: 'modifier.curve.deform_axis' },
    ],
  },
  {
    id: 'modifiers-4', after: 'modifiers/project-ladder', title: 'Checkpoint: the stack',
    cards: [
      { q: 'Which modifier runs first?', lesson: 'modifiers/stack-block', a: 'The one at the top of the stack' },
      { q: 'How do you make a modifier part of the mesh for good?', lesson: 'modifiers/stack-block', step: 'modifier.bevel.apply',
        note: 'Apply, in the modifier’s dropdown.' },
      { q: 'How do you hide a modifier in the viewport without deleting it?', lesson: 'modifiers/stack-block', a: 'The Realtime (screen) toggle' },
      { q: 'In Array, which fields set the spacing between copies?', lesson: 'modifiers/project-ladder', a: 'Relative Offset ▸ Factor X, Y, Z' },
    ],
  },

  // ---------------------------------------------------------------- Level 4
  {
    id: 'sculpt-1', after: 'sculpt/horned-buddy', title: 'Checkpoint: first brushes',
    cards: [
      { q: 'Which brush pulls a big area like soft clay?', lesson: 'sculpt/pebble-buddy', step: 'sculpt.brush.grab' },
      { q: 'Which brush adds material where you paint?', lesson: 'sculpt/pebble-buddy', step: 'sculpt.brush.draw' },
      { q: 'How do you dig in instead of building up?', lesson: 'sculpt/pebble-buddy', step: 'sculpt.direction.subtract' },
      { q: 'How do you change the brush size?', lesson: 'sculpt/pebble-buddy', step: 'sculpt.size' },
      { q: 'How do you change the brush strength?', lesson: 'sculpt/pebble-buddy', step: 'sculpt.strength' },
      { q: 'Which brush pulls out horns and tentacles?', lesson: 'sculpt/horned-buddy', step: 'sculpt.brush.snake_hook' },
    ],
  },
  {
    id: 'sculpt-2', after: 'sculpt/belted-pebble', title: 'Checkpoint: texture and masks',
    cards: [
      { q: 'Which brush smooths bumps away?', lesson: 'sculpt/pebble-buddy', step: 'sculpt.brush.smooth' },
      { q: 'Which brush lays down flat strips, like a rock face?', lesson: 'sculpt/rock', step: 'sculpt.brush.clay_strips' },
      { q: 'Which brush flattens the high spots?', lesson: 'sculpt/rock', step: 'sculpt.brush.scrape_fill' },
      { q: 'Which brush protects an area from other brushes?', lesson: 'sculpt/belted-pebble', step: 'sculpt.brush.mask' },
      { q: 'Which brush puffs an area outward?', lesson: 'sculpt/belted-pebble', step: 'sculpt.brush.inflate_deflate' },
    ],
  },
  {
    id: 'sculpt-3', after: 'sculpt/bobble-pebble', title: 'Checkpoint: pose and remesh',
    cards: [
      { q: 'Which brush bends a whole part, like a joint?', lesson: 'sculpt/leaning-buddy', step: 'sculpt.brush.pose' },
      { q: 'A stretched antenna looks blurry. How do you get even detail again?', lesson: 'sculpt/bobble-pebble', step: 'sculpt.remesh.apply' },
      { q: 'How do you set how fine the remesh is?', lesson: 'sculpt/bobble-pebble', step: 'sculpt.voxel_size',
        note: 'Smaller voxels, more detail.' },
      { q: 'How do you sculpt both sides at once?', lesson: 'sculpt/horned-buddy', step: 'sculpt.symmetry.x', label: 'Symmetry ▸ X',
        note: 'In the 3D Viewport header, Sculpt Mode.' },
    ],
  },
  {
    id: 'sculpt-4', after: 'sculpt/troll-head', title: 'Checkpoint: fine detail',
    cards: [
      { q: 'Which modifier gives you levels of detail to sculpt wrinkles on?', lesson: 'sculpt/wrinkled-pebble', step: 'modifier.multires.add' },
      { q: 'How do you add a level of detail with it?', lesson: 'sculpt/wrinkled-pebble', step: 'modifier.multires.subdivide' },
      { q: 'Which brush cuts a sharp wrinkle?', lesson: 'sculpt/wrinkled-pebble', step: 'sculpt.brush.crease_sharp' },
      { q: 'Which brush pinches an edge sharper?', lesson: 'sculpt/horned-buddy', step: 'sculpt.brush.crease_polish' },
    ],
  },

  // ---------------------------------------------------------------- Level 5
  {
    id: 'render-1', after: 'render/two-materials', title: 'Checkpoint: materials',
    cards: [
      { q: 'How do you see colors in the 3D Viewport?', lesson: 'render/first-material', step: 'shading.material' },
      { q: 'Where do you give an object a new material?', lesson: 'render/first-material', a: 'Material tab ▸ New',
        note: 'The red sphere tab of the Properties editor.' },
      { q: 'Which setting makes a material shinier?', lesson: 'render/first-material', step: 'bsdfprincipled.roughness',
        note: 'Lower is shinier.' },
      { q: 'How do you give some faces a second material?', lesson: 'render/two-materials', step: 'op.object.material_slot_assign',
        note: 'Add a slot, select the faces in Edit Mode, then Assign.' },
    ],
  },
  {
    id: 'render-2', after: 'render/camera', title: 'Checkpoint: lights and camera',
    cards: [
      { q: 'How do you add a light bulb?', lesson: 'render/lights', step: 'menu.light_add.point' },
      { q: 'How do you see the scene with its real lights?', lesson: 'render/lights', step: 'shading.rendered' },
      { q: 'Which setting makes a light brighter?', lesson: 'render/lights', step: 'light.energy', label: 'Light tab ▸ Power',
        note: 'The green bulb tab of the Properties editor.' },
      { q: 'Which light is like daylight, the same everywhere?', lesson: 'render/lights', step: 'menu.light_add.sun' },
      { q: 'How do you make the selected camera the one that renders?', lesson: 'render/camera', step: 'menu.view_cameras.set_active_object_as_camera' },
      { q: 'Which camera setting zooms in?', lesson: 'render/camera', step: 'camera.lens', note: 'A longer Focal Length zooms in.' },
    ],
  },
  {
    id: 'render-3', after: 'render/world', title: 'Checkpoint: render and world',
    cards: [
      { q: 'How do you render the final picture?', lesson: 'render/render-image', step: 'menu.render.render_image' },
      { q: 'How do you save the rendered picture?', lesson: 'render/render-image', step: 'menu.image.save_as' },
      { q: 'Which engine traces real light bounces: slower, more realistic?', lesson: 'render/render-image', a: 'Cycles',
        note: 'Render tab ▸ Render Engine. EEVEE is the fast one.' },
      { q: 'Where do you change the sky color behind everything?', lesson: 'render/world', step: 'background.color', label: 'World tab ▸ Color' },
    ],
  },
  {
    id: 'render-4', after: 'render/project-product-photo', title: 'Checkpoint: save and share',
    cards: [
      { q: 'How do you save the .blend file under a new name?', lesson: 'render/save-export', step: 'menu.file.save_as' },
      { q: 'How do you get a file for a 3D printer?', lesson: 'render/save-export', step: 'menu.file_export.stl_stl' },
      { q: 'How do you get a file for the web and games?', lesson: 'render/save-export', step: 'menu.file_export.gltf_2_0_glb_gltf' },
      { q: 'Save or Export: which one can Blender open again with everything?', lesson: 'render/save-export', a: 'Save (.blend)' },
    ],
  },
];
