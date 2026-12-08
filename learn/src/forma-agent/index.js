// Agent layer over Forma (docs/learn/PLAN_AGENTES_FORMA.md). Imports Forma only
// through learn/src/forma/index.js, like the UI.
export { diagnose, diagnoseEngine, formatDiagnosis, formatNumber, objectMatrix } from './diagnose.js';
export { buildTriangleBVH, closestPointToPoint, intersectTriangles, traverseTrianglePairs } from './bvh.js';
export { clearance, contactGraph, formatClearance } from './clearance.js';
export { evaluateSelector, FormaSelectError, parseSelector, select, tag } from './select/index.js';
export { parseScript } from './script/parser.js';
export { compileStatement } from './script/compile.js';
export { evaluateScript, runScript } from './script/run.js';
export { FormaScriptFailure } from './script/checks.js';
export { formatResult } from './script/result.js';
export { createSession } from './session.js';
export { spec } from './script/spec.js';
export { evaluateExpression, resolveArgs } from './script/evaluate.js';
export { FormaScriptError } from './script/errors.js';
export { scriptVerbs } from './script/verbs.js';
export { section, formatSection } from './section.js';
export { lint, formatLint } from './lint.js';
