import { bevelDefaults, evaluateBevel } from './bevel.js';
import { subsurfDefaults, evaluateSubsurf } from './subsurf.js';
import { arrayDefaults, evaluateArray } from './array.js';
import { mirrorDefaults, evaluateMirror } from './mirror.js';
import { solidifyDefaults, evaluateSolidify } from './solidify.js';
import { simpleDeformDefaults, evaluateSimpleDeform } from './simple-deform.js';
import { curveDefaults, evaluateCurve } from './curve.js';
import { booleanDefaults, evaluateBoolean } from './boolean.js';
import { weldDefaults, evaluateWeld } from './weld.js';
import { triangulateDefaults, evaluateTriangulate } from './triangulate.js';
import { screwDefaults, evaluateScrew } from './screw.js';
import { wireframeDefaults, evaluateWireframe } from './wireframe.js';
import { smoothDefaults, evaluateSmooth } from './smooth.js';
import { edgeSplitDefaults, evaluateEdgeSplit } from './edge-split.js';
import { castDefaults, evaluateCast } from './cast.js';
import { decimateDefaults, evaluateDecimate } from './decimate.js';
import { displaceDefaults, evaluateDisplace } from './displace.js';
import { shrinkwrapDefaults, evaluateShrinkwrap } from './shrinkwrap.js';
import { laplacianSmoothDefaults, evaluateLaplacianSmooth } from './laplacian-smooth.js';
import { latticeDefaults, evaluateLattice } from './lattice.js';
import { waveDefaults, evaluateWave } from './wave.js';
import { correctiveSmoothDefaults, evaluateCorrectiveSmooth } from './corrective-smooth.js';
import { buildDefaults, evaluateBuild } from './build.js';
import { warpDefaults, evaluateWarp } from './warp.js';
import { maskDefaults, evaluateMask } from './mask.js';
import { vertexWeightEditDefaults, evaluateVertexWeightEdit } from './vertex-weight-edit.js';
import { vertexWeightMixDefaults, evaluateVertexWeightMix } from './vertex-weight-mix.js';
import { vertexWeightProximityDefaults, evaluateVertexWeightProximity } from './vertex-weight-proximity.js';
import { uvProjectDefaults, evaluateUVProject } from './uv-project.js';
import { uvWarpDefaults, evaluateUVWarp } from './uv-warp.js';
import { hookDefaults, evaluateHook } from './hook.js';
import { laplacianDeformDefaults, evaluateLaplacianDeform } from './laplacian-deform.js';
import { surfaceDeformDefaults, evaluateSurfaceDeform } from './surface-deform.js';
import { meshDeformDefaults, evaluateMeshDeform } from './mesh-deform.js';
import { normalEditDefaults, evaluateNormalEdit } from './normal-edit.js';
import { remeshDefaults, evaluateRemesh } from './remesh.js';
import { evaluateWeightedNormals, shadeSmoothByAngle } from '../ops/shading.js';
import { evaluateShapeKeys, shapeKeyFromCoordinates } from '../shape-keys.js';

const weightedNormalDefaults = Object.freeze({ mode: 'FACE_AREA', weight: 50, thresh: 0.01,
  keep_sharp: false, use_face_influence: false });
const smoothByAngleDefaults = Object.freeze({ angle: Math.PI / 6, keep_sharp_edges: true });

