import { bevelDefaults, evaluateBevel } from './bevel.js';
import { subsurfDefaults, evaluateSubsurf } from './subsurf.js';
import { arrayDefaults, evaluateArray } from './array.js';
import { mirrorDefaults, evaluateMirror } from './mirror.js';
import { solidifyDefaults, evaluateSolidify, updateSolidifyPositions, solidifyDirtyVertices,
  transferSolidifyEvaluationData, solidifyEvaluationBytes, clearSolidifyEvaluationData } from './solidify.js';
import { simpleDeformDefaults, evaluateSimpleDeform } from './simple-deform.js';
import { curveDefaults, evaluateCurve } from './curve.js';
import { booleanDefaults, evaluateBoolean } from './boolean.js';
import { weldDefaults, evaluateWeld } from './weld.js';
import { triangulateDefaults, evaluateTriangulate, updateTriangulatePositions } from './triangulate.js';
import { screwDefaults, evaluateScrew } from './screw.js';
import { wireframeDefaults, evaluateWireframe } from './wireframe.js';
import { smoothDefaults, evaluateSmooth, updateSmoothPositions, transferSmoothEvaluationData,
  smoothEvaluationBytes, clearSmoothEvaluationData } from './smooth.js';
import { edgeSplitDefaults, evaluateEdgeSplit } from './edge-split.js';
import { castDefaults, evaluateCast } from './cast.js';
import { decimateDefaults, evaluateDecimate } from './decimate.js';
import { displaceDefaults, evaluateDisplace } from './displace.js';
import { shrinkwrapDefaults, evaluateShrinkwrap } from './shrinkwrap.js';
import { dataTransfer } from './data-transfer.js';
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
  ['DATA_TRANSFER', dataTransfer],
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

const meshCapabilities = Object.freeze([
  'positions', 'faceCycles', 'edgeCycles', 'connectivity', 'edgeBoundaryCounts', 'vertexAttributes',
  'faceAttributes', 'cornerAttributes', 'smoothFaces', 'customNormals',
]);
const allCapabilities = Object.freeze([...meshCapabilities]);
const passThrough = Object.freeze({ needs: allCapabilities, preserves: allCapabilities });
const coordinateDeformer = Object.freeze({
  needs: Object.freeze(['positions']),
  needsForInput: (state, modifier) => modifier.vertex_group ? ['vertexAttributes'] : [],
  preserves: allCapabilities,
  preservesTopologyOnPosition: true,
});
const faceCoordinateDeformer = Object.freeze({
  needs: Object.freeze(['positions', 'faceCycles']),
  needsForInput: (state, modifier) => modifier.vertex_group ? ['vertexAttributes'] : [],
  preserves: allCapabilities,
  preservesTopologyOnPosition: true,
});

// These declarations describe data flow, not modifier dispatch. The stack uses
// them to decide which optional display data can be omitted between stages.
const capabilities = new Map([...types.keys()].map(type => [type, passThrough]));

// Incremental modifier updates stop being cheaper once they touch a third of
// the input mesh. Broad selections still use the ordinary full evaluator.
function incrementalRegionIsSmall(mesh, region) {
  return region instanceof Set && region.size <= mesh.verts.size / 3;
}

function growDirtyEdgeRings(mesh, dirtyVertices, rings) {
  if (!Number.isInteger(rings) || rings < 0) return null;
  const affected = new Set(dirtyVertices);
  for (const id of affected) if (!mesh.verts.has(id)) return null;
  for (let ring = 0; ring < rings; ring++) {
    const next = new Set(affected);
    for (const id of affected) for (const edge of mesh.vertexEdges.get(id) ?? []) {
      const cycle = mesh.edges.get(edge);
      if (!cycle) return null;
      next.add(cycle[0] === id ? cycle[1] : cycle[0]);
    }
    affected.clear();
    for (const id of next) affected.add(id);
    if (affected.size > mesh.verts.size / 3) return affected;
  }
  return affected;
}

