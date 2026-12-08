// Keypad preview only: + − × ÷ and parentheses over parameter values. The engine has the final say
// (its expression language is richer); a preview that fails here is still sent to it.
export function evalExpr(src, vars) {
  const s = String(src).trim();
  if (!s) throw Error('Vacío');
  let i = 0;
  const ws = () => { while (s[i] === ' ') i++; };
  const peek = () => { ws(); return s[i]; };
  function num() {
    ws(); const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (m) { i += m[0].length; ws(); if (s.slice(i, i + 2) === 'mm') i += 2; return parseFloat(m[0]); }
    const id = /^[A-Za-z_]\w*/.exec(s.slice(i));
    if (id) { i += id[0].length; if (!(id[0] in vars)) throw Error(`«${id[0]}» no existe`); return vars[id[0]]; }
    if (peek() === '(') { i++; const v = add(); if (peek() !== ')') throw Error('Falta «)»'); i++; return v; }
    if (peek() === '-') { i++; return -num(); }
    throw Error('Expresión incompleta');
  }
  function mul() { let v = num(); for (;;) { const c = peek(); if (c === '*' || c === '×') { i++; v *= num(); } else if (c === '/' || c === '÷') { i++; const d = num(); if (!d) throw Error('División por cero'); v /= d; } else return v; } }
  function add() { let v = mul(); for (;;) { const c = peek(); if (c === '+') { i++; v += mul(); } else if (c === '-' || c === '−') { i++; v -= mul(); } else return v; } }
  const v = add(); ws();
  if (i < s.length) throw Error('Sobra «' + s.slice(i) + '»');
  if (!isFinite(v)) throw Error('Valor no válido');
  return v;
}
export const fmt = n => { const r = Math.round(n * 100) / 100; return (Object.is(r, -0) ? 0 : r).toString(); };
