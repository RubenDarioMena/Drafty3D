// Agent layer over Forma (docs/learn/PLAN_AGENTES_FORMA.md). Imports Forma only
// through learn/src/forma/index.js, like the UI.
export { diagnose, diagnoseEngine, formatDiagnosis, formatNumber, objectMatrix } from './diagnose.js';
export { evaluateSelector, FormaSelectError, parseSelector, select } from './select/index.js';
