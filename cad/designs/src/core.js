/* ===== Shared CAD core: document, evaluation, viewport, gestures, shared UI pieces ===== */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = n => (Math.abs(n - Math.round(n)) < 1e-6 ? String(Math.round(n)) : (Math.round(n * 100) / 100).toString());

/* ---------- expressions ---------- */
function tokenize(src) {
  const s = String(src).replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  const out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) { let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++; const n = parseFloat(s.slice(i, j)); if (isNaN(n)) throw Error('Bad number'); out.push({ t: 'n', v: n }); i = j; continue; }
    if (/[A-Za-z_]/.test(c)) { let j = i; while (j < s.length && /[A-Za-z_0-9]/.test(s[j])) j++; out.push({ t: 'id', v: s.slice(i, j) }); i = j; continue; }
    if ('+-*/()'.includes(c)) { out.push({ t: c }); i++; continue; }
    throw Error('Unexpected "' + c + '"');
  }
  return out;
}
const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 };
function evalExpr(src, resolve) {
  const tk = tokenize(src); let p = 0;
  if (!tk.length) throw Error('Empty value');
  const peek = () => tk[p], eat = t => { if (tk[p] && tk[p].t === t) { p++; return true; } return false; };
  function expr() { let v = term(); for (;;) { if (eat('+')) v += term(); else if (eat('-')) v -= term(); else return v; } }
  function term() { let v = fac(); for (;;) { if (eat('*')) v *= fac(); else if (eat('/')) { const d = fac(); if (d === 0) throw Error('Division by zero'); v /= d; } else return v; } }
  function fac() {
    if (eat('-')) return -fac(); if (eat('+')) return fac();
    const t = peek(); if (!t) throw Error('Incomplete');
    if (t.t === 'n') { p++; const u = peek(); if (u && u.t === 'id' && UNITS[u.v]) { p++; return t.v * UNITS[u.v]; } return t.v; }
    if (t.t === 'id') { p++; return resolve(t.v); }
    if (eat('(')) { const v = expr(); if (!eat(')')) throw Error('Missing )'); return v; }
    throw Error('Unexpected ' + t.t);
  }
  const v = expr(); if (p < tk.length) throw Error('Unexpected ' + (tk[p].v || tk[p].t));
  if (!isFinite(v)) throw Error('Not a number');
  return v;
}
function paramValues(params, overrides = {}) {
  const map = {}; params.forEach(q => map[q.name] = q.expr); Object.assign(map, overrides);
  const val = {}, err = {}, busy = {};
  function res(n) {
    if (n in val) return val[n];
    if (!(n in map)) throw Error('Unknown "' + n + '"');
    if (busy[n]) throw Error('Circular: ' + n);
    busy[n] = 1; try { val[n] = evalExpr(map[n], res); } finally { busy[n] = 0; }
    return val[n];
  }
  Object.keys(map).forEach(n => { try { res(n); } catch (e) { err[n] = e.message; } });
  return { val, err, res };
}

/* ---------- document ---------- */
const PNAME = { w: 'W', h: 'L', dist: 'T', r: 'R', chamfer: 'C', d: 'D', cd: 'Ø' };
function emptyDoc() { return { params: [], features: [], marker: null, n: {} }; }
function sampleDoc() {
  return {
    params: [{ name: 'W', expr: '60' }, { name: 'L', expr: '40' }, { name: 'T', expr: '10' }, { name: 'R', expr: '3' }, { name: 'D', expr: '5' }],
    features: [
      { id: 'Sketch1', type: 'sketch', plane: 'XY', shapes: [{ k: 'rect', cx: 0, cy: 0, w: 'W', h: 'L' }] },
      { id: 'Extrude1', type: 'extrude', sketch: 'Sketch1', dist: 'T', op: 'new', dir: 'one' },
      { id: 'Fillet1', type: 'fillet', body: 'Extrude1', corners: [0, 1, 2, 3], r: 'R' },
      { id: 'Hole1', type: 'hole', body: 'Extrude1', u: 0, v: 0, d: 'D', depth: 'through' }
    ], marker: null, n: { Sketch: 1, Extrude: 1, Fillet: 1, Hole: 1 }
  };
}
const TYPE_LABEL = { sketch: 'Sketch', extrude: 'Extrude', fillet: 'Fillet', chamfer: 'Chamfer', hole: 'Hole' };
function nextId(doc, type) { const b = TYPE_LABEL[type]; doc.n[b] = (doc.n[b] || 0) + 1; return b + doc.n[b]; }
function freeParam(doc, base, extra = []) {
  const taken = new Set(doc.params.map(p => p.name).concat(extra));
  if (!taken.has(base)) return base; let i = 2; while (taken.has(base + i)) i++; return base + i;
}
function getParam(doc, n) { return doc.params.find(p => p.name === n); }
function setParam(doc, n, expr) { const p = getParam(doc, n); if (p) p.expr = expr; else doc.params.push({ name: n, expr }); }

/* ---------- evaluation ---------- */
function evaluate(doc, draft) {
  const feats = doc.features.slice();
  let marker = doc.marker == null ? feats.length : doc.marker;
  if (draft && draft.feature) {
    const i = draft.replaceId ? feats.findIndex(f => f.id === draft.replaceId) : -1;
    if (i >= 0) feats[i] = draft.feature; else { feats.splice(marker, 0, draft.feature); marker++; }
  }
  const pv = paramValues(doc.params, draft ? draft.params : {});
  const num = (e, what) => { try { return evalExpr(e, pv.res); } catch (x) { throw Error(what + ': ' + x.message); } };
  const out = { bodies: [], sketches: {}, errors: {}, pv, active: {}, consumed: {}, feats, marker };
  feats.forEach((f, i) => {
    const on = i < marker && !f.suppressed; out.active[f.id] = on; if (!on) return;
    try {
      if (f.type === 'sketch') {
        let z = 0;
        if (f.plane && f.plane.face) { const b = out.bodies.find(b => b.id === f.plane.body); if (!b) throw Error('Face is gone'); z = b.z1; }
        out.sketches[f.id] = {
          id: f.id, z, plane: f.plane, shapes: f.shapes.map(s => s.k === 'rect'
            ? { k: 'rect', cx: s.cx, cy: s.cy, w: num(s.w, 'Width'), h: num(s.h, 'Length'), we: s.w, he: s.h }
            : { k: 'circle', cx: s.cx, cy: s.cy, d: num(s.d, 'Diameter'), de: s.d })
        };
        out.sketches[f.id].shapes.forEach(s => { if ((s.w !== undefined && s.w <= 0) || (s.h !== undefined && s.h <= 0) || (s.d !== undefined && s.d <= 0)) throw Error('Size must be > 0'); });
      } else if (f.type === 'extrude') {
        const sk = out.sketches[f.sketch]; if (!sk) throw Error('Sketch missing'); out.consumed[f.sketch] = 1;
        if (!sk.shapes.length) throw Error('Sketch is empty');
        const d = num(f.dist, 'Distance'); if (d <= 0) throw Error('Distance must be > 0');
        sk.shapes.forEach((s, j) => {
          if (f.op === 'cut') {
            const host = out.bodies.find(b => Math.abs(b.z1 - sk.z) < 1e-6 && inside(b.prof, s.cx, s.cy));
            if (!host) throw Error('Nothing to cut');
            if (s.k !== 'circle') throw Error('Prototype cuts circles only');
            host.holes.push({ cx: s.cx, cy: s.cy, r: s.d / 2, depth: d, by: f.id });
            return;
          }
          const z0 = f.dir === 'sym' ? sk.z - d / 2 : sk.z, z1 = f.dir === 'sym' ? sk.z + d / 2 : sk.z + d;
          const prof = s.k === 'rect' ? { k: 'rect', cx: s.cx, cy: s.cy, w: s.w, h: s.h, corners: [0, 1, 2, 3].map(() => ({ t: 'sharp', r: 0 })) } : { k: 'circle', cx: s.cx, cy: s.cy, r: s.d / 2 };
          out.bodies.push({ id: j ? f.id + '.' + j : f.id, feat: f.id, name: 'Body' + (out.bodies.length + 1), prof, z0, z1, holes: [] });
        });
      } else if (f.type === 'fillet' || f.type === 'chamfer') {
        const b = out.bodies.find(b => b.id === f.body); if (!b) throw Error('Body missing');
        if (b.prof.k !== 'rect') throw Error('No straight edges here');
        const r = num(f.r, f.type === 'fillet' ? 'Radius' : 'Distance');
        if (r <= 0) throw Error('Must be > 0');
        if (r >= Math.min(b.prof.w, b.prof.h) / 2 - 0.01) throw Error('Too large for the ' + fmt(Math.min(b.prof.w, b.prof.h)) + ' mm side');
        if (!f.corners.length) throw Error('No edges picked');
        f.corners.forEach(c => b.prof.corners[c] = { t: f.type, r });
      } else if (f.type === 'hole') {
        const b = out.bodies.find(b => b.id === f.body); if (!b) throw Error('Face is gone');
        const d = num(f.d, 'Diameter'); if (d <= 0) throw Error('Diameter must be > 0');
        const depth = f.depth === 'through' ? b.z1 - b.z0 : num(f.depth, 'Depth');
        const cx = b.prof.cx + f.u, cy = b.prof.cy + f.v;
        if (!inside(b.prof, cx, cy, d / 2)) throw Error('Hole runs off the face');
        b.holes.push({ cx, cy, r: d / 2, depth: Math.min(depth, b.z1 - b.z0), by: f.id });
      }
    } catch (e) { out.errors[f.id] = e.message; }
  });
  return out;
}
function inside(p, x, y, m = 0) {
  if (p.k === 'circle') return Math.hypot(x - p.cx, y - p.cy) + m <= p.r + 1e-6;
  return Math.abs(x - p.cx) + m <= p.w / 2 + 1e-6 && Math.abs(y - p.cy) + m <= p.h / 2 + 1e-6;
}

