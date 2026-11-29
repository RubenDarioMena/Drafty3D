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

const types = new Map([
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
]);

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

  apply(modifier) {
    this.indexOf(modifier);
    // Applying out of order bakes this modifier on the base, as in Blender.
    this.base = types.get(modifier.type).evaluate(this.base, modifier);
    this.remove(modifier);
  }

  evaluate() {
    let mesh = this.base;
    for (const modifier of this.modifiers) {
      if (modifier.show_viewport) mesh = types.get(modifier.type).evaluate(mesh, modifier);
    }
    return mesh;
  }
}