for (const type of ['CAST', 'CURVE', 'HOOK', 'LATTICE', 'SIMPLE_DEFORM', 'WAVE', 'WARP',
  'MESH_DEFORM', 'SURFACE_DEFORM']) capabilities.set(type, coordinateDeformer);
for (const type of ['DISPLACE', 'SHRINKWRAP', 'UV_PROJECT', 'UV_WARP']) {
  capabilities.set(type, faceCoordinateDeformer);
}
const surfaceTopology = Object.freeze(['positions', 'faceCycles', 'edgeCycles', 'connectivity',
  'edgeBoundaryCounts', 'faceAttributes', 'smoothFaces']);
for (const [type, topology, buildsTopology] of [
  ['SUBSURF', 'connectivity', modifier => modifier.levels > 0],
  ['MIRROR', 'edgeCycles', modifier => modifier.axis_x || modifier.axis_y || modifier.axis_z],
]) {
  capabilities.set(type, Object.freeze({
    needs: Object.freeze(['positions', 'faceCycles', topology, 'faceAttributes', 'smoothFaces']),
    preserves: allCapabilities,
    produces: modifier => buildsTopology(modifier) ? surfaceTopology : [],
    displayDrops: Object.freeze(['connectivity', 'edgeCycles']),
    displayInputAllowed: mesh => !mesh.smoothFaces.size && !mesh.customNormals.size,
    keepsEdgeCycles: true,
  }));
}
capabilities.set('UV_WARP', Object.freeze({
  needs: Object.freeze(['positions', 'faceCycles', 'cornerAttributes']),
  needsForInput: (state, modifier) => modifier.vertex_group ? ['vertexAttributes'] : [],
  preserves: allCapabilities,
}));
capabilities.set('UV_PROJECT', Object.freeze({
  needs: Object.freeze(['positions', 'faceCycles']),
  needsForInput: (state, modifier) => modifier.vertex_group ? ['vertexAttributes'] : [],
  preserves: allCapabilities,
}));
capabilities.set('VERTEX_WEIGHT_EDIT', Object.freeze({
  needs: Object.freeze(['positions', 'vertexAttributes']), preserves: allCapabilities,
}));
capabilities.set('VERTEX_WEIGHT_MIX', Object.freeze({
  needs: Object.freeze(['positions', 'vertexAttributes']), preserves: allCapabilities,
}));
capabilities.set('VERTEX_WEIGHT_PROXIMITY', Object.freeze({
  needs: Object.freeze(['positions', 'vertexAttributes']), preserves: allCapabilities,
}));
capabilities.set('TRIANGULATE', Object.freeze({
  needs: Object.freeze(['positions', 'faceCycles', 'faceAttributes', 'smoothFaces']),
  preserves: Object.freeze(['positions', 'faceCycles', 'faceAttributes', 'cornerAttributes',
    'vertexAttributes', 'smoothFaces']),
  produces: Object.freeze(['edgeCycles', 'connectivity', 'edgeBoundaryCounts']),
  displayDrops: Object.freeze(['connectivity', 'edgeBoundaryCounts', 'vertexAttributes', 'cornerAttributes']),
  displayInputAllowed: mesh => !mesh.smoothFaces.size && !mesh.customNormals.size,
  outputState: state => state,
  preservesTopologyOnPosition: (_state, modifier) => ['FIXED', 'FIXED_ALTERNATE'].includes(modifier.quad_method),
  dirtyRegion: (_mesh, _previous, _modifier, dirtyVertices) => new Set(dirtyVertices),
  updatePositions: (input, previous, modifier, dirtyVertices) => {
    if (!['FIXED', 'FIXED_ALTERNATE'].includes(modifier.quad_method)) return null;
    return updateTriangulatePositions(input, previous, dirtyVertices);
  },
}));
capabilities.set('SMOOTH', Object.freeze({
  ...passThrough,
  mutatesInput: true,
  preservesTopologyOnPosition: true,
  dirtyRegion: (mesh, _previous, modifier, dirtyVertices) =>
    growDirtyEdgeRings(mesh, dirtyVertices, modifier.factor && modifier.iterations ? modifier.iterations : 0),
  reuseEvaluationState: transferSmoothEvaluationData,
  cacheStateBytes: smoothEvaluationBytes,
  dropCacheState: clearSmoothEvaluationData,
  updatePositions: (input, previous, modifier, dirtyVertices) =>
    updateSmoothPositions(input, previous, modifier, dirtyVertices),
}));
capabilities.set('WEIGHTED_NORMAL', Object.freeze({
  needs: Object.freeze(['positions', 'faceCycles', 'smoothFaces']),
  needsForInput: state => state.smoothFaces ? ['connectivity'] : [],
  preserves: allCapabilities,
  outputState: state => ({ ...state, customNormals: state.customNormals || state.smoothFaces }),
  preservesTopologyOnPosition: true,
  dirtyRegion: (mesh, _previous, _modifier, dirtyVertices) => growDirtyEdgeRings(mesh, dirtyVertices, 1),
  updatePositions: (input, previous, modifier, dirtyVertices, _context, dirtyRegion) => {
    if (input.smoothFaces.size || input.customNormals.size) return null;
    return { mesh: input, dirtyVertices: dirtyRegion };
  },
}));
capabilities.set('SMOOTH_BY_ANGLE', Object.freeze({
  needs: Object.freeze(['positions', 'faceCycles', 'connectivity']),
  preserves: allCapabilities,
  outputState: state => ({ ...state, smoothFaces: true }),
}));
capabilities.set('SOLIDIFY', Object.freeze({
  needs: Object.freeze(['positions', 'faceCycles', 'edgeBoundaryCounts', 'faceAttributes', 'smoothFaces']),
  needsForInput: (state, modifier) => modifier.vertex_group || modifier.thickness_vertex_group > 0
    ? ['vertexAttributes'] : [],
  preserves: Object.freeze(['vertexAttributes']),
  produces: surfaceTopology,
  displayDrops: Object.freeze(['connectivity', 'edgeBoundaryCounts', 'vertexAttributes']),
  displayInputAllowed: mesh => !mesh.smoothFaces.size && !mesh.customNormals.size,
  outputState: state => ({ ...state, customNormals: false }),
  preservesTopologyOnPosition: true,
  dirtyRegion: (input, previous, _modifier, dirtyVertices) =>
    solidifyDirtyVertices(input, previous?.mesh, dirtyVertices),
  reuseEvaluationState: transferSolidifyEvaluationData,
  cacheStateBytes: solidifyEvaluationBytes,
  dropCacheState: clearSolidifyEvaluationData,
  updatePositions: (input, previous, modifier, dirtyVertices, _context, dirtyRegion) =>
    updateSolidifyPositions(input, previous, modifier, dirtyVertices, dirtyRegion),
}));