/* ---------- geometry ---------- */
const CS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const CA = [Math.PI, 1.5 * Math.PI, 0, 0.5 * Math.PI];
function profPts(p) {
  const pts = [];
  if (p.k === 'circle') { for (let i = 0; i < 48; i++) { const a = i / 48 * 2 * Math.PI; pts.push({ x: p.cx + p.r * Math.cos(a), y: p.cy + p.r * Math.sin(a), soft: 1, c: -1 }); } return pts; }
  p.corners.forEach((c, i) => {
    const [sx, sy] = CS[i], X = p.cx + sx * p.w / 2, Y = p.cy + sy * p.h / 2;
    if (c.t === 'sharp') { pts.push({ x: X, y: Y, c: i }); return; }
    const ox = X - sx * c.r, oy = Y - sy * c.r, n = c.t === 'fillet' ? 8 : 1;
    for (let k = 0; k <= n; k++) { const a = CA[i] + k / n * Math.PI / 2; pts.push({ x: ox + c.r * Math.cos(a), y: oy + c.r * Math.sin(a), c: i, soft: c.t === 'fillet' && k > 0 && k < n ? 1 : 0, arc: 1 }); }
  });
  return pts;
}
function circlePts(cx, cy, r, n = 32) { const a = []; for (let i = 0; i < n; i++) { const t = i / n * 2 * Math.PI; a.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }); } return a; }
/* builds faces (for render+pick) and edges (for pick) of one body */
function bodyMesh(b) {
  const pts = profPts(b.prof), n = pts.length, faces = [], edges = [];
  const holes = b.holes.map(h => ({ h, ring: circlePts(h.cx, h.cy, h.r) }));
  faces.push({ fid: 'top', kind: 'top', n: [0, 0, 1], outer: pts.map(p => [p.x, p.y, b.z1]), holes: holes.map(o => o.ring.map(p => [p.x, p.y, b.z1])), z: b.z1 });
  faces.push({ fid: 'bottom', kind: 'bottom', n: [0, 0, -1], outer: pts.map(p => [p.x, p.y, b.z0]).reverse(), holes: holes.filter(o => o.h.depth >= b.z1 - b.z0 - 1e-6).map(o => o.ring.map(p => [p.x, p.y, b.z0])), z: b.z0 });
  for (let i = 0; i < n; i++) {
    const a = pts[i], c = pts[(i + 1) % n], dx = c.x - a.x, dy = c.y - a.y, L = Math.hypot(dx, dy) || 1;
    let fid;
    if (b.prof.k === 'circle') fid = 'cyl';
    else if (a.c === c.c && a.arc && c.arc) fid = 'round' + a.c;
    else fid = 'side' + (a.c >= 0 ? a.c : 0);
    faces.push({ fid, kind: 'side', n: [dy / L, -dx / L, 0], outer: [[a.x, a.y, b.z0], [c.x, c.y, b.z0], [c.x, c.y, b.z1], [a.x, a.y, b.z1]], side: true });
  }
  holes.forEach((o, hi) => {
    const r = o.ring, z0 = b.z1 - o.h.depth;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], c = r[(i + 1) % r.length], mx = (a.x + c.x) / 2 - o.h.cx, my = (a.y + c.y) / 2 - o.h.cy, L = Math.hypot(mx, my);
      faces.push({ fid: 'hole' + hi, kind: 'hole', n: [-mx / L, -my / L, 0], outer: [[a.x, a.y, z0], [c.x, c.y, z0], [c.x, c.y, b.z1], [a.x, a.y, b.z1]], wall: true });
    }
    if (o.h.depth < b.z1 - b.z0 - 1e-6) faces.push({ fid: 'hfloor' + hi, kind: 'floor', n: [0, 0, 1], outer: r.map(p => [p.x, p.y, z0]), holes: [], wall: true });
  });
  if (b.prof.k === 'rect') {
    const P = b.prof;
    P.corners.forEach((c, i) => {
      const [sx, sy] = CS[i], X = P.cx + sx * P.w / 2, Y = P.cy + sy * P.h / 2;
      if (c.t === 'sharp') edges.push({ eid: 'v' + i, kind: 'v', corner: i, a: [X, Y, b.z0], b: [X, Y, b.z1], adj: ['side' + i, 'side' + ((i + 3) % 4)] });
      // straight top/bottom edges along each side
      const j = (i + 1) % 4, [tx, ty] = CS[j], cj = P.corners[j];
      const ax = X - (c.t === 'sharp' ? 0 : -sx * 0) , ay = Y; void ax; void ay;
      const insetA = c.t === 'sharp' ? 0 : c.r, insetB = cj.t === 'sharp' ? 0 : cj.r;
      const X2 = P.cx + tx * P.w / 2, Y2 = P.cy + ty * P.h / 2, dx = X2 - X, dy = Y2 - Y, L = Math.hypot(dx, dy);
      const A = [X + dx / L * insetA, Y + dy / L * insetA], B = [X2 - dx / L * insetB, Y2 - dy / L * insetB];
      edges.push({ eid: 't' + i, kind: 't', side: i, a: [A[0], A[1], b.z1], b: [B[0], B[1], b.z1], adj: ['top', 'side' + i] });
      edges.push({ eid: 'b' + i, kind: 'b', side: i, a: [A[0], A[1], b.z0], b: [B[0], B[1], b.z0], adj: ['bottom', 'side' + i] });
    });
  }
  return { faces, edges };
}
const FACE_LABEL = f => f === 'top' ? 'Top face' : f === 'bottom' ? 'Bottom face' : f.startsWith('side') ? 'Side face' : f.startsWith('round') ? 'Fillet face' : f === 'cyl' ? 'Cylinder face' : 'Hole wall';
const EDGE_LABEL = k => k === 'v' ? 'Vertical edge' : k === 't' ? 'Top edge' : 'Bottom edge';

/* ---------- app state ---------- */
const S = {
  doc: sampleDoc(), undo: [], redo: [], log: [],
  mode: 'idle', // idle | sketch | op | plane
  sel: [], sk: null, op: null, edit: null, toast: null,
  view: { yaw: -0.62, el: 0.6, s: 4, px: 0, py: 0, cx: 0, cy: 0 }, saved: null, anim: null,
  ui: {}, D: null, design: 'dock', flow: { on: false, taps: 0, done: [], at: [], exported: '' }, ev: null, hover: null
};
function commit(label, fn, calls) {
  S.undo.push({ doc: clone(S.doc), label }); if (S.undo.length > 80) S.undo.shift(); S.redo = [];
  fn(S.doc); (calls || []).forEach(c => logCall(c[0], c[1]));
  refresh();
}
function logCall(id, params) { S.log.unshift({ id, p: params === undefined ? '' : JSON.stringify(params) }); if (S.log.length > 60) S.log.pop(); }
function undo() { if (!S.undo.length) return; const u = S.undo.pop(); S.redo.push({ doc: clone(S.doc), label: u.label }); S.doc = u.doc; afterHistory(); logCall('undo()'); toast('Undid ' + u.label); }
function redo() { if (!S.redo.length) return; const r = S.redo.pop(); S.undo.push({ doc: clone(S.doc), label: r.label }); S.doc = r.doc; afterHistory(); logCall('redo()'); toast('Redid ' + r.label); }
function afterHistory() {
  if (S.mode === 'sketch' && !S.doc.features.find(f => f.id === S.sk.fid)) exitSketch(true);
  if (S.mode === 'op') S.op = null, S.mode = 'idle';
  S.sel = []; refresh();
}
let toastT = 0;
function toast(msg) { S.toast = msg; clearTimeout(toastT); toastT = setTimeout(() => { S.toast = null; renderToast(); }, 2400); renderToast(); }
function renderToast() { let t = $('#toast'); if (!t) return; t.textContent = S.toast || ''; t.classList.toggle('on', !!S.toast); }

/* current evaluation (with op draft) */
function draft() {
  if (S.mode !== 'op' || !S.op) return null;
  const o = S.op, params = {}; Object.keys(o.pmap).forEach(k => params[o.pmap[k]] = o.vals[k]);
  return { feature: opFeature(o), replaceId: o.editId, params };
}
function E() { if (!S.ev) S.ev = evaluate(S.doc, draft()); return S.ev; }
function refresh() { S.ev = null; render(); if (S.mode === 'idle' || S.mode === 'plane') keepInView(); }
function keepInView() {
  const e = E(); if (!e.bodies.length || !canvas.parentElement) return; const B = viewBasis(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  e.bodies.forEach(b => { const p = b.prof, hw = p.k === 'rect' ? p.w / 2 : p.r, hh = p.k === 'rect' ? p.h / 2 : p.r; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => [b.z0, b.z1].forEach(z => { const q = proj([p.cx + sx * hw, p.cy + sy * hh, z], B); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); })); });
  const m = 12, small = (x1 - x0) < VW * 0.25 && (y1 - y0) < VH * 0.2;
  if (x0 < m || y0 < m || x1 > VW - m || y1 > VH - m || small) { const v = Object.assign({}, S.view); fitView(); const to = { s: S.view.s, px: 0, py: 0 }; Object.assign(S.view, v); animView(to); }
}