const types = new Map([
  ['SKIN', await import('./skin.js')],
  ['BEVEL', { defaults: bevelDefaults, evaluate: evaluateBevel }],
  ['SUBSURF', { defaults: subsurfDefaults, evaluate: evaluateSubsurf }],
  ['ARRAY', { defaults: arrayDefaults, evaluate: evaluateArray }],
  ['MIRROR', { defaults: mirrorDefaults, evaluate: evaluateMirror }],
  ['SOLIDIFY', { defaults: solidifyDefaults, evaluate: evaluateSolidify }],
  ['SIMPLE_DEFORM', { defaults: simpleDeformDefaults, evaluate: evaluateSimpleDeform }],
  ['CURVE', { defaults: curveDefaults, evaluate: evaluateCurve }],
  ['BOOLEAN', { defaults: booleanDefaults, evaluate: evaluateBoolean }],
  ['WELD', { defaults: weldDefaults, evaluate: evaluateWeld }],
  ['TRIANGULATE', { defaults: triangulateDefaults, evaluate: evaluateTriangulate }],
  ['SCREW', { defaults: screwDefaults, evaluate: evaluateScrew }],
  ['WIREFRAME', { defaults: wireframeDefaults, evaluate: evaluateWireframe }],
  ['SMOOTH', { defaults: smoothDefaults, evaluate: evaluateSmooth }],
  ['EDGE_SPLIT', { defaults: edgeSplitDefaults, evaluate: evaluateEdgeSplit }],
  ['CAST', { defaults: castDefaults, evaluate: evaluateCast }],
  ['DECIMATE', { defaults: decimateDefaults, evaluate: evaluateDecimate }],
  ['DISPLACE', { defaults: displaceDefaults, evaluate: evaluateDisplace }],
  ['SHRINKWRAP', { defaults: shrinkwrapDefaults, evaluate: evaluateShrinkwrap }],
  ['LAPLACIANSMOOTH', { defaults: laplacianSmoothDefaults, evaluate: evaluateLaplacianSmooth }],
  ['LATTICE', { defaults: latticeDefaults, evaluate: evaluateLattice }],
  ['WAVE', { defaults: waveDefaults, evaluate: evaluateWave }],
  ['CORRECTIVE_SMOOTH', { defaults: correctiveSmoothDefaults, evaluate: evaluateCorrectiveSmooth }],
  ['BUILD', { defaults: buildDefaults, evaluate: evaluateBuild }],
  ['WARP', { defaults: warpDefaults, evaluate: evaluateWarp }],
  ['MASK', { defaults: maskDefaults, evaluate: evaluateMask }],
  ['VERTEX_WEIGHT_EDIT', { defaults: vertexWeightEditDefaults, evaluate: evaluateVertexWeightEdit }],
  ['VERTEX_WEIGHT_MIX', { defaults: vertexWeightMixDefaults, evaluate: evaluateVertexWeightMix }],
  ['VERTEX_WEIGHT_PROXIMITY', { defaults: vertexWeightProximityDefaults, evaluate: evaluateVertexWeightProximity }],
  ['UV_PROJECT', { defaults: uvProjectDefaults, evaluate: evaluateUVProject }],
  ['UV_WARP', { defaults: uvWarpDefaults, evaluate: evaluateUVWarp }],
  ['HOOK', { defaults: hookDefaults, evaluate: evaluateHook }],
  ['LAPLACIANDEFORM', { defaults: laplacianDeformDefaults, evaluate: evaluateLaplacianDeform }],
  ['SURFACE_DEFORM', { defaults: surfaceDeformDefaults, evaluate: evaluateSurfaceDeform }],
  ['MESH_DEFORM', { defaults: meshDeformDefaults, evaluate: evaluateMeshDeform }],
  ['NORMAL_EDIT', { defaults: normalEditDefaults, evaluate: evaluateNormalEdit }],
  ['REMESH', { defaults: remeshDefaults, evaluate: evaluateRemesh }],
  ['WEIGHTED_NORMAL', { defaults: weightedNormalDefaults, evaluate: evaluateWeightedNormals }],
  ['SMOOTH_BY_ANGLE', { defaults: smoothByAngleDefaults, evaluate: shadeSmoothByAngle }],
]);

export const modifierTypes = Object.freeze([...types.keys()]);

export class ModifierStack {
  constructor(base) {
    this.base = base;
    this.modifiers = [];
  }

  add(type, settings = {}) {
    if (!types.has(type)) throw new RangeError('Unknown modifier type: ' + type);
    const modifier = { ...types.get(type).defaults, ...settings, type, show_viewport: true };
    this.modifiers.push(modifier);
    return modifier;
  }

  indexOf(modifier) {
    const index = this.modifiers.indexOf(modifier);
    if (index === -1) throw new RangeError('Unknown modifier');
    return index;
  }

  remove(modifier) {
    this.modifiers.splice(this.indexOf(modifier), 1);
  }

  move(modifier, index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.modifiers.length) {
      throw new RangeError('Invalid modifier destination');
    }
    this.remove(modifier);
    this.modifiers.splice(index, 0, modifier);
  }

  toggle(modifier) {
    this.indexOf(modifier);
    modifier.show_viewport = !modifier.show_viewport;
  }

  apply(modifier, context = {}) {
    this.indexOf(modifier);
    if (context.apply_as_shape_key || context.save_as_shape_key) {
      const source = evaluateShapeKeys(this.base, { eval_time: context.eval_time ?? this.base.shapeEvalTime });
      const output = types.get(modifier.type).evaluate(source, modifier, context.frame ?? 1);
      this.base = shapeKeyFromCoordinates(this.base, output.verts, modifier.name ?? `${modifier.type}Key`);
      if (!context.keep_modifier && !context.save_as_shape_key) this.remove(modifier);
      return this.base;
    }
    // Applying out of order bakes this modifier on the base, as in Blender.
    this.base = types.get(modifier.type).evaluate(this.base, modifier, context.frame ?? 1);
    this.remove(modifier);
  }

  evaluate(context = {}) {
    const active = this.modifiers.filter(modifier => modifier.show_viewport);
    const hasShapeKeys = this.base.shapeKeys.length > 0;
    const finalModifierType = active.at(-1)?.type;
    let mesh = hasShapeKeys
      ? evaluateShapeKeys(this.base, { eval_time: context.eval_time ?? this.base.shapeEvalTime })
      : context.consumeBase && active.length ? this.base : this.base.copy();
    for (let index = 0; index < active.length; index++) {
      const modifier = active[index];
      // Final flat Solidify display only needs face cycles, vertex positions, and edge boundary counts.
      const canDropConnectivity = context.displayOnly && finalModifierType === 'SOLIDIFY' &&
        active.slice(index + 1).every(item => item.type === 'WEIGHTED_NORMAL' || item.type === 'SOLIDIFY') &&
        !mesh.smoothFaces.size && !mesh.customNormals.size;
      const modifierContext = canDropConnectivity ? { ...context, canDropConnectivity: true } : context;
      mesh = types.get(modifier.type).evaluate(mesh, modifier, context.frame ?? 1, modifierContext,
        index === active.length - 1);
    }
    return mesh;
  }
}
