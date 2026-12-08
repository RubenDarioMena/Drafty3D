// Illustrative parametric model for the prototype: a base plate built from Sketch1 + Extrude1,
// corner fillets/chamfers, through holes and pockets (as stacked layers), plus bosses extruded
// from user sketches on any of the named planes or planar faces. Not the real kernel.
import * as THREE from 'three';

// ---------------------------------------------------------------- expressions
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
export function resolveParams(params) {
  const vals = {}, errs = {};
  for (const p of params) {
    try { vals[p.n] = evalExpr(p.e, vals); } catch (e) { errs[p.n] = e.message; vals[p.n] = 0; }
  }
  return { vals, errs };
}
export const fmt = n => { const r = Math.round(n * 100) / 100; return (Object.is(r, -0) ? 0 : r).toString(); };

// ---------------------------------------------------------------- document
export function initialDoc() {
  return {
    params: [
      { n: 'W', e: '80', d: 'Ancho' }, { n: 'L', e: '60', d: 'Largo' }, { n: 'T', e: '8', d: 'Espesor' },
      { n: 'R', e: '8', d: 'Radio de esquinas' }, { n: 'D', e: '22', d: 'Ø agujero central' },
      { n: 'd', e: '6', d: 'Ø tornillos' }, { n: 'm', e: '9', d: 'Margen de tornillos' },
    ],
    feats: [
      { id: 'Sketch1', t: 'sketch', plane: 'XY', ents: [{ id: 'e1', t: 'rect', sym: true, px: '0', py: '0', sx: 1, sy: 1, w: 'W', h: 'L', base: true }] },
      { id: 'Extrude1', t: 'extrude', sk: 'Sketch1', ent: 'e1', dist: 'T', op: 'new', dir: 1 },
      { id: 'Fillet1', t: 'fillet', r: 'R', corners: [0, 1, 2, 3] },
      { id: 'Hole1', t: 'hole', d: 'D', x: '0', y: '0' },
      { id: 'Pattern1', t: 'hole', d: 'd', x: 'W/2-m', y: 'L/2-m', pat: 'rect' },
    ],
    n: { Sketch: 1, Extrude: 1, Fillet: 1, Chamfer: 0, Hole: 1, Pattern: 1, Body: 1 },
  };
}
export const FEAT_ICON = { sketch: 'sketch', extrude: 'extrude', fillet: 'fillet', chamfer: 'chamfer', hole: 'hole', pattern: 'patternLinear' };

// ---------------------------------------------------------------- planes
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
export const PLANE_NAME = { XY: 'Plano XY', XZ: 'Plano XZ', YZ: 'Plano YZ', TOP: 'Cara superior', BOTTOM: 'Cara inferior', SIDE_N: 'Cara trasera', SIDE_S: 'Cara frontal', SIDE_E: 'Cara derecha', SIDE_W: 'Cara izquierda' };
export function planeFrame(kind, base) {
  const W = base ? base.W : 0, L = base ? base.L : 0, T = base ? base.T : 0;
  switch (kind) {
    case 'XY': return { o: V3(0, 0, 0), u: V3(1, 0, 0), v: V3(0, 1, 0), n: V3(0, 0, 1) };
    case 'XZ': return { o: V3(0, 0, 0), u: V3(1, 0, 0), v: V3(0, 0, 1), n: V3(0, -1, 0) };
    case 'YZ': return { o: V3(0, 0, 0), u: V3(0, 1, 0), v: V3(0, 0, 1), n: V3(1, 0, 0) };
    case 'TOP': return { o: V3(0, 0, T), u: V3(1, 0, 0), v: V3(0, 1, 0), n: V3(0, 0, 1) };
    case 'BOTTOM': return { o: V3(0, 0, 0), u: V3(1, 0, 0), v: V3(0, -1, 0), n: V3(0, 0, -1) };
    case 'SIDE_S': return { o: V3(0, -L / 2, 0), u: V3(1, 0, 0), v: V3(0, 0, 1), n: V3(0, -1, 0) };
    case 'SIDE_N': return { o: V3(0, L / 2, 0), u: V3(-1, 0, 0), v: V3(0, 0, 1), n: V3(0, 1, 0) };
    case 'SIDE_E': return { o: V3(W / 2, 0, 0), u: V3(0, 1, 0), v: V3(0, 0, 1), n: V3(1, 0, 0) };
    case 'SIDE_W': return { o: V3(-W / 2, 0, 0), u: V3(0, -1, 0), v: V3(0, 0, 1), n: V3(-1, 0, 0) };
  }
  return planeFrame('XY');
}
export function planeMatrix(F) { const m = new THREE.Matrix4(); m.makeBasis(F.u, F.v, F.n); m.setPosition(F.o); return m; }
export const toWorld = (F, a, b, c = 0) => F.o.clone().addScaledVector(F.u, a).addScaledVector(F.v, b).addScaledVector(F.n, c);