/* ---------- operations ---------- */
const OPS = {
  extrude: { label: 'Extrude', fields: [{ key: 'dist', label: 'Distance', min: 1, max: 100 }, { key: 'dir', label: 'Direction', seg: [['one', 'One side'], ['sym', 'Symmetric']] }, { key: 'opk', label: 'Result', seg: [['new', 'New body'], ['cut', 'Cut']] }] },
  fillet: { label: 'Fillet', fields: [{ key: 'r', label: 'Radius', min: 0.5, max: 20, step: 0.5 }] },
  chamfer: { label: 'Chamfer', fields: [{ key: 'r', label: 'Distance', min: 0.5, max: 20, step: 0.5 }] },
  hole: { label: 'Hole', fields: [{ key: 'd', label: 'Diameter', min: 1, max: 30, step: 0.5 }, { key: 'depthk', label: 'Depth', seg: [['through', 'Through all'], ['blind', 'Blind 5 mm']] }] }
};
function lastOpenSketch() {
  const e = E(); for (let i = S.doc.features.length - 1; i >= 0; i--) { const f = S.doc.features[i]; if (f.type === 'sketch' && e.active[f.id] && !e.consumed[f.id] && f.shapes.length) return f; }
  return null;
}
function firstBody() { const e = E(); return e.bodies[0]; }
function startOp(type, editId) {
  if (S.mode === 'sketch') finishSketch();
  const d = S.doc, o = { type, editId: editId || null, vals: {}, pmap: {}, sel: [], err: null };
  const ed = editId ? d.features.find(f => f.id === editId) : null;
  const pexpr = n => (getParam(d, n) || {}).expr || n;
  if (type === 'extrude') {
    const sk = ed ? d.features.find(f => f.id === ed.sketch) : lastOpenSketch();
    if (!sk) { toast('Draw a sketch first'); return false; }
    o.sketch = sk.id; o.pmap.dist = ed ? ed.dist : freeParam(d, 'T');
    o.vals.dist = ed ? pexpr(ed.dist) : '10'; o.vals.dir = ed ? ed.dir : 'one'; o.vals.opk = ed ? ed.op : (sk.plane && sk.plane.face && sk.shapes.every(s => s.k === 'circle') ? 'cut' : 'new');
  } else if (type === 'fillet' || type === 'chamfer') {
    const b = ed ? { id: ed.body } : (S.sel[0] && S.sel[0].body ? { id: S.sel[0].body } : firstBody());
    if (!b) { toast('Make a solid first'); return false; }
    o.body = b.id; o.pmap.r = ed ? ed.r : freeParam(d, type === 'fillet' ? 'R' : 'C');
    o.vals.r = ed ? pexpr(ed.r) : (type === 'fillet' ? '3' : '1');
    o.sel = ed ? ed.corners.slice() : S.sel.filter(s => s.t === 'edge' && s.kind === 'v' && s.body === b.id).map(s => s.corner);
    o.badEdges = ed ? 0 : S.sel.filter(s => s.t === 'edge' && s.kind !== 'v').length;
  } else if (type === 'hole') {
    const f0 = S.sel.find(s => s.t === 'face' && s.fid === 'top');
    const b = ed ? { id: ed.body } : (f0 ? { id: f0.body } : firstBody());
    if (!b) { toast('Make a solid first'); return false; }
    const body = E().bodies.find(x => x.id === b.id);
    o.body = b.id; o.pmap.d = ed ? ed.d : freeParam(d, 'D'); o.vals.d = ed ? pexpr(ed.d) : '5';
    o.vals.depthk = ed ? (ed.depth === 'through' ? 'through' : 'blind') : 'through';
    if (ed) { o.u = ed.u; o.v = ed.v; } else if (f0 && body) { snapHole(o, f0.pt[0] - body.prof.cx, f0.pt[1] - body.prof.cy); } else { o.u = 0; o.v = 0; }
  }
  S.op = o; S.mode = 'op'; S.edit = null; S.sel = []; refresh(); return true;
}
function snapHole(o, u, v) { const c = Math.hypot(u, v) < 4; o.u = c ? 0 : Math.round(u * 2) / 2; o.v = c ? 0 : Math.round(v * 2) / 2; o.centered = c; }
function opFeature(o) {
  if (o.type === 'extrude') return { id: o.editId || 'draft', type: 'extrude', sketch: o.sketch, dist: o.pmap.dist, op: o.vals.opk, dir: o.vals.dir };
  if (o.type === 'fillet' || o.type === 'chamfer') return { id: o.editId || 'draft', type: o.type, body: o.body, corners: o.sel.slice(), r: o.pmap.r };
  return { id: o.editId || 'draft', type: 'hole', body: o.body, u: o.u, v: o.v, d: o.pmap.d, depth: o.vals.depthk === 'through' ? 'through' : '5' };
}
function opError() {
  const o = S.op; if (!o) return 'No operation';
  for (const k of Object.keys(o.pmap)) { try { const pv = paramValues(S.doc.params, { [o.pmap[k]]: o.vals[k] }); if (pv.err[o.pmap[k]]) return pv.err[o.pmap[k]]; } catch (e) { return e.message; } }
  if ((o.type === 'fillet' || o.type === 'chamfer') && o.badEdges && !o.sel.length) return 'Prototype rounds vertical edges only';
  if ((o.type === 'fillet' || o.type === 'chamfer') && !o.sel.length) return 'Tap edges on the model';
  const e = E(), id = o.editId || 'draft'; return e.errors[id] || null;
}
function applyOp() {
  const o = S.op, err = opError(); if (err) { toast(err); return; }
  const f = opFeature(o), label = (o.editId ? 'Edit ' : '') + OPS[o.type].label;
  const b = E().bodies.find(x => x.id === o.body);
  commit(label, d => {
    Object.keys(o.pmap).forEach(k => setParam(d, o.pmap[k], o.vals[k]));
    if (o.editId) { const i = d.features.findIndex(x => x.id === o.editId); d.features[i] = Object.assign({}, d.features[i], f, { id: o.editId }); }
    else { f.id = nextId(d, o.type); const at = d.marker == null ? d.features.length : d.marker; d.features.splice(at, 0, f); if (d.marker != null) d.marker++; }
  }, [engineCall(o, f, b)]);
  S.op = null; S.mode = 'idle'; refresh();
}
function engineCall(o, f, b) {
  const nm = o.editId; const pm = o.pmap;
  if (nm) return ['timeline.edit', { feature: nm, set: Object.fromEntries(Object.keys(pm).map(k => [k, pm[k]])) }];
  if (o.type === 'extrude') return ['solid.extrude', { sketch: o.sketch, distance: pm.dist + ' = ' + o.vals.dist, operation: o.vals.opk, direction: o.vals.dir === 'sym' ? 'symmetric' : undefined }];
  if (o.type === 'fillet' || o.type === 'chamfer') {
    const pts = b ? o.sel.map(c => { const [sx, sy] = CS[c]; return [b.prof.cx + sx * b.prof.w / 2, b.prof.cy + sy * b.prof.h / 2, (b.z0 + b.z1) / 2].map(v => +v.toFixed(2)); }) : [];
    return ['solid.' + o.type, { edges: pts, [o.type === 'fillet' ? 'radius' : 'distance']: pm.r + ' = ' + o.vals.r }];
  }
  return ['solid.hole', { position: b ? [b.prof.cx + o.u, b.prof.cy + o.v, b.z1].map(v => +v.toFixed(2)) : [0, 0, 0], diameter: pm.d + ' = ' + o.vals.d, through_all: o.vals.depthk === 'through' || undefined }];
}
function cancelOp() { S.op = null; S.mode = 'idle'; S.edit = null; refresh(); }
function setOpVal(k, v, full) { if (!S.op) return; S.op.vals[k] = String(v); S.ev = null; if (full) render(); else { drawVP(); updateLive(); } }

/* ---------- sketch ---------- */
function newSketch(plane) {
  let pl = plane;
  if (plane === 'face') {
    const f = S.sel.find(s => s.t === 'face' && s.fid === 'top'); if (!f) { S.mode = 'plane'; S.planePick = true; refresh(); toast('Tap a flat top face'); return; }
    pl = { face: 'top', body: f.body };
  }
  if (pl === 'XZ' || pl === 'YZ') { toast('Prototype draws on XY or a top face'); return; }
  let id;
  commit('New sketch', d => { id = nextId(d, 'sketch'); const at = d.marker == null ? d.features.length : d.marker; d.features.splice(at, 0, { id, type: 'sketch', plane: pl, shapes: [] }); if (d.marker != null) d.marker++; },
    [['sketch.create', { plane: pl.face ? { face: [0, 0, 'z'] } : pl }]]);
  S.sk = { fid: id, tool: 'rect', tmp: null }; S.mode = 'sketch'; S.sel = []; S.planePick = false;
  S.saved = Object.assign({}, S.view); animView(sketchView()); refresh();
}
function sketchView() { return { yaw: 0, el: Math.PI / 2, s: Math.min(S.view.s, Math.min(VW, VH * 0.6) * 0.62 / 80), px: 0, py: 0 }; }
function editSketch(id) { if (S.mode === 'op') cancelOp(); S.sk = { fid: id, tool: 'select', tmp: null }; S.mode = 'sketch'; S.saved = Object.assign({}, S.view); animView(sketchView()); refresh(); }
function finishSketch() { if (S.mode !== 'sketch') return; logCall('sketch.finish', {}); exitSketch(); }
function exitSketch(silent) { S.mode = 'idle'; S.sk = null; S.edit = null; if (S.saved) animView(S.saved); S.saved = null; if (!silent) refresh(); }
function curSketchFeat() { return S.sk && S.doc.features.find(f => f.id === S.sk.fid); }
function addShape(shape) {
  const f = curSketchFeat(); if (!f) return;
  const nm = shape.k === 'rect' ? [freeParam(S.doc, 'W'), null] : [freeParam(S.doc, 'D')];
  if (shape.k === 'rect') nm[1] = freeParam(S.doc, 'L', [nm[0]]);
  commit(shape.k === 'rect' ? 'Rectangle' : 'Circle', d => {
    const g = d.features.find(x => x.id === f.id);
    if (shape.k === 'rect') { setParam(d, nm[0], fmt(shape.w)); setParam(d, nm[1], fmt(shape.h)); g.shapes.push({ k: 'rect', cx: shape.cx, cy: shape.cy, w: nm[0], h: nm[1] }); }
    else { setParam(d, nm[0], fmt(shape.d)); g.shapes.push({ k: 'circle', cx: shape.cx, cy: shape.cy, d: nm[0] }); }
  }, [shape.k === 'rect' ? ['sketch.draw.dimensioned', { command: 'sketch.rectangle.two_point', params: { p0: [shape.cx - shape.w / 2, shape.cy - shape.h / 2], p1: [shape.cx + shape.w / 2, shape.cy + shape.h / 2] }, dimensions: { width: nm[0] + ' = ' + fmt(shape.w), height: nm[1] + ' = ' + fmt(shape.h) } }]
    : ['sketch.draw.dimensioned', { command: 'sketch.circle.center', params: { center: [shape.cx, shape.cy] }, dimensions: { diameter: nm[0] + ' = ' + fmt(shape.d) } }]]);
  S.sk.tool = 'select'; S.chain = nm.slice(1).filter(Boolean);
  openEdit({ kind: 'param', name: nm[0] });
}
function setSkTool(t) { if (S.sk) { S.sk.tool = t; S.sk.tmp = null; render(); } }