const displayRequirements = new Set([
  'positions', 'faceCycles', 'faceAttributes', 'cornerAttributes', 'smoothFaces', 'customNormals',
]);

function requirementsAfterEachStage(mesh, active) {
  const states = [];
  let state = { smoothFaces: Boolean(mesh.smoothFaces.size), customNormals: Boolean(mesh.customNormals.size) };
  for (const modifier of active) {
    states.push(state);
    state = capabilities.get(modifier.type).outputState?.(state, modifier) ?? state;
  }

  const requirements = new Array(active.length);
  let required = new Set(displayRequirements);
  for (let index = active.length - 1; index >= 0; index--) {
    const modifier = active[index];
    const declaration = capabilities.get(modifier.type);
    requirements[index] = new Set(required);
    const needs = new Set([...declaration.needs, ...(declaration.needsForInput?.(states[index], modifier) ?? [])]);
    const generated = new Set(typeof declaration.produces === 'function'
      ? declaration.produces(modifier) : declaration.produces ?? []);
    const before = new Set(needs);
    for (const capability of required) {
      if (!generated.has(capability) && declaration.preserves?.includes(capability)) before.add(capability);
    }
    required = before;
  }
  return requirements;
}

let nextMeshVersion = 1;
const meshVersions = new WeakMap();
const meshTopologyFields = new Set(['verts', 'edges', 'faces', 'nextId', 'indexMap', 'vertexEdges',
  'edgeFaces', 'edgeIds', 'displayEdgeCounts']);
