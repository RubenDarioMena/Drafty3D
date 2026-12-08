export const primitives = new Set([
  'box', 'cube', 'cylinder', 'cone', 'sphere', 'ico', 'torus', 'plane', 'circle', 'grid', 'profile',
]);

export const editVerbs = new Set([
  'extrude', 'extrude_move', 'inset', 'bevel', 'loopcut', 'subdivide', 'spin', 'bridge', 'fill',
  'merge', 'dissolve', 'delete', 'symmetrize', 'bisect', 'solidify', 'normals', 'tag',
]);

export const stepVerbs = new Set([
  'move', 'rotate', 'scale', 'apply', 'smooth', 'flat', 'origin', 'hide', 'show', 'use', 'applymods',
  'select', ...editVerbs,
  '+bevel', '+subsurf', '+mirror', '+array', '+solidify', '+boolean', '+twist', '+bend', '+taper',
  '+stretch', '+screw', '+weld', '+remesh', '+triangulate', '+mod', 'cmd',
]);

export const scriptVerbs = Object.freeze([...primitives, ...stepVerbs]);