/* ---------- value editing (keypad) ---------- */
function openEdit(target) {
  let text = '';
  if (target.kind === 'param') text = (getParam(S.doc, target.name) || {}).expr || '';
  if (target.kind === 'op') text = S.op.vals[target.key];
  S.edit = { target, text, fresh: true, err: null }; render();
}
function editLabel() {
  const t = S.edit.target; if (t.kind === 'param') return t.name;
  const f = OPS[S.op.type].fields.find(x => x.key === t.key); return f.label + ' · ' + S.op.pmap[t.key];
}
function keypadPress(k) {
  const e = S.edit; if (!e) return;
  if (k === 'ok') return confirmEdit();
  if (k === 'cancel') { S.edit = null; S.chain = null; render(); return; }
  if (k === 'back') e.text = e.fresh ? '' : e.text.slice(0, -1);
  else if (k === 'clear') e.text = '';
  else { if (e.fresh && k !== 'mm' && /^[0-9.]$|^[A-Za-z]/.test(k)) e.text = ''; e.text += (k === 'mm' ? ' mm' : k); }
  e.fresh = false; validateEdit(); updateKeypad();
}
function validateEdit() {
  const e = S.edit, t = e.target; e.err = null;
  const name = t.kind === 'param' ? t.name : S.op.pmap[t.key];
  const pv = paramValues(S.doc.params, { [name]: e.text });
  if (pv.err[name]) e.err = pv.err[name]; else e.val = pv.val[name];
  if (!e.err && t.kind === 'op') { S.op.vals[t.key] = e.text; S.ev = null; drawVP(); }
}
function confirmEdit() {
  const e = S.edit; validateEdit(); if (e.err) { updateKeypad(); return; }
  const t = e.target; S.edit = null;
  if (t.kind === 'param') {
    const p = getParam(S.doc, t.name), nxt = S.chain && S.chain.length ? S.chain.shift() : null;
    if (!(p && p.expr === e.text)) commit('Set ' + t.name, d => setParam(d, t.name, e.text), [['parameters.change', { name: t.name, expression: e.text }]]);
    if (nxt) openEdit({ kind: 'param', name: nxt }); else render();
  } else { S.op.vals[t.key] = e.text; refresh(); }
}
function keypadHTML(compact) {
  const e = S.edit; if (!e) return '';
  const names = S.doc.params.map(p => p.name).filter(n => !(e.target.kind === 'param' && e.target.name === n));
  const k = (v, l, c = '') => `<button class="key ${c}" data-act="kp" data-arg="${esc(v)}" aria-label="${esc(l || v)}">${l || esc(v)}</button>`;
  return `<div class="keypad ${compact ? 'compact' : ''}" role="dialog" aria-label="Value editor">
  <div class="kp-top"><span class="kp-name">${esc(editLabel())} =</span><output class="kp-text" id="kpText">${esc(e.text) || '&nbsp;'}</output><span class="kp-val" id="kpVal"></span></div>
  <div class="kp-err" id="kpErr"></div>
  <div class="kp-chips">${names.map(n => k(n, n, 'chip')).join('')}${k('mm', 'mm', 'chip')}</div>
  <div class="kp-grid">${['7', '8', '9'].map(x => k(x)).join('')}${k('/', '÷', 'op')}${k('back', ICON.back, 'op')}
  ${['4', '5', '6'].map(x => k(x)).join('')}${k('*', '×', 'op')}${k('(', '(', 'op')}
  ${['1', '2', '3'].map(x => k(x)).join('')}${k('-', '−', 'op')}${k(')', ')', 'op')}
  ${k('cancel', 'Esc', 'op')}${k('0')}${k('.')}${k('+', '+', 'op')}${k('ok', 'OK', 'ok')}</div></div>`;
}
function updateKeypad() {
  const e = S.edit; if (!e) return; const t = $('#kpText'); if (!t) return;
  t.textContent = e.text || ' '; $('#kpErr').textContent = e.err || '';
  $('#kpVal').textContent = !e.err && e.text && !/^[0-9.]+$/.test(e.text) ? '= ' + fmt(e.val) + ' mm' : '';
  t.classList.toggle('bad', !!e.err);
}

/* ---------- selection & hit testing ---------- */
let SCENE = { faces: [], edges: [], handles: [], dims: [] };
function selLabel() {
  if (S.mode === 'op' && S.op && (S.op.type === 'fillet' || S.op.type === 'chamfer')) return S.op.sel.length + ' edge' + (S.op.sel.length === 1 ? '' : 's');
  if (!S.sel.length) return 'Nothing selected';
  if (S.sel.length === 1) return S.sel[0].label;
  const t = S.sel[0].t; return S.sel.length + ' ' + (t === 'edge' ? 'edges' : 'faces');
}
function pick(X, Y) {
  // handles first, then edges near, then faces (topmost drawn)
  for (const h of SCENE.handles) if (Math.hypot(X - h.x, Y - h.y) < 26) return { t: 'handle', h };
  for (const d of SCENE.dims) if (X >= d.x - 6 && X <= d.x + d.w + 6 && Y >= d.y - 8 && Y <= d.y + d.h + 8) return { t: 'dim', d };
  let best = null, bd = 15;
  for (const e of SCENE.edges) { const dd = segDist(X, Y, e.A, e.B); if (dd < bd) { bd = dd; best = e; } }
  if (best) return { t: 'edge', body: best.body, eid: best.eid, kind: best.kind, corner: best.corner, pt: mid3(best.a, best.b), label: EDGE_LABEL(best.kind) };
  for (let i = SCENE.faces.length - 1; i >= 0; i--) {
    const f = SCENE.faces[i]; if (f.wall) continue;
    if (inPoly(X, Y, f.P) && !(f.H || []).some(h => inPoly(X, Y, h))) {
      const pt = rayPlane(X, Y, f.n, f.outer[0]);
      return { t: 'face', body: f.body, fid: f.fid, pt, label: FACE_LABEL(f.fid) };
    }
  }
  return null;
}
const mid3 = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
function segDist(x, y, A, B) { const dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy; let t = L ? ((x - A[0]) * dx + (y - A[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(x - A[0] - t * dx, y - A[1] - t * dy); }
function inPoly(x, y, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; } return c; }
function sameSel(a, b) { return a.t === b.t && a.body === b.body && (a.t === 'edge' ? a.eid === b.eid : a.fid === b.fid); }
function defaultTap(hit, X, Y) {
  if (S.mode === 'sketch') return sketchTap(X, Y, hit);
  if (hit && hit.t === 'dim') { openEdit({ kind: 'param', name: hit.d.param }); return; }
  if (S.mode === 'plane') {
    if (hit && hit.t === 'face' && hit.fid === 'top') { S.sel = [hit]; S.mode = 'idle'; newSketch('face'); }
    else toast('Tap a flat top face');
    return;
  }
  if (S.mode === 'op') {
    const o = S.op;
    if ((o.type === 'fillet' || o.type === 'chamfer') && hit && hit.t === 'edge') {
      if (hit.kind !== 'v') { toast('Prototype rounds vertical edges only'); return; }
      if (hit.body !== o.body) { toast('Pick edges on the same body'); return; }
      const i = o.sel.indexOf(hit.corner); if (i >= 0) o.sel.splice(i, 1); else o.sel.push(hit.corner); o.badEdges = 0; refresh(); return;
    }
    if ((o.type === 'fillet' || o.type === 'chamfer') && hit && hit.t === 'face' && hit.fid.startsWith('round')) {
      const c = +hit.fid.slice(5); if (!o.sel.includes(c)) { o.sel.push(c); refresh(); } return;
    }
    if (o.type === 'hole' && hit && hit.t === 'face') {
      if (hit.fid !== 'top') { toast('Holes go on the top face here'); return; }
      const b = E().bodies.find(x => x.id === hit.body); o.body = hit.body; snapHole(o, hit.pt[0] - b.prof.cx, hit.pt[1] - b.prof.cy); refresh(); return;
    }
    return;
  }
  if (!hit) { if (S.sel.length) { S.sel = []; render(); } return; }
  const i = S.sel.findIndex(s => sameSel(s, hit));
  if (i >= 0) S.sel.splice(i, 1);
  else if (hit.t === 'edge' && S.sel.length && S.sel.every(s => s.t === 'edge')) S.sel.push(hit);
  else S.sel = [hit];
  render();
}
function selectAllVertical() {
  const o = S.op; if (!o) return; const b = E().bodies.find(x => x.id === o.body); if (!b || b.prof.k !== 'rect') return;
  o.sel = [0, 1, 2, 3]; o.badEdges = 0; refresh();
}
function sketchTap(X, Y, hit) {
  const sk = S.sk; if (!sk) return;
  if (hit && hit.t === 'dim') { openEdit({ kind: 'param', name: hit.d.param }); return; }
  if (sk.tool === 'rect' || sk.tool === 'circle') {
    const p = toSketch(X, Y); if (!p) return;
    if (!sk.tmp) { sk.tmp = { a: p, b: p, tap: true }; drawVP(); toast(sk.tool === 'rect' ? 'Tap the opposite corner' : 'Tap a point on the circle'); return; }
    sk.tmp.b = p; finishShape(); return;
  }
}
function snap(v, st = 5) { return Math.round(v / st) * st; }
function toSketch(X, Y) {
  const sk = E().sketches[S.sk.fid]; const z = sk ? sk.z : 0;
  const p = rayPlane(X, Y, [0, 0, 1], [0, 0, z]); if (!p) return null;
  return [snap(p[0]), snap(p[1])];
}
function finishShape() {
  const sk = S.sk, t = sk.tmp; sk.tmp = null; if (!t) return;
  if (sk.tool === 'rect') {
    let w = Math.abs(t.b[0] - t.a[0]), h = Math.abs(t.b[1] - t.a[1]); if (w < 5 || h < 5) { toast('Too small: drag a larger rectangle'); drawVP(); return; }
    let cx = (t.a[0] + t.b[0]) / 2, cy = (t.a[1] + t.b[1]) / 2; if (Math.hypot(cx, cy) < 6) { cx = 0; cy = 0; }
    addShape({ k: 'rect', cx, cy, w, h });
  } else {
    const d = 2 * Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]); if (d < 2) { toast('Too small'); drawVP(); return; }
    let [cx, cy] = t.a; if (Math.hypot(cx, cy) < 4) { cx = 0; cy = 0; }
    addShape({ k: 'circle', cx, cy, d: Math.round(d) });
  }
}