function versionOf(mesh) {
  let version = meshVersions.get(mesh);
  if (!version) { version = nextMeshVersion++; meshVersions.set(mesh, version); }
  return version;
}

function reuseMeshTopology(previous, evaluated) {
  for (const [id, point] of evaluated.verts) previous.verts.get(id)?.set(point);
  for (const key of Object.keys(evaluated)) if (!meshTopologyFields.has(key)) previous[key] = evaluated[key];
  return previous;
}

function estimateMeshBytes(mesh) {
  // Estimate from element counts, using edge incidence for average face corners.
  // This keeps budget accounting cheap on large meshes while charging display-only
  // face cycles even when their edge maps have been omitted.
  const faceCorners = mesh.edges.size ? mesh.edges.size * 2
    : mesh.displayEdgeCounts ? mesh.displayEdgeCounts.size * 2 : mesh.faces.size * 8;
  let bytes = 1024 + mesh.verts.size * 64 + mesh.edges.size * 72 + mesh.faces.size * 64 + faceCorners * 8;
  bytes += mesh.vertexGroups.length * 64 + mesh.vertexWeights.size * 48;
  bytes += mesh.materialIndices.size * 40 + mesh.smoothFaces.size * 32;
  bytes += mesh.customNormals.size * 128 + mesh.uvSelection.size * 32 + mesh.uvPins.size * 24;
  for (const layer of mesh.uvLayers.values()) bytes += layer.size * 256;
  for (const attribute of mesh.colorAttributes.values()) {
    bytes += (attribute.data?.size ?? 0) * (attribute.domain === 'CORNER' ? 256 : 80);
  }
  bytes += mesh.seams.size * 24 + mesh.sharpEdges.size * 24;
  if (mesh.displayEdgeCounts) bytes += mesh.displayEdgeCounts.size * 40;
  return Math.ceil(bytes);
}

/** A bounded, least-recently-used cache of modifier stage outputs. */
export class ModifierEvaluationCache {
  constructor(budgetBytes = Infinity) {
    this.budgetBytes = Number.isFinite(budgetBytes) ? Math.max(0, budgetBytes) : Infinity;
    this.memoryBytes = 0;
    this.entries = new Map();
    this.auxiliaryBytes = new Map();
    this.clock = 0;
    this.nextVersion = 1;
    this.nextTopologyVersion = 1;
  }

  _slot(namespace, index) { return JSON.stringify([namespace, index]); }

  get(namespace, index, key, finalStage = false) {
    const entry = this.entries.get(this._slot(namespace, index));
    if (!entry || entry.key !== key) return null;
    entry.used = ++this.clock;
    entry.finalStage = finalStage;
    return entry;
  }

  getPrevious(namespace, index, family, finalStage = false) {
    const entry = this.entries.get(this._slot(namespace, index));
    if (!entry || entry.family !== family) return null;
    entry.used = ++this.clock;
    entry.finalStage = finalStage;
    return entry;
  }

  setAuxiliaryBytes(namespace, bytes) {
    const next = Math.max(0, Math.ceil(bytes));
    const current = this.auxiliaryBytes.get(namespace) ?? 0;
    const total = this.memoryBytes - current + next;
    if (total > this.budgetBytes) return false;
    if (next) this.auxiliaryBytes.set(namespace, next);
    else this.auxiliaryBytes.delete(namespace);
    this.memoryBytes = total;
    return true;
  }

  _remove(slot, { dropState = true } = {}) {
    const entry = this.entries.get(slot);
    if (!entry) return;
    if (dropState && entry.stateBytes) entry.dropCacheState?.(entry.mesh);
    this.entries.delete(slot);
    this.memoryBytes -= entry.bytes;
  }