// ---------------------------------------------------------------- sketch entities
// rect: pinned corner (px,py) + signs (sx,sy) + w/h, or centred on origin when sym.
export function entGeom(e, vals) {
  const ev = x => evalExpr(x, vals);
  if (e.t === 'rect') {
    const w = Math.abs(ev(e.w)), h = Math.abs(ev(e.h));
    let cx, cy;
    if (e.sym) { cx = 0; cy = 0; } else { cx = ev(e.px) + e.sx * w / 2; cy = ev(e.py) + e.sy * h / 2; }
    const x0 = cx - w / 2, y0 = cy - h / 2;
    return { t: 'rect', cx, cy, w, h, pts: [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]] };
  }
  if (e.t === 'circle') { const d = Math.abs(ev(e.d)); return { t: 'circle', cx: ev(e.cx), cy: ev(e.cy), r: d / 2, d, pts: circlePts(ev(e.cx), ev(e.cy), d / 2, 64) }; }
  if (e.t === 'line') return { t: 'line', a: [ev(e.ax), ev(e.ay)], b: [ev(e.bx), ev(e.by)] };
  if (e.t === 'point') return { t: 'point', p: [ev(e.x), ev(e.y)] };
  return null;
}
export function entDof(e) {
  if (e.fix) return 0;
  if (e.t === 'rect') { if (e.base) return 0; let d = 4 - (e.dw ? 1 : 0) - (e.dh ? 1 : 0); if (e.sym || e.pin) d -= 2; if (e.sq) d -= 1; return Math.max(0, d); }
  if (e.t === 'circle') { let d = 3 - (e.dd ? 1 : 0); if (e.pin) d -= 2; return Math.max(0, d); }
  if (e.t === 'line') { let d = 4 - (e.H || e.V ? 1 : 0) - (e.dl ? 1 : 0) - (e.pinA ? 2 : 0) - (e.pinB ? 2 : 0) - (e.rel ? 1 : 0); return Math.max(0, d); }
  if (e.t === 'point') return e.pin ? 0 : 2;
  return 0;
}
export function circlePts(cx, cy, r, n = 48) { const a = []; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2; a.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); } return a; }
export const isProfile = e => e.t === 'rect' || e.t === 'circle';

