const tokenPattern = /[A-Za-z_][A-Za-z0-9_.]*|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|<=|>=|[^\s]/g;
const closer = { '(': ')', '[': ']' };

export function lexScript(text) {
  // Keeping the line breaks also preserves whitespace inside raw selectors.
  const source = text.replace(/\r\n?/g, '\n').replace(/#[^\n]*/g, '');
  const lines = [];
  const open = [];
  let tokens = [];
  let offset = 0;
  const finish = () => {
    const last = tokens.at(-1);
    lines.push({
      line: tokens[0].line,
      tokens: [...tokens, {
        kind: 'end', text: '', line: last.line, col: last.col + last.text.length,
        start: last.end, end: last.end,
      }],
    });
    tokens = [];
  };

  for (const [index, physicalLine] of source.split('\n').entries()) {
    for (const match of physicalLine.matchAll(tokenPattern)) {
      const [text] = match;
      const start = offset + match.index;
      const kind = /^[A-Za-z_]/.test(text) ? 'word' : /^\.?\d/.test(text) ? 'number' : 'symbol';
      tokens.push({ kind, text, line: index + 1, col: match.index + 1, start, end: start + text.length });
      if (Object.hasOwn(closer, text)) open.push(closer[text]);
      else if (text === open.at(-1)) open.pop();
    }
    const last = tokens.at(-1)?.text;
    if (last && !open.length && last !== '|' && last !== ',') finish();
    offset += physicalLine.length + 1;
  }
  if (tokens.length) finish();
  return { source, lines };
}