  set(namespace, index, key, mesh, finalStage = false, family = key, previous = null,
    preservesTopology = false, stateBytes = 0, dropCacheState = null) {
    const slot = this._slot(namespace, index);
    const current = this.entries.get(slot);
    if (current) this._remove(slot, { dropState: current.mesh !== mesh });
    if (this.budgetBytes === 0) {
      dropCacheState?.(mesh);
      return null;
    }
    const bytes = estimateMeshBytes(mesh) + Math.max(0, stateBytes);
    if (!bytes || bytes > this.budgetBytes) {
      dropCacheState?.(mesh);
      return null;
    }
    while (this.memoryBytes + bytes > this.budgetBytes && this.entries.size) {
      let oldestSlot, oldest;
      for (const [candidateSlot, entry] of this.entries) {
        if (!oldest || Number(entry.finalStage) > Number(oldest.finalStage) ||
            (entry.finalStage === oldest.finalStage && entry.used < oldest.used)) {
          oldest = entry; oldestSlot = candidateSlot;
        }
      }
      if (finalStage && !oldest.finalStage) {
        dropCacheState?.(mesh);
        return null;
      }
      this._remove(oldestSlot);
    }
    if (this.memoryBytes + bytes > this.budgetBytes) {
      dropCacheState?.(mesh);
      return null;
    }
    const sameTopology = previous?.family === family && preservesTopology;
    const entry = { namespace, key, family, mesh, bytes, stateBytes: Math.max(0, stateBytes),
      dropCacheState, finalStage,
      version: this.nextVersion++,
      topologyVersion: sameTopology ? previous.topologyVersion : this.nextTopologyVersion++,
      positionVersion: this.nextVersion++, used: ++this.clock };
    this.entries.set(slot, entry);
    this.memoryBytes += bytes;
    return entry;
  }

  deleteNamespace(namespace) {
    for (const [slot, entry] of this.entries) if (entry.namespace === namespace) this._remove(slot);
    this.setAuxiliaryBytes(namespace, 0);
    this.memoryBytes = Math.max(0, this.memoryBytes);
  }

  dropIncrementalState() {
    for (const entry of this.entries.values()) {
      if (!entry.stateBytes) continue;
      entry.dropCacheState?.(entry.mesh);
      const bytes = entry.stateBytes;
      entry.stateBytes = 0;
      entry.bytes = Math.max(0, entry.bytes - bytes);
      this.memoryBytes -= bytes;
    }
    this.memoryBytes = Math.max(0, this.memoryBytes);
  }

  clear() {
    for (const slot of [...this.entries.keys()]) this._remove(slot);
    this.auxiliaryBytes.clear();
    this.memoryBytes = 0;
  }
}