// ---------------------------------------------------------------- evaluation
// Corners: 0 SE (+x,-y), 1 NE, 2 NW, 3 SW.
function outlinePts(W, L, corners) {
  const P = [], hx = W / 2, hy = L / 2;
  const C = [[hx, -hy, -Math.PI / 2], [hx, hy, 0], [-hx, hy, Math.PI / 2], [-hx, -hy, Math.PI]];
  const dirs = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
  for (let k = 0; k < 4; k++) {
    const [x, y, a0] = C[k], c = corners[k], [sx, sy] = dirs[k];
    if (!c || c.r <= 1e-6) { P.push([x, y, k, 'sharp']); continue; }
    if (c.type === 'round') {
      const cx = x - sx * c.r, cy = y - sy * c.r, n = 16;
      for (let i = 0; i <= n; i++) { const t = a0 + (Math.PI / 2) * i / n; P.push([cx + c.r * Math.cos(t), cy + c.r * Math.sin(t), k, i === 0 || i === n ? 'tan' : 'arc']); }
    } else {
      // chamfer: from the edge entering the corner to the edge leaving it (CCW)
      const inX = k === 0 || k === 2 ? [x, y - (k === 0 ? -1 : 1) * c.r] : [x - (k === 1 ? 1 : -1) * c.r, y];
      const outX = k === 0 || k === 2 ? [x - (k === 0 ? 1 : -1) * c.r, y] : [x, y - (k === 1 ? 1 : -1) * c.r];
      // CCW order: SE: from bottom edge (going +x) to right edge; NE: right edge to top edge; etc.
      const a = k === 0 ? [x - c.r, y] : k === 1 ? [x, y - c.r] : k === 2 ? [x + c.r, y] : [x, y + c.r];
      const b = k === 0 ? [x, y + c.r] : k === 1 ? [x - c.r, y] : k === 2 ? [x, y - c.r] : [x + c.r, y];
      void inX; void outX;
      P.push([a[0], a[1], k, 'sharp'], [b[0], b[1], k, 'sharp']);
    }
  }
  return P;
}
export function polyArea(pts) { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
function insidePoly(x, y, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; } return c; }

