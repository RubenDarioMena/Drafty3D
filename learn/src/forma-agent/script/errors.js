export class FormaScriptError extends Error {
  constructor({ line, col, physicalLine = line, statement, step, stepIndex, cause }, message, hint = null) {
    super(statement === undefined ? message : `ERR line ${line} \`${statement}\`: ${message}`, { cause });
    this.name = 'FormaScriptError';
    this.line = line;
    this.col = col;
    this.physicalLine = physicalLine;
    this.hint = hint;
    if (statement !== undefined) this.statement = statement;
    if (step !== undefined) this.step = step;
    if (stepIndex !== undefined) this.stepIndex = stepIndex;
  }

  toString() {
    const hint = this.hint ? `; ${this.hint}` : '';
    if (this.statement !== undefined) return this.message + hint;
    const column = this.col === undefined ? '' : ` col ${this.col}`;
    return `ERR line ${this.line}${column}: ${this.message}${hint}`;
  }
}

function editDistance(left, right) {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 0; i < left.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < right.length; j++) {
      next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + Number(left[i] !== right[j])));
    }
    row = next;
  }
  return row.at(-1);
}

export function spellingHint(input, candidates, normalize = value => value) {
  const ranked = candidates.map(candidate => ({
    candidate, distance: editDistance(normalize(input), normalize(candidate)),
  })).sort((a, b) => a.distance - b.distance);
  const best = ranked[0]?.distance;
  if (best === undefined || best > 2) return null;
  const choices = ranked.filter(entry => entry.distance === best).slice(0, 2);
  return `did you mean ${choices.map(({ candidate }) => `'${candidate}'`).join(' or ')}?`;
}
