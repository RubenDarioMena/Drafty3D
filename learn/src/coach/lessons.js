// Teaching layer over the lessons Blender recorded. Timelines say what Blender did; this file says
// how the learner meets it: goal-only wording where the learner should recall the path, a blueprint
// for projects, and the moments in Watch where the learner guesses the next click first.
// `signature` pins each override to the recorded step (action and control id): if the pipeline
// regenerates a lesson and the steps move, tests/learn-coach.test.mjs fails instead of drifting.

export const COACH = {
  // Level 1 project, Your turn: the blueprint holds the numbers; the steps only name the goal.
  'basics/project-desk': {
    blueprint: {
      title: 'Blueprint · desk and stool',
      parts: [
        { label: 'Desktop', from: 0, to: 5, lines: ['Cube, top at Z 0.7 m', 'Scale X 1.0 · Y 0.45 · Z 0.04'] },
        { label: 'First leg', from: 6, to: 12, lines: ['Cube, Size 0.08 m', 'At X 0.9 · Y −0.35 · Z 0.33 m', 'Scale Z 8.25 to reach the top'] },
        { label: 'Four legs', from: 13, to: 18, lines: ['Copy along X −1.8 m', 'Copy both legs along Y 0.7 m'] },
        { label: 'Stool', from: 19, to: 23, lines: ['Cylinder, Radius 0.25 m, Depth 0.55 m', 'At X 1.8 m, Z 0.275 m (on the floor)'] },
      ],
    },
    steps: [
      ['menu', 'menu.mesh_add.cube', 'Start the desktop: add a cube.'],
      ['redo_value', 'redo.mesh.primitive_cube_add.location.z', 'Put it at the blueprint height.'],
      ['menu', 'menu.transform_object.scale', 'Turn the cube into a board: start a Scale.'],
      ['redo_value', 'redo.transform.resize.value.x', 'Board length, from the blueprint.'],
      ['redo_value', 'redo.transform.resize.value.y', 'Board depth.'],
      ['redo_value', 'redo.transform.resize.value.z', 'Board thickness.'],
      ['menu', 'menu.mesh_add.cube', 'Start a leg: another cube.'],
      ['redo_value', 'redo.mesh.primitive_cube_add.size', 'Make it as thick as the blueprint leg.'],
      ['redo_value', 'redo.mesh.primitive_cube_add.location.x', 'Under the front-right corner: X first.'],
      ['redo_value', 'redo.mesh.primitive_cube_add.location.y', 'Then Y.'],
      ['redo_value', 'redo.mesh.primitive_cube_add.location.z', 'Then lift it halfway up (Z).'],
      ['menu', 'menu.transform_object.scale', 'Stretch the leg: start a Scale.'],
      ['redo_value', 'redo.transform.resize.value.z', 'Only Z, until it reaches the top.'],
      ['menu', 'menu.object.duplicate_objects', 'Copy the leg for the other front corner.'],
      ['redo_value', 'redo.object.duplicate_move.TRANSFORM_OT_translate.value.x', 'Slide the copy along X.'],
      ['tap', 'view3d.select', 'Select the first leg.'],
      ['tap', 'view3d.select', 'Add the copy to the selection.'],
      ['menu', 'menu.object.duplicate_objects', 'Copy both front legs toward the back.'],
      ['redo_value', 'redo.object.duplicate_move.TRANSFORM_OT_translate.value.y', 'Slide them along Y.'],
      ['menu', 'menu.mesh_add.cylinder', 'Start the stool.'],
      ['redo_value', 'redo.mesh.primitive_cylinder_add.radius', 'Stool radius.'],
      ['redo_value', 'redo.mesh.primitive_cylinder_add.depth', 'Stool height (Depth).'],
      ['redo_value', 'redo.mesh.primitive_cylinder_add.location.x', 'Beside the desk.'],
      ['redo_value', 'redo.mesh.primitive_cylinder_add.location.z', 'Stand it on the floor: Z is half its height.'],
    ],
  },

  // Level 1 Watch: before these steps play, the learner guesses where the click goes.
  'basics/look-around': {
    predict: [
      [3, 'menu.view_viewpoint.front', 'You want to look straight at the front. Where would you start?'],
      [7, 'menu.view.frame_all', 'Lost in the scene? One command fits everything in view. Where would you look for it?'],
    ],
  },
  'basics/add-objects': {
    predict: [
      [0, 'menu.mesh_add.cube', 'Where would you go to add a cube?'],
      [1, 'redo.mesh.primitive_cube_add.size', 'The new cube is too big. Where would you change its size, right after adding it?'],
      [5, 'menu.mesh_add.uv_sphere', 'Next comes a ball. Where does it come from?'],
    ],
  },
  'basics/move-rotate-scale': {
    predict: [
      [0, 'view3d.select', 'Everything starts with a selection. Click the object you think comes first: the box.'],
      [1, 'menu.transform_object.move', 'Where would you find Move?'],
      [2, 'redo.transform.translate.value.z', 'The drag stopped at 0.3 m. Where would you type an exact 1 m?'],
    ],
  },
  'basics/fence': {
    predict: [
      [1, 'menu.object.duplicate_objects', 'The post is selected. Where would you make a copy of it?'],
      [7, 'outliner.hide', 'Hide every post at once. Where would you click?'],
    ],
  },
  'basics/modes': {
    predict: [
      [0, 'object.mode.edit', 'To change the shape point by point you need another mode. Where do you switch?'],
      [1, 'mesh.select_mode.face', 'Clicks should pick whole faces. Which button?'],
    ],
  },
  'basics/project-table': {
    predict: [
      [2, 'menu.transform_object.scale', 'The cube must become a flat board. Where is the command?'],
      [13, 'menu.object.duplicate_objects', 'One leg is done. How do you get the second one?'],
      [19, 'menu.mesh_add.cylinder', 'Time for the stool. Where does a cylinder come from?'],
    ],
  },
};

/** The coach entry of a lesson (`module/example`), or an empty one. */
export function coachOf(key) {
  return COACH[key] ?? {};
}

/** Goal-only text for a step, when the coach has one. */
export function stepText(coach, index, step) {
  const entry = coach.steps?.[index];
  return entry ? entry[2] : step.text;
}

/** The predict question before a Watch step, or null. */
export function predictAt(coach, index) {
  const entry = coach.predict?.find(([at]) => at === index);
  return entry ? { index, id: entry[1], question: entry[2] } : null;
}

/** The blueprint part a step belongs to. */
export function blueprintPart(coach, index) {
  return coach.blueprint?.parts.find(part => index >= part.from && index <= part.to) ?? null;
}