export function evaluate(doc) {
  const { vals, errs: perr } = resolveParams(doc.params);
  const out = { vals, perr, ferr: {}, base: null, cuts: [], bosses: [], sketches: {}, holes: [], corners: [null, null, null, null], cornerFeat: [null, null, null, null], marker: doc.marker };
  const ev = x => evalExpr(x, vals);
  const feats = doc.marker ? doc.feats.slice(0, doc.feats.findIndex(f => f.id === doc.marker) + 1) : doc.feats;
  for (const f of feats) {
    if (f.sup) continue;
    try {
      if (f.t === 'sketch') {
        out.sketches[f.id] = { f, ents: f.ents.map(e => { try { return { e, g: entGeom(e, vals) }; } catch (er) { return { e, g: null, err: er.message }; } }) };
      } else if (f.t === 'extrude') {
        const sk = out.sketches[f.sk]; if (!sk) throw Error('Falta el croquis');
        const it = sk.ents.find(x => x.e.id === f.ent); if (!it || !it.g) throw Error('Perfil no válido');
        const dist = ev(f.dist); if (dist <= 0) throw Error('La distancia debe ser > 0');
        if (f.id === 'Extrude1' || (!out.base && f.op === 'new' && sk.f.plane === 'XY' && it.g.t === 'rect' && it.e.sym)) {
          out.base = { W: it.g.w, L: it.g.h, T: dist, fid: f.id, sk: f.sk };
          continue;
        }
        const plane = sk.f.plane;
        const F = planeFrame(plane, out.base);
        const loop = it.g.pts;
        const dir = f.dir || 1;
        if (f.op === 'cut') {
          if (!out.base) throw Error('No hay cuerpo que cortar');
          if (!(Math.abs(F.n.z) > 0.99)) throw Error('Corte lateral no simulado en el prototipo');
          const world = loop.map(([a, b]) => { const p = toWorld(F, a, b); return [p.x, p.y]; });
          const zdir = F.n.z * dir; // +1 = up
          let z0, z1;
          if (zdir < 0) { z1 = F.o.z; z0 = F.o.z - dist; } else { z0 = F.o.z; z1 = F.o.z + dist; }
          z0 = Math.max(0, z0); z1 = Math.min(out.base.T, z1);
          if (z1 - z0 < 1e-3) throw Error('El corte no toca el cuerpo');
          out.cuts.push({ fid: f.id, loop: world, z0, z1, kind: it.g.t, g: it.g, F, plane });
        } else {
          out.bosses.push({ fid: f.id, loop, F, dist, dir, plane, kind: it.g.t, g: it.g, newBody: f.op === 'new', body: f.body });
        }
      } else if (f.t === 'fillet' || f.t === 'chamfer') {
        if (!out.base) throw Error('No hay cuerpo');
        const r = ev(f.r), lim = Math.min(out.base.W, out.base.L) / 2;
        if (r < 0) throw Error('Radio negativo');
        if (r >= lim) throw Error(`Máximo ${fmt(lim - 0.01)} mm`);
        for (const k of f.corners) { out.corners[k] = { type: f.t === 'fillet' ? 'round' : 'chamfer', r }; out.cornerFeat[k] = f.id; }
      } else if (f.t === 'hole') {
        if (!out.base) throw Error('No hay cuerpo');
        const d = ev(f.d), x = ev(f.x), y = ev(f.y);
        if (d <= 0) throw Error('Ø debe ser > 0');
        const pos = f.pat === 'rect' ? [[x, y], [-x, y], [-x, -y], [x, -y]] : [[x, y]];
        pos.forEach(([px, py], k) => {
          const loop = circlePts(px, py, d / 2, 48);
          out.cuts.push({ fid: f.id, loop, z0: 0, z1: out.base.T, kind: 'circle', g: { cx: px, cy: py, r: d / 2 }, k, hole: true });
          out.holes.push({ fid: f.id, x: px, y: py, d, k });
        });
      }
    } catch (er) { out.ferr[f.id] = er.message; }
  }
  if (out.base) {
    const B = out.base;
    out.outline = outlinePts(B.W, B.L, out.corners);
    const O = out.outline.map(p => [p[0], p[1]]);
    // cuts must stay inside the outline
    out.cuts = out.cuts.filter(c => {
      const ok = c.loop.every(p => insidePoly(p[0], p[1], O)) && c.loop.every(p => Math.hypot(p[0], p[1]) >= 0);
      if (!ok) out.ferr[c.fid] = 'El agujero sale del cuerpo';
      return ok;
    });
    // overlapping cuts break the triangulation: drop later ones
    const kept = [];
    for (const c of out.cuts) {
      const clash = kept.some(k => k.z0 < c.z1 - 1e-6 && c.z0 < k.z1 - 1e-6 && (c.loop.some(p => insidePoly(p[0], p[1], k.loop)) || k.loop.some(p => insidePoly(p[0], p[1], c.loop))));
      if (clash) out.ferr[c.fid] = 'Se solapa con otro agujero'; else kept.push(c);
    }
    out.cuts = kept;
    const lv = new Set([0, B.T]); out.cuts.forEach(c => { lv.add(+c.z0.toFixed(4)); lv.add(+c.z1.toFixed(4)); });
    const levels = [...lv].sort((a, b) => a - b);
    out.layers = [];
    for (let i = 0; i < levels.length - 1; i++) {
      const a = levels[i], b = levels[i + 1];
      out.layers.push({ z0: a, z1: b, holes: out.cuts.filter(c => c.z0 <= a + 1e-6 && c.z1 >= b - 1e-6) });
    }
    const outerA = polyArea(O);
    out.volume = out.layers.reduce((s, l) => s + (outerA - l.holes.reduce((h, c) => h + Math.abs(polyArea(c.loop)), 0)) * (l.z1 - l.z0), 0);
    out.topArea = outerA - out.cuts.filter(c => c.z1 >= B.T - 1e-6).reduce((h, c) => h + Math.abs(polyArea(c.loop)), 0);
  }
  for (const b of out.bosses) out.volume = (out.volume || 0) + Math.abs(polyArea(b.loop)) * b.dist;
  return out;
}

