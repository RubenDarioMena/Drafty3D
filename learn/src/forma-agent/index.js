// Agent layer over Forma (docs/learn/PLAN_AGENTES_FORMA.md). Imports Forma only
// through learn/src/forma/index.js, like the UI.
export { diagnose, diagnoseEngine, formatDiagnosis, formatNumber, objectMatrix } from './diagnose.js';
export { buildTriangleBVH, closestPointToPoint, intersectTriangles, traverseTrianglePairs } from './bvh.js';
export { clearance, contactGraph, formatClearance } from './clearance.js';
export { section, formatSection } from './section.js';
export { lint, formatLint } from './lint.js';
