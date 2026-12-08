export class FormaScriptError extends Error {
  constructor({ line, col, physicalLine = line }, message, hint = null) {
    super(message);
    this.name = 'FormaScriptError';
    this.line = line;
    this.col = col;
    this.physicalLine = physicalLine;
    this.hint = hint;
  }

  toString() {
    const hint = this.hint ? `; ${this.hint}` : '';
    return `ERR line ${this.line} col ${this.col}: ${this.message}${hint}`;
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