// ---------------------------------------------------------------- three.js
const shapeFrom = (pts, holes = []) => {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  for (const h of holes) { const hp = h.map(p => new THREE.Vector2(p[0], p[1])); if (THREE.ShapeUtils.isClockWise(hp) === false) hp.reverse(); s.holes.push(new THREE.Path(hp)); }
  return s;
};
const ccw = pts => (polyArea(pts) < 0 ? pts.slice().reverse() : pts);
function sharpIdx(loop) {
  const n = loop.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = loop[(i - 1 + n) % n], b = loop[i], c = loop[(i + 1) % n];
    const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]), t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let d = Math.abs(t2 - t1); if (d > Math.PI) d = 2 * Math.PI - d;
    if (d > 0.35) out.push(i);
  }
  return out;
}
export function buildMeshes(E, mats) {
  const group = new THREE.Group(), pick = [], edges = [];
  const pushLoop = (loop, z, M) => { for (let i = 0; i < loop.length; i++) { const a = loop[i], b = loop[(i + 1) % loop.length]; edges.push(tf(M, a[0], a[1], z), tf(M, b[0], b[1], z)); } };
  const tf = (M, x, y, z) => { const v = V3(x, y, z); if (M) v.applyMatrix4(M); return v; };
  if (E.base) {
    const O = ccw(E.outline.map(p => [p[0], p[1]]));
    for (const L of E.layers) {
      const geo = new THREE.ExtrudeGeometry(shapeFrom(O, L.holes.map(c => c.loop)), { depth: L.z1 - L.z0, bevelEnabled: false, curveSegments: 1 });
      geo.translate(0, 0, L.z0);
      const m = new THREE.Mesh(geo, mats.body); m.userData = { body: 'Body1', part: 'base' };
      group.add(m); pick.push(m);
    }
    pushLoop(O, 0); pushLoop(O, E.base.T);
    for (const i of sharpIdx(O)) edges.push(V3(O[i][0], O[i][1], 0), V3(O[i][0], O[i][1], E.base.T));
    for (const c of E.cuts) {
      pushLoop(c.loop, c.z0); pushLoop(c.loop, c.z1);
      for (const i of sharpIdx(c.loop)) edges.push(V3(c.loop[i][0], c.loop[i][1], c.z0), V3(c.loop[i][0], c.loop[i][1], c.z1));
    }
  }
  for (const b of E.bosses) {
    const loop = ccw(b.loop);
    const geo = new THREE.ExtrudeGeometry(shapeFrom(loop), { depth: b.dist, bevelEnabled: false, curveSegments: 1 });
    const M = planeMatrix(b.F); if (b.dir < 0) M.multiply(new THREE.Matrix4().makeTranslation(0, 0, -b.dist));
    geo.applyMatrix4(M);
    const m = new THREE.Mesh(geo, mats.body); m.userData = { body: b.newBody ? b.body : 'Body1', part: 'boss', fid: b.fid };
    group.add(m); pick.push(m);
    pushLoop(loop, 0, M); pushLoop(loop, b.dist, M);
    for (const i of sharpIdx(loop)) edges.push(tf(M, loop[i][0], loop[i][1], 0), tf(M, loop[i][0], loop[i][1], b.dist));
  }
  const eg = new THREE.BufferGeometry().setFromPoints(edges);
  const lines = new THREE.LineSegments(eg, mats.edge); lines.renderOrder = 2;
  group.add(lines);
  return { group, pick, lines };
}

