import { alignUV, weldUV, mergeUVByDistance, snapSelected, snapCursorToSelected,
  selectSplit, pinUV, clearPin } from './edit.js';
import { stitchUV, ripUV, alignRotationUV, randomizeUVTransform, transformUV,
  markSeamFromUVSelection, copyUV, pasteUV } from './edit-operators.js';
import { projectFromView } from './project-view.js';
import { selectByBlenderId } from './selection.js';
import { seamsFromIslands } from './islands.js';

const operators = {
  'uv.align': (mesh, p) => alignUV(mesh, p.axis),
  'uv.weld': mesh => weldUV(mesh),
  'uv.remove_doubles': (mesh, p) => mergeUVByDistance(mesh, p),
  'uv.snap_selected': (mesh, p, c) => snapSelected(mesh, { ...p, cursor: c.cursor ?? p.cursor }),
  'uv.snap_cursor': mesh => snapCursorToSelected(mesh),
  'uv.select_split': mesh => selectSplit(mesh),
  'uv.pin': (mesh, p) => p.clear ? clearPin(mesh) : pinUV(mesh),
  'uv.stitch': (mesh, p) => stitchUV(mesh, p),
  'uv.rip': (mesh, p, c) => ripUV(mesh, p, c),
  'uv.align_rotation': (mesh, p) => alignRotationUV(mesh, p),
  'uv.randomize_uv_transform': (mesh, p) => randomizeUVTransform(mesh, p),
  'uv.project_from_view': (mesh, p, c) => projectFromView(mesh, { ...c, ...p }),
  'uv.mark_seam': (mesh, p) => markSeamFromUVSelection(mesh, p),
  'uv.clear_seam': mesh => markSeamFromUVSelection(mesh, { clear: true }),
  'uv.seams_from_islands': mesh => seamsFromIslands(mesh),
  'uv.select_linked': (mesh, p) => selectByBlenderId(mesh, 'uv.select_linked', p),
  'uv.select_loop': (mesh, p) => selectByBlenderId(mesh, 'uv.select_loop', p),
  'uv.select_edge_ring': (mesh, p) => selectByBlenderId(mesh, 'uv.select_edge_ring', p),
  'uv.select_more': (mesh, p) => selectByBlenderId(mesh, 'uv.select_more', p),
  'uv.select_less': (mesh, p) => selectByBlenderId(mesh, 'uv.select_less', p),
  'uv.select_overlap': (mesh, p) => selectByBlenderId(mesh, 'uv.select_overlap', p),
  'uv.select_similar': (mesh, p) => selectByBlenderId(mesh, 'uv.select_similar', p),
  'uv.select_pinned': (mesh, p) => selectByBlenderId(mesh, 'uv.select_pinned', p),
  'uv.copy': (mesh, _p, context) => copyUV(mesh, context),
  'uv.paste': (mesh, p, context) => pasteUV(mesh, context.clipboard ?? p.clipboard),
  'transform.translate': (mesh, p, c) => transformUV(mesh, 'translate', { ...p, cursor: c.cursor ?? p.cursor }),
  'transform.rotate': (mesh, p, c) => transformUV(mesh, 'rotate', { ...p, cursor: c.cursor ?? p.cursor }),
  'transform.resize': (mesh, p, c) => transformUV(mesh, 'resize', { ...p, cursor: c.cursor ?? p.cursor }),
};

/** Execute a UV or UV-space transform operator by its Blender operator id. */
export function runUVOperator(mesh, id, params = {}, context = {}) {
  const operator = operators[id];
  if (!operator) throw new RangeError(`Unknown UV operator: ${id}`);
  return operator(mesh, params, context);
}

export const uvOperator = runUVOperator;
export const uvOperators = Object.freeze({ ...operators });

