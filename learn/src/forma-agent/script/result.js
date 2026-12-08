import { FormaCommandError, FormaParameterError } from '../../forma/index.js';
import { formatClearance } from '../clearance.js';
import { formatDiagnosis } from '../diagnose.js';
import { formatLint } from '../lint.js';
import { formatSection } from '../section.js';
import { FormaScriptFailure } from './checks.js';
import { FormaScriptError } from './errors.js';

function findCause(error, type) {
  for (let cause = error; cause; cause = cause.cause) {
    if (cause instanceof type) return cause;
  }
}

export function describeScriptError(engine, error, fallbackLine) {
  if (error instanceof FormaScriptFailure) {
    const { line, message, object, check } = error;
    return { status: 'FAIL', exitCode: 3, line, message, object, ...(check ? { check } : {}) };
  }
  const line = error?.line ?? fallbackLine;
  const message = error instanceof FormaScriptError ? String(error)
    : `ERR line ${line}: ${error?.message ?? String(error)}`;
  const { col, physicalLine, statement, step } = error ?? {};
  if (col !== undefined) return { status: 'ERR', exitCode: 1, line, col, physicalLine, message };

  const result = { status: 'ERR', exitCode: 2, line, message,
    ...(statement ? { statement } : {}), ...(step ? { step } : {}) };
  const parameter = findCause(error, FormaParameterError);
  if (parameter) {
    const { commandId, paramId, reason } = parameter;
    const descriptor = engine.describeCommand(commandId)?.params.find(({ id }) => id === paramId);
    const { hardMin, hardMax } = descriptor ?? {};
    Object.assign(result, { commandId, paramId, reason });
    if (Number.isFinite(hardMin) || Number.isFinite(hardMax)) {
      const min = Number.isFinite(hardMin) ? hardMin : null;
      const max = Number.isFinite(hardMax) ? hardMax : null;
      result.range = { min, max };
      result.message += `; ${paramId} range [${min ?? '-Infinity'}, ${max ?? 'Infinity'}]`;
    } else {
      const allowed = descriptor?.allowedValues ?? descriptor?.enumItems?.map(({ id }) => id);
      if (allowed?.length) {
        result.allowed = allowed;
        result.message += `; ${paramId} accepts ${allowed.join(', ')}`;
      }
    }
  } else {
    const command = findCause(error, FormaCommandError);
    if (command) {
      const { commandId, cause } = command;
      Object.assign(result, { commandId, cause: cause?.message ?? String(cause) });
      if (!commandId || !result.message.includes(commandId)) {
        const caption = statement ? ` \`${statement}\`` : '';
        result.message = `ERR line ${line}${caption}: ${commandId}: ${result.cause}`;
      }
    }
  }
  return result;
}

export function formatQuery({ query, target, other, statement, value, z, error }) {
  if (error !== undefined) return `${statement}: unavailable (${error})`;
  switch (query) {
    case 'measure': return `query measure ${formatDiagnosis(target, value).slice(2)}`;
    case 'clearance': return `query ${formatClearance(target, other, value)}`;
    case 'section': return `query ${formatSection(target, 'z', z, value)}`;
  }
}

/** Format the result shared by the script CLI and MCP. */
export function formatResult(result) {
  const { status, ms, unit, objects, hidden, hiddenCutters = [], checks, queries, lint, error, rev, rolledBackTo,
    changed, unchanged, deleted = [], hiddenObjects = [], sync, warnings = [], outputError } = result;
  const revision = rev === undefined ? '' : ` rev=${rev}`;
  const hiddenCount = hidden ? ` (+${hidden} hidden)` : '';
  const lines = [`${status} ${ms}ms${revision} unit=${unit} objects=${objects.length + hidden}${hiddenCount}`];
  const changedNames = changed && new Set(changed);
  for (const { name, type, diagnosis, error: unreadable } of objects) {
    if (changedNames && !changedNames.has(name)) continue;
    lines.push(diagnosis ? formatDiagnosis(name, diagnosis) : `- ${name}: ${unreadable ?? type}`);
  }
  for (const name of hiddenCutters) lines.push(`- ${name}: hidden cutter`);
  for (const name of hiddenObjects) lines.push(`- ${name}: hidden`);
  for (const name of deleted) lines.push(`- ${name}: deleted`);
  if (unchanged) lines.push(`= ${unchanged} unchanged`);
  const events = [
    ...checks.filter(({ status }) => status === 'PASS').map(({ line, statement }) => ({ line, text: `${statement}: PASS` })),
    ...queries.map(query => ({ line: query.line, text: formatQuery(query) })),
  ];
  if (error) {
    const period = error.message.endsWith('.') ? '' : '.';
    const rollback = rolledBackTo === undefined ? '' : `${period} Rolled back to rev=${rolledBackTo}.`;
    events.push({ line: error.line, text: error.message + rollback });
  }
  events.sort((a, b) => a.line - b.line);
  for (const { text } of events) lines.push(text);
  if (lint.length) lines.push(formatLint(lint));
  for (const warning of warnings) lines.push(`WARN ${warning}`);
  if (outputError) lines.push(`ERR ${outputError}`);
  if (sync) lines.push(sync);
  return lines.join('\n');
}