// Faces and edges the user can tap, described analytically so the highlight is exact.
export function classifyHit(E, hit) {
  const p = hit.point, n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  const ud = hit.object.userData;
  if (ud.part === 'boss') {
    const b = E.bosses.find(x => x.fid === ud.fid);
    const along = n.dot(b.F.n) * (b.dir || 1);
    if (Math.abs(along) > 0.9) return { kind: 'face', id: `boss:${b.fid}:${along > 0 ? 'top' : 'base'}`, fid: b.fid, label: along > 0 ? 'Cara de ' + b.fid : 'Base de ' + b.fid, planar: true, normal: n };
    return { kind: 'face', id: `boss:${b.fid}:side`, fid: b.fid, label: 'Lateral de ' + b.fid, planar: b.kind === 'rect', normal: n };
  }
  const B = E.base;
  if (n.z > 0.9) {
    if (Math.abs(p.z - B.T) < 1e-3) return { kind: 'face', id: 'top', label: 'Cara superior', planar: true, plane: 'TOP', normal: n };
    const c = E.cuts.find(c => Math.abs(c.z0 - p.z) < 1e-3); return { kind: 'face', id: 'floor:' + (c ? c.fid : ''), fid: c && c.fid, label: 'Fondo de ' + (c ? c.fid : 'cajeado'), planar: true, normal: n };
  }
  if (n.z < -0.9) {
    if (Math.abs(p.z) < 1e-3) return { kind: 'face', id: 'bottom', label: 'Cara inferior', planar: true, plane: 'BOTTOM', normal: n };
    return { kind: 'face', id: 'ceil', label: 'Techo', planar: true, normal: n };
  }
  for (const c of E.cuts) {
    if (p.z < c.z0 - 1e-3 || p.z > c.z1 + 1e-3) continue;
    if (c.kind === 'circle' || c.hole) { if (Math.abs(Math.hypot(p.x - c.g.cx, p.y - c.g.cy) - c.g.r) < 0.25) return { kind: 'face', id: `hole:${c.fid}:${c.k || 0}`, fid: c.fid, k: c.k || 0, label: c.hole ? 'Agujero Ø' + fmt(c.g.r * 2) : 'Pared de ' + c.fid, cut: c, normal: n }; }
    else if (insidePoly(p.x - n.x * 0.05, p.y - n.y * 0.05, c.loop)) return { kind: 'face', id: `wall:${c.fid}`, fid: c.fid, label: 'Pared de ' + c.fid, cut: c, normal: n };
  }
  const hx = B.W / 2, hy = B.L / 2;
  for (let k = 0; k < 4; k++) {
    const c = E.corners[k]; if (!c || c.r <= 0) continue;
    const sx = k === 0 || k === 1 ? 1 : -1, sy = k === 1 || k === 2 ? 1 : -1;
    if (sx * p.x > hx - c.r - 1e-3 && sy * p.y > hy - c.r - 1e-3 && Math.abs(n.x) > 0.02 && Math.abs(n.y) > 0.02)
      return { kind: 'face', id: 'corner:' + k, k, label: (c.type === 'round' ? 'Redondeo R' : 'Chaflán ') + fmt(c.r), fid: E.cornerFeat[k], normal: n };
  }
  if (n.y < -0.9) return { kind: 'face', id: 'side:S', label: 'Cara frontal', planar: true, plane: 'SIDE_S', normal: n };
  if (n.y > 0.9) return { kind: 'face', id: 'side:N', label: 'Cara trasera', planar: true, plane: 'SIDE_N', normal: n };
  if (n.x > 0.9) return { kind: 'face', id: 'side:E', label: 'Cara derecha', planar: true, plane: 'SIDE_E', normal: n };
  return { kind: 'face', id: 'side:W', label: 'Cara izquierda', planar: true, plane: 'SIDE_W', normal: n };
}

// Edge candidates in world space: vertical corner edges (sharp corners) and the top outline.
export function edgeCandidates(E) {
  const out = [];
  if (!E.base) return out;
  const B = E.base, hx = B.W / 2, hy = B.L / 2, C = [[hx, -hy], [hx, hy], [-hx, hy], [-hx, -hy]];
  for (let k = 0; k < 4; k++) if (!E.corners[k] || E.corners[k].r <= 0) out.push({ id: 'vedge:' + k, k, kind: 'edge', label: 'Arista vertical', a: V3(C[k][0], C[k][1], 0), b: V3(C[k][0], C[k][1], B.T), vertical: true });
  const names = ['inferior frontal', 'derecha', 'trasera', 'izquierda'];
  for (let k = 0; k < 4; k++) {
    const a = C[(k + 3) % 4], b = C[k];
    const ra = E.corners[(k + 3) % 4] ? E.corners[(k + 3) % 4].r : 0, rb = E.corners[k] ? E.corners[k].r : 0;
    const dx = Math.sign(b[0] - a[0]), dy = Math.sign(b[1] - a[1]);
    out.push({ id: 'tedge:' + k, k, kind: 'edge', label: 'Arista superior ' + names[k].replace('inferior ', ''), a: V3(a[0] + dx * ra, a[1] + dy * ra, B.T), b: V3(b[0] - dx * rb, b[1] - dy * rb, B.T) });
  }
  return out;
}