/* ---------- viewport rendering ---------- */
const canvas = document.createElement('canvas'); canvas.id = 'vpc'; canvas.setAttribute('aria-label', '3D viewport: drag to orbit, pinch to zoom, two fingers to pan, tap to select'); canvas.setAttribute('role', 'img');
const ctx = canvas.getContext('2d');
let VW = 300, VH = 300, DPR = 1;
const roVP = new ResizeObserver(() => sizeVP());
function sizeVP() {
  const host = canvas.parentElement; if (!host) return;
  const r = host.getBoundingClientRect(); VW = Math.max(50, r.width); VH = Math.max(50, r.height); DPR = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(VW * DPR); canvas.height = Math.round(VH * DPR); canvas.style.width = VW + 'px'; canvas.style.height = VH + 'px';
  const fresh = !S.view.cx, jump = S.lastVW && Math.abs(VW - S.lastVW) / S.lastVW > 0.3; S.lastVW = VW; S.view.cx = VW / 2; S.view.cy = VH * (S.D && S.D.vpBias != null ? S.D.vpBias : 0.5);
  if (fresh || S.fitPending || jump) fitView(); drawVP();
}
function mountVP(host) { if (!host) return; if (canvas.parentElement !== host) { host.appendChild(canvas); roVP.disconnect(); roVP.observe(host); } sizeVP(); }
function fitView() {
  S.fitPending = false; const e = E(); let ext = 50;
  e.bodies.forEach(b => { const r = b.prof.k === 'rect' ? Math.hypot(b.prof.w, b.prof.h) / 2 + Math.hypot(b.prof.cx, b.prof.cy) : b.prof.r + Math.hypot(b.prof.cx, b.prof.cy); ext = Math.max(ext, r * 2, (b.z1 - b.z0) * 2); });
  S.view.s = Math.min(VW, VH) * 0.62 / ext; S.view.px = 0; S.view.py = 0;
}
function animView(to) {
  const from = Object.assign({}, S.view), t0 = performance.now();
  cancelAnimationFrame(S.anim);
  const step = t => { let k = Math.min(1, (t - t0) / 320); k = 1 - Math.pow(1 - k, 3); for (const key of ['yaw', 'el', 's', 'px', 'py']) if (to[key] != null) S.view[key] = from[key] + (to[key] - from[key]) * k; drawVP(); if (k < 1) S.anim = requestAnimationFrame(step); };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { Object.assign(S.view, to); drawVP(); } else S.anim = requestAnimationFrame(step);
}
function viewBasis() { const v = S.view; return { v, cy: Math.cos(v.yaw), sy: Math.sin(v.yaw), ce: Math.cos(v.el), se: Math.sin(v.el) }; }
function proj(p, B = viewBasis()) {
  const { v, cy, sy, ce, se } = B; const x1 = p[0] * cy - p[1] * sy, y1 = p[0] * sy + p[1] * cy, su = y1 * se + p[2] * ce, d = y1 * ce - p[2] * se;
  return [v.cx + v.px + v.s * x1, v.cy + v.py - v.s * su, d];
}
function unproj(X, Y, d, B = viewBasis()) {
  const { v, cy, sy, ce, se } = B; const sx = (X - v.cx - v.px) / v.s, su = -(Y - v.cy - v.py) / v.s, y1 = su * se + d * ce, z = su * ce - d * se;
  return [sx * cy + y1 * sy, -sx * sy + y1 * cy, z];
}
function rayPlane(X, Y, n, p0) {
  const a = unproj(X, Y, 0), b = unproj(X, Y, 1), dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const den = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]; if (Math.abs(den) < 1e-9) return null;
  const t = ((p0[0] - a[0]) * n[0] + (p0[1] - a[1]) * n[1] + (p0[2] - a[2]) * n[2]) / den;
  return [a[0] + dir[0] * t, a[1] + dir[1] * t, a[2] + dir[2] * t];
}
function depthN(n, B) { const { cy, sy, ce, se } = B; const y1 = n[0] * sy + n[1] * cy; return y1 * ce - n[2] * se; }
function lightN(n, B) { const { cy, sy, ce, se } = B; const x1 = n[0] * cy - n[1] * sy, y1 = n[0] * sy + n[1] * cy, su = y1 * se + n[2] * ce, d = y1 * ce - n[2] * se; return Math.max(0, -0.38 * x1 + 0.62 * su - 0.68 * d); }
function hexRgb(h) { h = h.trim(); if (h.startsWith('rgb')) return h.match(/[\d.]+/g).slice(0, 3).map(Number); if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]; const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function shade(rgb, k) { return `rgb(${rgb.map(c => Math.round(Math.min(255, c * k))).join(',')})`; }
function themeColors() {
  const cs = getComputedStyle(canvas.parentElement || document.body), g = n => cs.getPropertyValue(n).trim() || '#888';
  return { bg: g('--vp-bg'), grid: g('--vp-grid'), body: hexRgb(g('--body')), edge: g('--edge'), acc: g('--acc'), sk: g('--sk'), dim: g('--dim'), ink: g('--vp-ink'), err: g('--err') };
}
function drawVP() {
  if (!canvas.parentElement) return;
  const C = themeColors(), B = viewBasis(), e = E();
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, VW, VH); ctx.fillStyle = C.bg; ctx.fillRect(0, 0, VW, VH);
  SCENE = { faces: [], edges: [], handles: [], dims: [] };
  const sketchMode = S.mode === 'sketch';
  // ground grid on XY
  const gz = sketchMode ? (e.sketches[S.sk.fid] || { z: 0 }).z : 0;
  ctx.lineWidth = 1; const ext = 120, stp = sketchMode ? 5 : 10;
  for (let i = -ext; i <= ext; i += stp) {
    const major = i % 50 === 0; ctx.strokeStyle = C.grid; ctx.globalAlpha = sketchMode ? (major ? 0.9 : i % 10 === 0 ? 0.55 : 0.28) : (major ? 0.7 : 0.35);
    line(proj([i, -ext, gz], B), proj([i, ext, gz], B)); line(proj([-ext, i, gz], B), proj([ext, i, gz], B));
  }
  ctx.globalAlpha = 1;
  // axes
  ctx.lineWidth = 1.5; ctx.strokeStyle = '#d0453a'; ctx.globalAlpha = .7; line(proj([0, 0, gz], B), proj([ext / 3, 0, gz], B)); ctx.strokeStyle = '#2f9a4a'; line(proj([0, 0, gz], B), proj([0, ext / 3, gz], B)); ctx.globalAlpha = 1;
  if (S.mode === 'plane' || (S.D && S.D.showPlane && S.D.showPlane())) { ctx.fillStyle = C.acc; ctx.globalAlpha = .12; poly([[-50, -50, 0], [50, -50, 0], [50, 50, 0], [-50, 50, 0]].map(p => proj(p, B))); ctx.fill(); ctx.globalAlpha = 1; }
  // bodies
  const bodies = e.bodies.map(b => ({ b, m: bodyMesh(b), d: proj([b.prof.cx, b.prof.cy, (b.z0 + b.z1) / 2], B)[2] })).sort((a, b) => b.d - a.d);
  const selF = new Set(S.sel.filter(s => s.t === 'face').map(s => s.body + ':' + s.fid));
  const selE = new Set(S.sel.filter(s => s.t === 'edge').map(s => s.body + ':' + s.eid));
  if (S.mode === 'op' && S.op && (S.op.type === 'fillet' || S.op.type === 'chamfer')) S.op.sel.forEach(c => selE.add(S.op.body + ':v' + c));
  bodies.forEach(({ b, m }) => {
    const vis = m.faces.map(f => ({ f, dn: depthN(f.n, B) })).filter(x => x.f.wall ? x.dn < 0.05 : x.dn < -1e-4);
    const order = vis.map(x => ({ ...x, dd: x.f.outer.reduce((s, p) => s + proj(p, B)[2], 0) / x.f.outer.length }));
    order.sort((a, b2) => (b2.f.wall - a.f.wall) || (b2.f.side ? 0 : 0) || (b2.dd - a.dd));
    const walls = order.filter(x => x.f.wall), planes = order.filter(x => !x.f.wall && !x.f.side), sides = order.filter(x => x.f.side);
    const seq = walls.concat(planes.filter(x => x.f.kind === 'bottom'), sides, planes.filter(x => x.f.kind !== 'bottom'));
    seq.forEach(({ f }) => {
      const P = f.outer.map(p => proj(p, B)), H = (f.holes || []).map(h => h.map(p => proj(p, B)));
      const isSel = selF.has(b.id + ':' + f.fid);
      ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
      H.forEach(h => { h.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); });
      const k = (f.wall ? 0.5 : 0.6) + 0.45 * lightN(f.n, B) * (f.wall ? 0.6 : 1);
      ctx.fillStyle = sketchMode ? shade(C.body, k * 1.02) : shade(C.body, k); if (sketchMode) ctx.globalAlpha = .35;
      ctx.fill('evenodd');
      if (f.side) { ctx.strokeStyle = shade(C.body, k); ctx.lineWidth = 0.8; ctx.stroke(); }
      if (isSel) { ctx.fillStyle = C.acc; ctx.globalAlpha = .45; ctx.fill('evenodd'); ctx.globalAlpha = 1; }
      ctx.globalAlpha = 1;
      if (!f.side) { ctx.strokeStyle = C.edge; ctx.lineWidth = 1.2; ctx.globalAlpha = sketchMode ? .3 : 1; ctx.stroke(); ctx.globalAlpha = 1; }
      if (!f.wall) SCENE.faces.push({ body: b.id, fid: f.fid, P, H, n: f.n, outer: f.outer, wall: f.wall });
    });
    // sharp vertical silhouettes & pickable edges
    const visFid = new Set(vis.map(x => x.f.fid));
    m.edges.forEach(ed => {
      if (!ed.adj.some(a => visFid.has(a))) return;
      const A = proj(ed.a, B), Bp = proj(ed.b, B);
      if (ed.kind === 'v') { ctx.strokeStyle = C.edge; ctx.lineWidth = 1.2; ctx.globalAlpha = sketchMode ? .3 : 1; line(A, Bp); ctx.globalAlpha = 1; }
      if (selE.has(b.id + ':' + ed.eid)) { ctx.strokeStyle = C.acc; ctx.lineWidth = 5; ctx.lineCap = 'round'; line(A, Bp); ctx.lineCap = 'butt'; }
      if (!sketchMode) SCENE.edges.push({ body: b.id, eid: ed.eid, kind: ed.kind, corner: ed.corner, a: ed.a, b: ed.b, A, B: Bp });
    });
    // filleted corners highlighted during fillet op
    if (S.mode === 'op' && S.op && S.op.body === b.id && (S.op.type === 'fillet' || S.op.type === 'chamfer') && b.prof.k === 'rect') {
      S.op.sel.forEach(c => { const c0 = b.prof.corners[c]; if (c0.t === 'sharp') return; const [sx, sy] = CS[c], ox = b.prof.cx + sx * (b.prof.w / 2 - c0.r), oy = b.prof.cy + sy * (b.prof.h / 2 - c0.r), a = CA[c] + Math.PI / 4; const p = [ox + c0.r * Math.cos(a), oy + c0.r * Math.sin(a)]; ctx.strokeStyle = C.acc; ctx.lineWidth = 5; ctx.lineCap = 'round'; line(proj([p[0], p[1], b.z0], B), proj([p[0], p[1], b.z1], B)); ctx.lineCap = 'butt'; });
    }
  });
  // op overlays
  if (S.mode === 'op' && S.op) {
    const o = S.op, b = e.bodies.find(x => x.id === o.body);
    if (o.type === 'hole' && b) { const c = proj([b.prof.cx + o.u, b.prof.cy + o.v, b.z1], B); ctx.strokeStyle = C.acc; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(c[0], c[1], 14, 0, 7); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = C.acc; ctx.beginPath(); ctx.arc(c[0], c[1], 3, 0, 7); ctx.fill(); }
    if (o.type === 'extrude') {
      const sk = e.sketches[o.sketch]; const id = o.editId || 'draft'; const nb = e.bodies.filter(x => x.feat === id);
      if (sk && sk.shapes[0]) {
        const s0 = sk.shapes[0]; const top = nb.length ? nb[0].z1 : sk.z; const base = proj([s0.cx, s0.cy, top], B), tip = proj([s0.cx, s0.cy, top + 14 / S.view.s * 3], B);
        ctx.strokeStyle = C.acc; ctx.lineWidth = 3; line(base, tip); ctx.fillStyle = C.acc; ctx.beginPath(); ctx.arc(tip[0], tip[1], 11, 0, 7); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('↕', tip[0], tip[1] + 1);
        SCENE.handles.push({ x: tip[0], y: tip[1], kind: 'extrude', base: [s0.cx, s0.cy, sk.z] });
      }
    }
  }
  // sketches
  Object.values(e.sketches).forEach(sk => {
    const active = sketchMode && S.sk.fid === sk.id; if (!active && e.consumed[sk.id]) return;
    ctx.strokeStyle = C.sk; ctx.lineWidth = active ? 2.2 : 1.6; ctx.globalAlpha = active ? 1 : .8;
    sk.shapes.forEach(s => { drawShape(s, sk.z, B); });
    ctx.globalAlpha = 1;
    if (active) sk.shapes.forEach(s => drawDims(s, sk.z, B, C, curSketchFeat()));
  });
  if (sketchMode && S.sk.tmp) {
    const t = S.sk.tmp, z = (e.sketches[S.sk.fid] || { z: 0 }).z; ctx.strokeStyle = C.acc; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    if (S.sk.tool === 'rect') drawShape({ k: 'rect', cx: (t.a[0] + t.b[0]) / 2, cy: (t.a[1] + t.b[1]) / 2, w: Math.abs(t.b[0] - t.a[0]), h: Math.abs(t.b[1] - t.a[1]) }, z, B);
    else drawShape({ k: 'circle', cx: t.a[0], cy: t.a[1], d: 2 * Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]) }, z, B);
    ctx.setLineDash([]); const p = proj([t.a[0], t.a[1], z], B); ctx.fillStyle = C.acc; ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 7); ctx.fill();
    const w = Math.abs(t.b[0] - t.a[0]), h = Math.abs(t.b[1] - t.a[1]); const q = proj([t.b[0], t.b[1], z], B);
    label(q[0] + 10, q[1] - 18, S.sk.tool === 'rect' ? fmt(w) + ' × ' + fmt(h) : 'Ø ' + fmt(2 * Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1])), C);
  }
  // view cube-ish axis gizmo
  gizmo(B, C);
  if (S.D && S.D.overlay) S.D.overlay(ctx, B, C);
}
function line(a, b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
function poly(P) { ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); }
function drawShape(s, z, B) {
  if (s.k === 'rect') { poly([[s.cx - s.w / 2, s.cy - s.h / 2], [s.cx + s.w / 2, s.cy - s.h / 2], [s.cx + s.w / 2, s.cy + s.h / 2], [s.cx - s.w / 2, s.cy + s.h / 2]].map(p => proj([p[0], p[1], z], B))); ctx.stroke(); }
  else { poly(circlePts(s.cx, s.cy, s.d / 2, 48).map(p => proj([p.x, p.y, z], B))); ctx.stroke(); }
}
function label(x, y, text, C, hit) {
  ctx.font = '600 13px system-ui, sans-serif'; const w = ctx.measureText(text).width + 16, h = 26;
  x = Math.max(4, Math.min(VW - w - 4, x)); y = Math.max(4, Math.min(VH - h - 4, y));
  ctx.fillStyle = C.bg; ctx.strokeStyle = hit ? C.acc : C.dim; ctx.lineWidth = hit ? 2 : 1; roundRect(x, y, w, h, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = C.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 8, y + h / 2 + 1); return { x, y, w, h };
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function drawDims(s, z, B, C, feat) {
  const raw = feat.shapes[feat.shapes.indexOf(feat.shapes.find(r => r.cx === s.cx && r.cy === s.cy && r.k === s.k))] || {};
  ctx.strokeStyle = C.dim; ctx.lineWidth = 1;
  if (s.k === 'rect') {
    const off = 10 / Math.max(0.6, S.view.s / 4);
    const a = proj([s.cx - s.w / 2, s.cy - s.h / 2 - off, z], B), b = proj([s.cx + s.w / 2, s.cy - s.h / 2 - off, z], B); line(a, b);
    const c = proj([s.cx - s.w / 2 - off, s.cy - s.h / 2, z], B), d = proj([s.cx - s.w / 2 - off, s.cy + s.h / 2, z], B); line(c, d);
    const t1 = raw.w + ' = ' + fmt(s.w), t2 = raw.h + ' = ' + fmt(s.h);
    ctx.font = '600 13px system-ui'; const w1 = ctx.measureText(t1).width + 16, w2 = ctx.measureText(t2).width + 16;
    const L1 = label((a[0] + b[0]) / 2 - w1 / 2, a[1] - 13, t1, C, S.edit && S.edit.target.name === raw.w);
    const L2 = label(c[0] - w2 / 2, (c[1] + d[1]) / 2 - 13, t2, C, S.edit && S.edit.target.name === raw.h);
    SCENE.dims.push(Object.assign(L1, { param: raw.w }), Object.assign(L2, { param: raw.h }));
  } else {
    const a = proj([s.cx + s.d / 2 * 0.7071, s.cy + s.d / 2 * 0.7071, z], B), t = 'Ø ' + raw.d + ' = ' + fmt(s.d);
    SCENE.dims.push(Object.assign(label(a[0] + 6, a[1] - 30, t, C, S.edit && S.edit.target.name === raw.d), { param: raw.d }));
  }
}
function gizmo(B, C) {
  const ox = VW - 40, oy = VH - 40; if (S.D && S.D.noGizmo) return;
  [[1, 0, 0, '#d0453a', 'X'], [0, 1, 0, '#2f9a4a', 'Y'], [0, 0, 1, '#2f6fd0', 'Z']].forEach(([x, y, z, c, t]) => {
    const p = proj([x, y, z], { ...B, v: { ...B.v, cx: 0, cy: 0, px: 0, py: 0, s: 18 } });
    ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + p[0], oy + p[1]); ctx.stroke();
    ctx.fillStyle = c; ctx.font = '700 10px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, ox + p[0] * 1.35, oy + p[1] * 1.35);
  });
}