export class ModifierStack {
  constructor(base, { evaluationCache = null } = {}) {
    this.base = base;
    this.modifiers = [];
    this.evaluationCache = evaluationCache;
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
    let mesh = hasShapeKeys
      ? evaluateShapeKeys(this.base, { eval_time: context.eval_time ?? this.base.shapeEvalTime })
      : context.consumeBase ? this.base : this.base.copy();
    const requiredAfter = context.displayOnly ? requirementsAfterEachStage(mesh, active) : [];
    let inputTopologyVersion = context.cacheBaseVersion ?? `mesh-${versionOf(this.base)}`;
    let inputPositionVersion = context.cacheBasePositionVersion ?? '0';
    let dirtyVertices = context.changedVertices ?? null;
    let displayAttributesChanged = false;
    const evaluationCache = context.evaluationCache ?? this.evaluationCache;
    const cacheNamespace = context.cacheNamespace ?? 'stack';
    for (let index = 0; index < active.length; index++) {
      const modifier = active[index];
      const declaration = capabilities.get(modifier.type);
      const required = requiredAfter[index];
      const dropCapabilities = context.displayOnly && declaration.displayInputAllowed?.(mesh, modifier, context)
        ? (declaration.displayDrops ?? []).filter(capability => !required.has(capability) &&
          (capability !== 'connectivity' || !required.has(declaration.keepsEdgeCycles ? 'edgeBoundaryCounts' : 'edgeCycles'))) : [];
      let displayConnectivity = 'full';
      if (declaration.keepsEdgeCycles && dropCapabilities.includes('connectivity')) {
        displayConnectivity = dropCapabilities.includes('edgeCycles') ? 'faces' : 'edges';
      }
      const modifierContext = { ...context, dropCapabilities,
        displayConnectivity,
        consumeBase: Boolean(context.consumeBase && (index === 0 || !declaration.mutatesInput) &&
          !(evaluationCache && declaration.mutatesInput)) };
      const settingsKey = context.modifierCacheToken?.(modifier) ?? JSON.stringify(modifier);
      const family = [inputTopologyVersion, context.cacheScope ?? '', context.frame ?? 1, settingsKey,
        context.displayOnly ? 1 : 0, dropCapabilities.join(',')].join('|');
      const cacheKey = [inputTopologyVersion, inputPositionVersion, context.cacheScope ?? '', context.frame ?? 1, settingsKey,
        context.displayOnly ? 1 : 0, dropCapabilities.join(',')].join('|');
      const cached = evaluationCache?.get(cacheNamespace, index, cacheKey, index === active.length - 1);
      if (cached) {
        mesh = cached.mesh;
        inputTopologyVersion = `stage-${cached.topologyVersion}`;
        inputPositionVersion = `stage-${cached.positionVersion}`;
        dirtyVertices = null;
        continue;
      }

      const previous = dirtyVertices?.size ? evaluationCache?.getPrevious(cacheNamespace, index, family,
        index === active.length - 1) : null;
      modifierContext.retainIncrementalState ||= Boolean(previous && dirtyVertices?.size);
      const dirtyRegion = previous && declaration.updatePositions
        ? declaration.dirtyRegion?.(mesh, previous, modifier, dirtyVertices) : null;
      let updated = previous && declaration.updatePositions && incrementalRegionIsSmall(mesh, dirtyRegion)
        ? declaration.updatePositions(mesh, previous.mesh, modifier, dirtyVertices, modifierContext, dirtyRegion) : null;
      let preservesTopology = typeof declaration.preservesTopologyOnPosition === 'function'
        ? declaration.preservesTopologyOnPosition({ smoothFaces: Boolean(mesh.smoothFaces.size),
          customNormals: Boolean(mesh.customNormals.size) }, modifier)
        : Boolean(declaration.preservesTopologyOnPosition);
      if (updated) {
        mesh = updated.mesh;
        dirtyVertices = updated.dirtyVertices ?? null;
      } else {
        const evaluated = types.get(modifier.type).evaluate(mesh, modifier, context.frame ?? 1, modifierContext,
          index === active.length - 1);
        if (previous && preservesTopology && evaluated.verts.size === previous.mesh.verts.size) {
          mesh = reuseMeshTopology(previous.mesh, evaluated);
          declaration.reuseEvaluationState?.(evaluated, mesh);
          dirtyVertices = new Set(mesh.verts.keys());
          displayAttributesChanged = true;
        } else {
          mesh = evaluated;
          if (previous && preservesTopology) preservesTopology = false;
          dirtyVertices = null;
        }
      }
      const stored = evaluationCache?.set(cacheNamespace, index, cacheKey, mesh, index === active.length - 1,
        family, previous, preservesTopology, declaration.cacheStateBytes?.(mesh) ?? 0,
        declaration.dropCacheState);
      inputTopologyVersion = stored ? `stage-${stored.topologyVersion}` : `stage-${versionOf(mesh)}`;
      inputPositionVersion = stored ? `stage-${stored.positionVersion}` : `position-${cacheKey}`;
    }
    context.onPositionUpdate?.({ dirtyVertices, topologyVersion: inputTopologyVersion, displayAttributesChanged });
    return mesh;
  }
}