// Highlight geometry for a selection.
export function highlightGeometry(E, sel) {
  const B = E.base;
  if (!sel) return null;
  const O = E.base ? ccw(E.outline.map(p => [p[0], p[1]])) : null;
  const flat = (loop, z, holes = []) => { const g = new THREE.ShapeGeometry(shapeFrom(loop, holes)); g.translate(0, 0, z); return g; };
  const strip = (pts, z0, z1, off = 0.05, inward = false) => {
    const pos = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      let nx = b[1] - a[1], ny = -(b[0] - a[0]); const l = Math.hypot(nx, ny) || 1; nx = nx / l * off * (inward ? -1 : 1); ny = ny / l * off * (inward ? -1 : 1);
      const A0 = [a[0] + nx, a[1] + ny], B0 = [b[0] + nx, b[1] + ny];
      pos.push(A0[0], A0[1], z0, B0[0], B0[1], z0, B0[0], B0[1], z1, A0[0], A0[1], z0, B0[0], B0[1], z1, A0[0], A0[1], z1);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
  };
  const id = sel.id;
  if (id === 'top') return flat(O, B.T + 0.04, E.cuts.filter(c => c.z1 >= B.T - 1e-6).map(c => c.loop));
  if (id === 'bottom') return flat(O, -0.04, E.cuts.filter(c => c.z0 <= 1e-6).map(c => c.loop));
  if (id.startsWith('floor:')) { const c = E.cuts.find(c => c.fid === sel.fid); return c ? flat(c.loop, c.z0 + 0.04) : null; }
  if (id.startsWith('hole:') || id.startsWith('wall:')) {
    const c = sel.cut; if (!c) return null;
    const lp = c.loop.concat([c.loop[0]]);
    return strip(ccw(lp), c.z0, c.z1, 0.05, true);
  }
  if (id.startsWith('corner:')) {
    const k = sel.k, pts = E.outline.filter(p => p[2] === k).map(p => [p[0], p[1]]);
    return strip(pts, 0, B.T);
  }
  if (id.startsWith('side:')) {
    const s = id.slice(5), hx = B.W / 2, hy = B.L / 2;
    const r = k => (E.corners[k] ? E.corners[k].r : 0);
    const seg = { S: [[-hx + r(3), -hy], [hx - r(0), -hy]], E: [[hx, -hy + r(0)], [hx, hy - r(1)]], N: [[hx - r(1), hy], [-hx + r(2), hy]], W: [[-hx, hy - r(2)], [-hx, -hy + r(3)]] }[s];
    return strip(seg, 0, B.T);
  }
  if (id.startsWith('boss:')) {
    const b = E.bosses.find(x => x.fid === sel.fid); if (!b) return null;
    const M = planeMatrix(b.F); if (b.dir < 0) M.multiply(new THREE.Matrix4().makeTranslation(0, 0, -b.dist));
    let g;
    const loop = ccw(b.loop);
    if (id.endsWith(':top')) g = flat(loop, b.dist + 0.04);
    else if (id.endsWith(':base')) g = flat(loop, -0.04);
    else g = strip(loop.concat([loop[0]]), 0, b.dist);
    g.applyMatrix4(M); return g;
  }
  return null;
}