/* ---------- gestures on the canvas ---------- */
const PTR = new Map(); let G = null;
canvas.addEventListener('pointerdown', ev => {
  canvas.setPointerCapture(ev.pointerId); PTR.set(ev.pointerId, { x: ev.offsetX, y: ev.offsetY });
  if (PTR.size === 1) {
    const hit = pick(ev.offsetX, ev.offsetY);
    G = { kind: 'maybe', x0: ev.offsetX, y0: ev.offsetY, x: ev.offsetX, y: ev.offsetY, t0: performance.now(), hit, btn: ev.button, shift: ev.shiftKey, moved: 0 };
    if (hit && hit.t === 'handle') G.kind = 'handle';
    else if (S.mode === 'sketch' && (S.sk.tool === 'rect' || S.sk.tool === 'circle') && !(hit && hit.t === 'dim') && ev.button === 0) {
      const p = toSketch(ev.offsetX, ev.offsetY);
      if (p) { if (S.sk.tmp && S.sk.tmp.tap) { G.kind = 'sk2'; } else { S.sk.tmp = { a: p, b: p }; G.kind = 'draw'; } }
    }
    clearTimeout(G.lp); G.lp = setTimeout(() => { if (G && G.kind === 'maybe' && G.moved < 8) { G.kind = 'long'; if (S.D && S.D.onLongPress) S.D.onLongPress(G.hit, G.x0, G.y0); } }, 520);
  } else if (PTR.size === 2) {
    const [a, b] = [...PTR.values()]; if (G) { clearTimeout(G.lp); if (G.kind === 'draw' && S.sk) S.sk.tmp = null; }
    G = { kind: 'two', d0: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, s0: S.view.s, px0: S.view.px, py0: S.view.py, t0: performance.now(), moved: 0, n: 2 };
  } else if (G) { G.n = PTR.size; G.kind = 'multi'; }
});
canvas.addEventListener('pointermove', ev => {
  if (!PTR.has(ev.pointerId) || !G) return; PTR.set(ev.pointerId, { x: ev.offsetX, y: ev.offsetY });
  if (G.kind === 'two' && PTR.size >= 2) {
    const [a, b] = [...PTR.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const k = d / G.d0, ns = Math.max(0.3, Math.min(60, G.s0 * k));
    // zoom around the midpoint
    const ax = G.mx - S.view.cx - G.px0, ay = G.my - S.view.cy - G.py0;
    S.view.s = ns; S.view.px = G.px0 + (mx - G.mx) + ax * (1 - ns / G.s0); S.view.py = G.py0 + (my - G.my) + ay * (1 - ns / G.s0);
    G.moved += 1; drawVP(); return;
  }
  const dx = ev.offsetX - G.x, dy = ev.offsetY - G.y; G.x = ev.offsetX; G.y = ev.offsetY; G.moved += Math.abs(dx) + Math.abs(dy);
  if (G.kind === 'draw' || G.kind === 'sk2') { const p = toSketch(ev.offsetX, ev.offsetY); if (p && S.sk.tmp) { S.sk.tmp.b = p; drawVP(); } return; }
  if (G.kind === 'handle') { dragHandle(G.hit.h, ev.offsetX, ev.offsetY); return; }
  if (G.kind === 'maybe' && G.moved > 8) {
    clearTimeout(G.lp);
    G.kind = (G.btn === 2 || G.btn === 1 || G.shift) ? 'pan' : (S.D && S.D.dragKind ? S.D.dragKind(G) : 'orbit');
  }
  if (G.kind === 'orbit') { S.view.yaw -= dx * 0.01; S.view.el = Math.max(-1.45, Math.min(Math.PI / 2, S.view.el + dy * 0.01)); drawVP(); }
  else if (G.kind === 'pan') { S.view.px += dx; S.view.py += dy; drawVP(); }
  else if (G.kind === 'scrub' && S.D && S.D.onScrub) S.D.onScrub(dx, dy);
});
function endPtr(ev) {
  if (!PTR.has(ev.pointerId)) return; PTR.delete(ev.pointerId); if (!G) return; clearTimeout(G.lp);
  const g = G;
  if (g.kind === 'two' || g.kind === 'multi') {
    if (PTR.size === 0) { const quick = performance.now() - g.t0 < 300 && g.moved < 6; if (quick && S.D && S.D.onMultiTap) S.D.onMultiTap(g.n); G = null; }
    return;
  }
  if (PTR.size) return; G = null;
  if (g.kind === 'draw') { const t = S.sk.tmp; if (t && Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]) < 3) { t.tap = true; drawVP(); toast(S.sk.tool === 'rect' ? 'Tap the opposite corner' : 'Tap a point on the circle'); } else finishShape(); return; }
  if (g.kind === 'sk2') { finishShape(); return; }
  if (g.kind === 'handle') { if (S.D && S.D.afterHandle) S.D.afterHandle(); else render(); return; }
  if (g.kind === 'scrub') { if (S.D && S.D.endScrub) S.D.endScrub(); return; }
  if (g.kind === 'maybe' && g.moved < 8) { if (S.D && S.D.onTap && S.D.onTap(g.hit, g.x0, g.y0)) return; defaultTap(g.hit, g.x0, g.y0); }
}
canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('touchend', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
canvas.addEventListener('wheel', ev => { ev.preventDefault(); const k = Math.exp(-ev.deltaY * 0.0015), ns = Math.max(0.3, Math.min(60, S.view.s * k)); const ax = ev.offsetX - S.view.cx - S.view.px, ay = ev.offsetY - S.view.cy - S.view.py; S.view.px += ax * (1 - ns / S.view.s); S.view.py += ay * (1 - ns / S.view.s); S.view.s = ns; drawVP(); }, { passive: false });
function dragHandle(h, X, Y) {
  if (h.kind !== 'extrude' || !S.op) return;
  // project movement onto the screen direction of +Z at the base
  const B = viewBasis(), a = proj(h.base, B), b = proj([h.base[0], h.base[1], h.base[2] + 1], B), ux = b[0] - a[0], uy = b[1] - a[1], L2 = ux * ux + uy * uy;
  if (L2 < 0.05) return; let t = ((X - a[0]) * ux + (Y - a[1]) * uy) / L2 - 14 / S.view.s * 3; t = Math.max(1, Math.round(t));
  setOpVal('dist', String(t));
}

/* ---------- shared HTML pieces ---------- */
const ICON = {};
const ic = (d, sw = 1.8) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
Object.assign(ICON, {
  undo: ic('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  redo: ic('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
  sketch: ic('<path d="M3 21h18"/><path d="M5 17 15.5 6.5a2.1 2.1 0 0 1 3 3L8 20H5z"/>'),
  rect: ic('<rect x="4" y="6" width="16" height="12" rx="1"/>'),
  circle: ic('<circle cx="12" cy="12" r="8"/>'),
  select: ic('<path d="m5 3 14 8-6 2-2 6z"/>'),
  extrude: ic('<path d="M4 16l8 4 8-4"/><path d="M4 16V9l8-4 8 4v7"/><path d="M12 13v7"/><path d="M12 2v6m-2.5-3.5L12 2l2.5 2.5"/>'),
  fillet: ic('<path d="M4 20V10a6 6 0 0 1 6-6h10"/><path d="M4 20h16" opacity=".4"/>'),
  chamfer: ic('<path d="M4 20V9l5-5h11"/>'),
  hole: ic('<ellipse cx="12" cy="9" rx="8" ry="3.5"/><ellipse cx="12" cy="9" rx="3" ry="1.3"/><path d="M4 9v7c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5V9"/>'),
  params: ic('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  history: ic('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>'),
  exportI: ic('<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>'),
  check: ic('<path d="m5 12 5 5 9-10"/>', 2.2),
  x: ic('<path d="M6 6l12 12M18 6 6 18"/>', 2),
  plus: ic('<path d="M12 5v14M5 12h14"/>', 2),
  eye: ic('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: ic('<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.8M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.4-1"/>'),
  edit: ic('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  rollback: ic('<path d="M12 3v18"/><path d="M8 7l4-4 4 4"/>'),
  trash: ic('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  fit: ic('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  search: ic('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
  menu: ic('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  more: ic('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>', 2.4),
  plane: ic('<path d="M3 15 9 7h12l-6 8z"/>'),
  face: ic('<path d="M4 8l8-4 8 4-8 4z"/><path d="M4 8v8l8 4 8-4V8" opacity=".45"/>'),
  back: ic('<path d="M21 6H9l-6 6 6 6h12z"/><path d="m16 10-4 4m0-4 4 4"/>', 1.6),
  doc: ic('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  ruler: ic('<path d="m3 17 14-14 4 4L7 21z"/><path d="m7 13 2 2m1-5 2 2m1-5 2 2"/>'),
  play: ic('<path d="M7 4v16l13-8z"/>'),
  grip: ic('<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>', 3)
});
const FEAT_ICON = { sketch: 'sketch', extrude: 'extrude', fillet: 'fillet', chamfer: 'chamfer', hole: 'hole' };
function featSummary(f) {
  const e = E(), pv = e.pv.val, v = n => pv[n] != null ? fmt(pv[n]) : '?';
  if (f.type === 'sketch') return (f.plane.face ? 'on top face' : 'on ' + f.plane) + ' · ' + f.shapes.map(s => s.k === 'rect' ? v(s.w) + '×' + v(s.h) : 'Ø' + v(s.d)).join(', ');
  if (f.type === 'extrude') return (f.op === 'cut' ? 'cut ' : '') + v(f.dist) + ' mm' + (f.dir === 'sym' ? ' sym' : '');
  if (f.type === 'fillet' || f.type === 'chamfer') return (f.type === 'fillet' ? 'r ' : '') + v(f.r) + ' mm · ' + f.corners.length + ' edges';
  if (f.type === 'hole') return 'Ø' + v(f.d) + (f.depth === 'through' ? ' through' : ' blind');
  return '';
}
function featState(f, i) { const e = E(); const m = S.doc.marker == null ? S.doc.features.length : S.doc.marker; return f.suppressed ? 'suppressed' : i >= m ? 'rolled' : e.errors[f.id] ? 'error' : 'ok'; }
function opFieldsHTML(opt = {}) {
  const o = S.op; if (!o) return ''; const def = OPS[o.type];
  const e = E(); const pv = paramValues(S.doc.params, Object.fromEntries(Object.keys(o.pmap).map(k => [o.pmap[k], o.vals[k]])));
  return def.fields.map(f => {
    if (f.seg) return `<div class="field"><span class="flabel">${f.label}</span><div class="seg" role="group" aria-label="${f.label}">${f.seg.map(([v, l]) => `<button class="${o.vals[f.key] === v ? 'on' : ''}" aria-pressed="${o.vals[f.key] === v}" data-act="opseg" data-arg="${f.key}:${v}">${l}</button>`).join('')}</div></div>`;
    const pn = o.pmap[f.key], val = pv.val[pn], err = pv.err[pn], expr = o.vals[f.key];
    const isExpr = !/^\s*[0-9.]+\s*$/.test(expr);
    return `<div class="field num ${err ? 'bad' : ''}"><label class="flabel" for="sl-${f.key}">${f.label} <span class="pname">${esc(pn)}</span></label>
    <div class="numrow">${opt.noSlider ? '' : `<input type="range" id="sl-${f.key}" min="${f.min}" max="${f.max}" step="${f.step || 1}" value="${val != null ? val : f.min}" data-slider="${f.key}" aria-label="${f.label} slider">`}
    <button class="valbtn" data-act="opedit" data-arg="${f.key}" aria-label="Edit ${f.label}"><span data-val="${f.key}">${esc(isExpr ? expr : fmt(val != null ? val : 0))}</span><small>${isExpr && val != null ? '= ' + fmt(val) : 'mm'}</small></button></div>
    ${err ? `<div class="ferr">${esc(err)}</div>` : ''}</div>`;
  }).join('') + opExtrasHTML() + (opt.noErr ? '' : `<div class="operr" id="opErr">${esc(opError() || '')}</div>`);
}
function opExtrasHTML() {
  const o = S.op;
  if (o.type === 'fillet' || o.type === 'chamfer') return `<div class="field"><span class="flabel">Edges</span><div class="edgeinfo"><span>${o.sel.length} picked: tap edges on the model</span><button class="chipbtn" data-act="allv">All vertical</button></div></div>`;
  if (o.type === 'hole') return `<div class="field"><span class="flabel">Position</span><div class="edgeinfo"><span>${o.centered || (o.u === 0 && o.v === 0) ? 'Centered on face' : 'x ' + fmt(o.u) + ', y ' + fmt(o.v) + ' from centre'}</span><button class="chipbtn" data-act="holectr">Center</button></div></div>`;
  if (o.type === 'extrude') return `<div class="hint">Drag the arrow on the model to pull.</div>`;
  return '';
}
function updateLive() {
  if (!S.op) return; const o = S.op;
  const pv = paramValues(S.doc.params, Object.fromEntries(Object.keys(o.pmap).map(k => [o.pmap[k], o.vals[k]])));
  Object.keys(o.pmap).forEach(k => { const el = document.querySelector(`[data-val="${k}"]`); if (el) { const v = pv.val[o.pmap[k]]; const isExpr = !/^\s*[0-9.]+\s*$/.test(o.vals[k]); el.textContent = isExpr ? o.vals[k] : fmt(v); } const sl = document.querySelector(`[data-slider="${k}"]`); if (sl && document.activeElement !== sl && pv.val[o.pmap[k]] != null) sl.value = pv.val[o.pmap[k]]; });
  const er = $('#opErr'); if (er) er.textContent = opError() || '';
  document.querySelectorAll('[data-act="apply"]').forEach(b => b.disabled = !!opError());
  if (S.D && S.D.live) S.D.live();
}
function timelineHTML(opt = {}) {
  const fs = S.doc.features, m = S.doc.marker == null ? fs.length : S.doc.marker;
  if (!fs.length) return `<p class="empty">No features yet. Start with a sketch.</p>`;
  let h = '<ol class="tl">';
  fs.forEach((f, i) => {
    if (i === m && m < fs.length) h += `<li class="marker" aria-label="Timeline marker">Marker: features below are rolled back <button class="chipbtn" data-act="rollend">Roll to end</button></li>`;
    const st = featState(f, i), open = S.ui.tlOpen === f.id;
    h += `<li class="feat ${st} ${open ? 'open' : ''}"><button class="frow" data-act="tlopen" data-arg="${f.id}" aria-expanded="${open}">${ICON[FEAT_ICON[f.type]]}<span class="fname">${f.id}</span><span class="fsum">${esc(featSummary(f))}</span>${st === 'error' ? `<span class="badge err">Error</span>` : st === 'suppressed' ? '<span class="badge">Off</span>' : st === 'rolled' ? '<span class="badge">Rolled back</span>' : ''}</button>
    ${open ? `<div class="factions">${st === 'error' ? `<p class="ferr">${esc(E().errors[f.id])}</p>` : ''}<button data-act="tledit" data-arg="${f.id}">${ICON.edit}Edit</button><button data-act="tlsup" data-arg="${f.id}">${f.suppressed ? ICON.eye + 'Unsuppress' : ICON.eyeOff + 'Suppress'}</button><button data-act="tlroll" data-arg="${i + 1}">${ICON.rollback}Roll back here</button><button data-act="tldel" data-arg="${f.id}">${ICON.trash}Delete</button></div>` : ''}</li>`;
  });
  return h + '</ol>';
}
function paramsHTML() {
  const pv = E().pv; if (!S.doc.params.length) return '<p class="empty">Dimensions you add become parameters here.</p>';
  return `<table class="ptable"><thead><tr><th>Name</th><th>Expression</th><th class="r">Value</th></tr></thead><tbody>${S.doc.params.map(p => `<tr><td><b>${esc(p.name)}</b></td><td><button class="pexpr" data-act="pedit" data-arg="${esc(p.name)}">${esc(p.expr)}</button></td><td class="r">${pv.err[p.name] ? '<span class="ferr">!</span>' : fmt(pv.val[p.name]) + '&nbsp;mm'}</td></tr>`).join('')}</tbody></table>
  <button class="chipbtn addp" data-act="padd">${ICON.plus}Add parameter</button>`;
}
function exportHTML() {
  const e = E(), tris = e.bodies.reduce((s, b) => s + bodyMesh(b).faces.length * 2, 0);
  return `<div class="export"><p>${e.bodies.length} bod${e.bodies.length === 1 ? 'y' : 'ies'} · ${tris} triangles</p><div class="exrow">
  <button class="exbtn" data-act="export" data-arg="stl"><b>STL</b><span>Mesh for slicers · ~${Math.max(1, Math.round(tris * 50 / 1024))} KB</span></button>
  <button class="exbtn" data-act="export" data-arg="step"><b>STEP</b><span>Exact solid for CAD</span></button></div></div>`;
}
function undoRedoHTML(cls = '') {
  return `<button class="ibtn ${cls}" data-act="undo" ${S.undo.length ? '' : 'disabled'} aria-label="Undo${S.undo.length ? ' ' + esc(S.undo[S.undo.length - 1].label) : ''}">${ICON.undo}</button><button class="ibtn ${cls}" data-act="redo" ${S.redo.length ? '' : 'disabled'} aria-label="Redo">${ICON.redo}</button>`;
}
function sketchToolsHTML(cls = 'tool') {
  const t = S.sk ? S.sk.tool : '';
  return [['rect', 'Rectangle'], ['circle', 'Circle'], ['select', 'Select']].map(([k, l]) => `<button class="${cls} ${t === k ? 'on' : ''}" aria-pressed="${t === k}" data-act="sktool" data-arg="${k}">${ICON[k]}<span>${l}</span></button>`).join('')
    + `<button class="${cls} finish" data-act="skfinish">${ICON.check}<span>Finish</span></button>`;
}
function opsHTML(cls = 'tool') {
  return ['extrude', 'fillet', 'chamfer', 'hole'].map(k => `<button class="${cls}" data-act="op" data-arg="${k}">${ICON[k]}<span>${OPS[k].label}</span></button>`).join('');
}
function planesHTML(cls = 'tool') {
  return [['XY', 'XY plane', 'plane'], ['XZ', 'XZ plane', 'plane'], ['YZ', 'YZ plane', 'plane'], ['face', 'On a face', 'face']].map(([k, l, i]) => `<button class="${cls}" data-act="sketch" data-arg="${k}">${ICON[i]}<span>${l}</span></button>`).join('');
}

/* ---------- actions (event delegation) ---------- */
const ACT = {
  undo, redo,
  sketch: a => newSketch(a), sktool: a => setSkTool(a), skfinish: () => finishSketch(),
  op: a => startOp(a), apply: () => applyOp(), cancel: () => cancelOp(),
  opseg: a => { const [k, v] = a.split(':'); setOpVal(k, v, true); }, opedit: a => openEdit({ kind: 'op', key: a }),
  allv: () => selectAllVertical(), holectr: () => { if (S.op) { S.op.u = 0; S.op.v = 0; S.op.centered = true; refresh(); } },
  kp: a => keypadPress(a), pedit: a => openEdit({ kind: 'param', name: a }),
  padd: () => { const n = freeParam(S.doc, 'P'); commit('Add ' + n, d => d.params.push({ name: n, expr: '10' }), [['parameters.change', { name: n, expression: '10' }]]); openEdit({ kind: 'param', name: n }); },
  tlopen: a => { S.ui.tlOpen = S.ui.tlOpen === a ? null : a; render(); },
  tledit: a => editFeature(a), tlsup: a => suppress(a), tlroll: a => rollTo(+a), tldel: a => delFeature(a), rollend: () => rollTo(null),
  export: a => doExport(a), fit: () => { fitView(); drawVP(); }, design: a => switchDesign(a)
};
function editFeature(id) { const f = S.doc.features.find(x => x.id === id); if (!f) return; if (f.type === 'sketch') return editSketch(id); startOp(f.type, id); }
function suppress(id) { const f = S.doc.features.find(x => x.id === id); commit((f.suppressed ? 'Unsuppress ' : 'Suppress ') + id, d => { const g = d.features.find(x => x.id === id); g.suppressed = !g.suppressed; }, [['timeline.suppress', { feature: id }]]); }
function rollTo(n) { if (n != null && n >= S.doc.features.length) n = null; commit('Roll back', d => d.marker = n, [['timeline.rollback', { position: n == null ? 'end' : n }]]); }
function delFeature(id) {
  const deps = S.doc.features.filter(f => f.sketch === id || f.body === id || (f.plane && f.plane.body === id));
  commit('Delete ' + id, d => { d.features = d.features.filter(f => f.id !== id); if (d.marker != null) d.marker = Math.min(d.marker, d.features.length); }, [['timeline.delete', { feature: id }]]);
  if (deps.length) toast(deps.map(d => d.id).join(', ') + ' now need' + (deps.length === 1 ? 's' : '') + ' a new reference');
}
function doExport(fmt_) {
  const e = E(); if (!e.bodies.length) { toast('Nothing to export yet'); return; }
  logCall('exportBytes', fmt_); S.flow.exported = fmt_; S.lastExport = { fmt: fmt_, at: Date.now() };
  toast('part.' + fmt_ + ' ready · saved to Files (prototype)'); render();
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
  const f = ACT[b.dataset.act] || (S.D && S.D.act && S.D.act[b.dataset.act]);
  if (f) { ev.preventDefault(); f(b.dataset.arg, b, ev); }
});
document.addEventListener('input', ev => {
  const s = ev.target.closest('[data-slider]'); if (s) setOpVal(s.dataset.slider, s.value);
});
document.addEventListener('change', ev => { if (ev.target.closest('[data-slider]')) render(); });
document.addEventListener('keydown', ev => {
  if (S.edit) { const k = ev.key; if (/^[0-9.+\-*/()]$/.test(k)) keypadPress(k); else if (k === 'Backspace') keypadPress('back'); else if (k === 'Enter') keypadPress('ok'); else if (k === 'Escape') keypadPress('cancel'); else if (/^[A-Za-z]$/.test(k)) keypadPress(k); else return; ev.preventDefault(); return; }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); }
});
