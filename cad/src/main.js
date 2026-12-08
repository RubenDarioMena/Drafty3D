// Glyph: the touch CAD editor. Illustrated tools in a thumb-zone dock, contextual bars on what you
// tap, values edited on the model (drag a tag, tap it for an expression keypad) and a 2D sketch
// mode with live dimensions, constraint glyphs and a degrees-of-freedom count. Every edit goes
// through CadClient to the engine; this file only draws and turns touches into commands.
import { CadClient } from './core/cad-client.js';
import { Viewport } from './core/viewport.js';
import { autosave, shareFile } from './core/files.js';
import { icon, glyph } from './ui/icons.js';
import { evalExpr, fmt } from './ui/expr.js';
import './style.css';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nfmt = n => fmt(n).replace('-', '−');
const thousands = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const app = $('#app');
const W = () => app.clientWidth, H = () => app.clientHeight;

// ================================================================ catalogue
// [id, name, what it does, how to use it, works now]
const MODEL_TOOLS = [
  ['Crear', [['sketch', 'Croquis', 'Dibuja un perfil 2D sobre un plano o una cara plana.', 'Toca un plano o una cara', 1],
    ['extrude', 'Extruir', 'Da espesor a un perfil del último croquis.', 'Arrastra la flecha o toca el valor', 1],
    ['revolve', 'Revolución', 'Gira un perfil alrededor de un eje.', 'Elige perfil y eje'],
    ['sweep', 'Barrido', 'Lleva un perfil a lo largo de una trayectoria.', 'Elige perfil y trayectoria'],
    ['loft', 'Transición', 'Une dos o más perfiles con una superficie suave.', 'Toca los perfiles en orden']]],
  ['Modificar', [['fillet', 'Redondeo', 'Redondea aristas.', 'Toca aristas y arrastra el valor', 1],
    ['chamfer', 'Chaflán', 'Corta aristas en bisel.', 'Toca aristas y arrastra el valor', 1],
    ['shell', 'Vaciado', 'Vacía el cuerpo y deja paredes de un espesor.', 'Toca las caras que quedan abiertas', 1],
    ['hole', 'Agujero', 'Taladro en una cara.', 'Toca donde va el centro', 1],
    ['draft', 'Desmoldeo', 'Inclina caras para poder desmoldar.', 'Toca caras y fija el ángulo']]],
  ['Combinar', [['union', 'Unir', 'Fusiona cuerpos en uno.', 'Toca los cuerpos'], ['subtract', 'Restar', 'Quita un cuerpo de otro.', 'Toca el cuerpo y la herramienta'],
    ['intersect', 'Intersecar', 'Deja solo el volumen común.', 'Toca los cuerpos'], ['split', 'Dividir', 'Corta un cuerpo con un plano o una cara.', 'Toca cuerpo y plano']]],
  ['Transformar', [['move', 'Mover', 'Desplaza o gira cuerpos.', 'Toca un cuerpo'], ['patternLinear', 'Patrón lineal', 'Repite en filas y columnas.', 'Elige objeto y dirección'],
    ['patternCircular', 'Patrón circular', 'Repite alrededor de un eje.', 'Elige objeto y eje'], ['mirror', 'Simetría', 'Refleja respecto a un plano.', 'Elige objeto y plano']]],
  ['Inspeccionar', [['measure', 'Medir', 'Volumen, caja y masa del cuerpo; posición de caras y aristas.', 'Toca lo que quieras medir', 1],
    ['section', 'Sección', 'Corta la vista con un plano para ver el interior.', 'Arrastra el plano'],
    ['delete', 'Eliminar', 'Borra operaciones desde el navegador.', 'Toca ⋯ en una operación', 1]]],
];
const SKETCH_TOOLS = [
  ['Dibujar', [['line', 'Línea', 'Segmentos encadenados.', 'Toca puntos; toca el último otra vez para terminar', 1], ['rect', 'Rectángulo', 'Rectángulo por dos esquinas.', 'Toca dos esquinas opuestas', 1],
    ['circle', 'Círculo', 'Círculo por centro y radio.', 'Toca el centro y luego el borde', 1], ['arc', 'Arco', 'Arco por tres puntos.', 'Inicio, fin y un punto del arco', 1],
    ['slot', 'Ranura', 'Ranura recta por dos centros.', 'Toca los dos centros', 1], ['polygon', 'Polígono', 'Hexágono por centro y vértice.', 'Toca centro y vértice', 1],
    ['point', 'Punto', 'Punto de referencia.', 'Toca donde va', 1], ['spline', 'Spline', 'Curva suave por puntos.', 'Toca los puntos de paso']]],
  ['Editar', [['trim', 'Recortar', 'Borra el tramo entre cruces.', 'Toca el tramo', 1], ['extend', 'Alargar', 'Alarga hasta la siguiente curva.', 'Toca cerca del extremo', 1],
    ['offset', 'Desfase', 'Copia paralela a 3 mm (luego edita la cota).', 'Toca una curva', 1], ['skFillet', 'Empalme', 'Redondea una esquina del croquis.', 'Toca la esquina', 1],
    ['skMirror', 'Simetría', 'Refleja respecto a una línea.', 'Elige curvas y eje']]],
  ['Anotar', [['dimension', 'Cota', 'Añade la cota que corresponde a lo que tocas.', 'Toca una línea, un círculo o un arco', 1], ['construction', 'Construcción', 'Convierte en geometría auxiliar.', 'Toca curvas', 1]]],
];
const CONSTRAINTS = {
  H: ['cHorizontal', 'Horizontal'], V: ['cVertical', 'Vertical'], fix: ['cFix', 'Fijar'], coin: ['cCoincident', 'Coincidente'], conc: ['cConcentric', 'Concéntrico'],
  tan: ['cTangent', 'Tangente'], perp: ['cPerpendicular', 'Perpendicular'], par: ['cParallel', 'Paralela'], eq: ['cEqual', 'Igual'], mid: ['cMidpoint', 'Punto medio'],
  coll: ['cCollinear', 'Colineal'], dim: ['dLinear', 'Cota'], cons: ['construction', 'Construcción'], del: ['delete', 'Eliminar'],
};
const toolInfo = id => {
  for (const [, items] of MODEL_TOOLS.concat(SKETCH_TOOLS)) for (const t of items) if (t[0] === id) return t;
  for (const k in CONSTRAINTS) if (CONSTRAINTS[k][0] === id) return [id, CONSTRAINTS[k][1], '', '', 1];
  return [id, id, '', '', 1];
};
const FEATURE_ICON = [[/^sketch/, 'sketch', 'Croquis'], [/^extrude/, 'extrude', 'Extrusión'], [/^fillet/, 'fillet', 'Redondeo'], [/^chamfer/, 'chamfer', 'Chaflán'],
  [/^hole/, 'hole', 'Agujero'], [/^shell/, 'shell', 'Vaciado'], [/^press|^offsetface/, 'extrude', 'Empujar'], [/^revolve/, 'revolve', 'Revolución'], [/^sweep/, 'sweep', 'Barrido'],
  [/^loft/, 'loft', 'Transición'], [/^mirror/, 'mirror', 'Simetría'], [/^pattern|^rectangular|^circular/, 'patternLinear', 'Patrón'], [/^combine/, 'union', 'Combinar'], [/^draft/, 'draft', 'Desmoldeo']];
const featureLook = type => FEATURE_ICON.find(([re]) => re.test(String(type).toLowerCase())) ?? [null, 'plane', type];
const INPUT_LABEL = { Distance: 'Distancia', Radius: 'Radio', Diameter: 'Diámetro', Depth: 'Profundidad', Thickness: 'Espesor', Angle: 'Ángulo', Taper: 'Inclinación' };

// ================================================================ state
const S = {
  ready: false, busy: 0, mode: 'model', sel: null, selPt: null, tool: null, sk: null, kp: null, sheet: null,
  browser: false, open: {}, display: 'shaded', grid: true, glyphs: true, mcard: null, saved: true,
};
const cad = new CadClient();
const view = new Viewport($('#gl'));
const params = () => cad.parameters.filter(p => !p.model);
const paramValues = () => Object.fromEntries(cad.parameters.map(p => [p.name, p.value]));
const isParam = ex => typeof ex === 'string' && params().some(p => p.name === ex.trim());

async function guard(run) {
  S.busy++; app.classList.add('busy');
  try { return await run(); }
  catch (error) { console.warn('[cad]', error); toast(cleanError(error)); return undefined; }
  finally { if (--S.busy === 0) app.classList.remove('busy'); }
}
const cleanError = e => String(e?.message ?? e).replace(/^invalid parameters for `[^`]+`: /, '').replace(/^Error: /, '');

// ================================================================ engine lifecycle
$('#bootIcon').innerHTML = icon('extrude');
cad.addEventListener('ready', async ({ detail }) => {
  window.__cadReady = { ...detail, totalMs: performance.now() };
  const saved = await autosave.read().catch(() => null);
  if (saved) {
    try { await cad.load(saved); } catch (error) { console.warn('[cad] autosave unreadable', error); await buildDemo(); }
  } else await buildDemo();
  S.ready = true;
  $('#boot').classList.add('done');
  view.view('iso'); view.fit(false);
  renderUI();
});
cad.addEventListener('error', ({ detail }) => {
  $('#boot').classList.add('fail');
  $('#bootText').textContent = `No se pudo iniciar el motor: ${detail.message}`;
});

let saveTimer = 0;
cad.addEventListener('change', ({ detail }) => {
  view.setMeshes(detail.meshes);
  applyDisplay();
  S.saved = false;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await autosave.write(await cad.save()); S.saved = true; if (S.ready && S.mode === 'model') renderTop(); } catch (error) { console.warn('[cad] autosave failed', error); }
  }, 1200);
  if (S.ready) renderUI();
});

// The part a new user lands on: a plate driven by named parameters, so every value is editable.
async function buildDemo() {
  await cad.reset();
  await cad.batch([
    ['parameters.add', { name: 'W', expression: '80', comment: 'Ancho' }],
    ['parameters.add', { name: 'L', expression: '60', comment: 'Largo' }],
    ['parameters.add', { name: 'T', expression: '8', comment: 'Espesor' }],
    ['parameters.add', { name: 'R', expression: '8', comment: 'Radio de las esquinas' }],
    ['parameters.add', { name: 'D', expression: '22', comment: 'Agujero central' }],
    ['sketch.create', { plane: 'XY' }],
    ['sketch.rectangle.center', { center: [0, 0], corner: [40, 30] }],
    ['sketch.dimension', { entities: ['l1'], value: 'W' }],
    ['sketch.dimension', { entities: ['l2'], value: 'L' }],
    ['sketch.finish', {}],
    ['solid.extrude', { distance: 'T', sketch: 'Sketch1', operation: 'new' }],
    ['solid.fillet', { edges: [[40, 30, 4], [-40, 30, 4], [-40, -30, 4], [40, -30, 4]], radius: 'R' }],
    ['solid.hole', { position: [0, 0, 'T'], diameter: 'D' }],
  ]);
}

// ================================================================ display
function applyDisplay() {
  const sketching = S.mode === 'sketch';
  for (const body of view.bodies.children) {
    const m = body.material;
    m.color.set(0xCAD3E0);
    m.visible = S.display !== 'wire';
    m.transparent = sketching || S.display === 'xray';
    m.opacity = sketching ? 0.35 : S.display === 'xray' ? 0.38 : 1;
    m.depthWrite = !m.transparent;
    m.needsUpdate = true;
  }
  view.grid.visible = S.grid && !sketching;
  view.requestRender();
}
view.addEventListener('render', () => { drawOverlay(); placeTags(); drawCube(); });
new ResizeObserver(() => renderUI()).observe(app);

// ================================================================ view cube
const CUBE_FACES = [
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], l: 'ARRIBA' }, { n: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0], l: 'ABAJO' },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], l: 'FRENTE' }, { n: [0, 1, 0], u: [-1, 0, 0], v: [0, 0, 1], l: 'ATRÁS' },
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], l: 'DERECHA' }, { n: [-1, 0, 0], u: [0, -1, 0], v: [0, 0, 1], l: 'IZQ.' },
];
const add3 = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = a => { const l = Math.hypot(...a) || 1; return a.map(x => x / l); };
function drawCube() {
  const svg = $('#cube');
  if (S.mode === 'sketch' || !S.ready) { svg.style.display = 'none'; return; }
  svg.style.display = '';
  const e = view.camera.matrixWorld.elements;
  const right = [e[0], e[1], e[2]], up = [e[4], e[5], e[6]], back = [e[8], e[9], e[10]], s = 19;
  const P = p => [dot3(p, right) * s, -dot3(p, up) * s];
  let out = '';
  const o = P([-1, -1, -1]);
  for (const [p, c, l] of [[[1.9, -1, -1], '#E5484D', 'X'], [[-1, 1.9, -1], '#22A55A', 'Y'], [[-1, -1, 1.9], '#2F6BFF', 'Z']]) {
    const q = P(p);
    out += `<line x1="${o[0]}" y1="${o[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/><text x="${q[0] + (q[0] - o[0]) * 0.12}" y="${q[1] + (q[1] - o[1]) * 0.12 + 3.5}" font-size="10" font-weight="700" fill="${c}" text-anchor="middle">${l}</text>`;
  }
  const faces = CUBE_FACES.map(f => ({ f, d: dot3(f.n, back) })).filter(x => x.d > 0.02).sort((a, b) => a.d - b.d);
  for (const { f, d } of faces) {
    const corner = (a, b) => P(add3(add3(f.n, f.u, a), f.v, b));
    const pts = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const shade = Math.round(236 + 19 * d);
    out += `<polygon class="f" data-act="cube" data-n="${f.n.join(',')}" points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" fill="rgb(${shade},${shade},${Math.min(255, shade + 3)})" stroke="#AEB7C5" stroke-width="1" stroke-linejoin="round"/>`;
    if (d > 0.25) {
      const c = corner(0, 0), pu = corner(1, 0), pv = corner(0, 1);
      const m = [(pu[0] - c[0]) / s, (pu[1] - c[1]) / s, -(pv[0] - c[0]) / s, -(pv[1] - c[1]) / s].map(x => x.toFixed(3));
      out += `<text transform="matrix(${m.join(',')},${c[0].toFixed(1)},${c[1].toFixed(1)})" font-size="${Math.min(9, 30 / (f.l.length * 0.66)).toFixed(2)}" font-weight="700" fill="#3A4558" text-anchor="middle" dominant-baseline="central" pointer-events="none">${f.l}</text>`;
    }
  }
  svg.innerHTML = out;
}

// ================================================================ projection helpers
const proj = p => { const r = view.project(p); return [r.x, r.y]; };
const pxPerMm = at => { const e = view.camera.matrixWorld.elements, a = proj(at), b = proj(add3(at, [e[0], e[1], e[2]])); return Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; };

// ================================================================ sketch geometry
const skW = (u, v) => { const f = S.sk.frame; return add3(add3(f.origin, f.xDir, u), f.yDir, v); };
const sp = (u, v) => proj(skW(u, v));
function sampleCurve(c) {
  if (c.type === 'line') return [c.start_at, c.end_at];
  if (c.type === 'circle') { const [cx, cy] = c.center_at; return Array.from({ length: 65 }, (_, i) => [cx + c.radius * Math.cos(i / 64 * 2 * Math.PI), cy + c.radius * Math.sin(i / 64 * 2 * Math.PI)]); }
  if (c.type === 'arc') {
    const [cx, cy] = c.center_at, a0 = Math.atan2(c.start_at[1] - cy, c.start_at[0] - cx);
    let a1 = Math.atan2(c.end_at[1] - cy, c.end_at[0] - cx); if (a1 <= a0) a1 += 2 * Math.PI;
    const n = Math.max(8, Math.ceil((a1 - a0) / 0.1));
    return Array.from({ length: n + 1 }, (_, i) => [cx + c.radius * Math.cos(a0 + (a1 - a0) * i / n), cy + c.radius * Math.sin(a0 + (a1 - a0) * i / n)]);
  }
  if (Array.isArray(c.points_at)) return c.points_at;
  return [];
}
const same2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4;
function loop(ids) {
  const curves = ids.map(id => S.sk.data.curves.find(c => c.id === id)).filter(Boolean).map(sampleCurve).filter(p => p.length);
  if (!curves.length) return [];
  const out = [...curves.shift()];
  while (curves.length) {
    const end = out.at(-1);
    let i = curves.findIndex(p => same2(p[0], end)), rev = false;
    if (i < 0) { i = curves.findIndex(p => same2(p.at(-1), end)); rev = true; }
    if (i < 0) break;
    const p = curves.splice(i, 1)[0];
    out.push(...(rev ? p.reverse() : p).slice(1));
  }
  return out;
}
const pathOf = pts => 'M' + pts.map(([u, v]) => sp(u, v).map(x => x.toFixed(1)).join(' ')).join('L') + 'Z';

const BSYM = {
  H: '<path d="M-5 0H5" stroke="#E5484D" stroke-width="1.8" stroke-linecap="round"/><path d="M-5 -3V3M5 -3V3" stroke="#E5484D" stroke-width="1.3"/>',
  V: '<path d="M0 -5V5" stroke="#E5484D" stroke-width="1.8" stroke-linecap="round"/><path d="M-3 -5H3M-3 5H3" stroke="#E5484D" stroke-width="1.3"/>',
  fix: '<path d="M-2.6 -1V-3A2.6 2.6 0 0 1 2.6 -3V-1" fill="none" stroke="#E5484D" stroke-width="1.4"/><rect x="-4" y="-1.2" width="8" height="6" rx="1.2" fill="#E5484D"/>',
  sym: '<path d="M0 -6V6" stroke="#E5484D" stroke-width="1.2" stroke-dasharray="2 1.5"/><path d="M-6 0L-2.5 0M6 0L2.5 0" stroke="#E5484D" stroke-width="1.6" stroke-linecap="round"/>',
  eq: '<path d="M-4.5 -2H4.5M-4.5 2H4.5" stroke="#E5484D" stroke-width="1.7" stroke-linecap="round"/>',
  par: '<path d="M-4 3L0 -4M0 4L4 -3" stroke="#E5484D" stroke-width="1.6" stroke-linecap="round"/>',
  perp: '<path d="M-4 4H4M-4 4V-4" fill="none" stroke="#E5484D" stroke-width="1.6"/><path d="M-4 1H-1V4" fill="none" stroke="#E5484D" stroke-width="1.1"/>',
  tan: '<circle cx="0" cy="1.6" r="3.2" fill="none" stroke="#E5484D" stroke-width="1.3"/><path d="M-5 -1.6H5" stroke="#E5484D" stroke-width="1.5"/>',
  conc: '<circle r="4.5" fill="none" stroke="#E5484D" stroke-width="1.2"/><circle r="1.8" fill="#E5484D"/>',
  mid: '<path d="M-5 3L5 -3" stroke="#E5484D" stroke-width="1.4"/><path d="M0 -2.6L2.3 1.4H-2.3Z" fill="#E5484D"/>',
  coll: '<path d="M-5 0H-1.5M1.5 0H5" stroke="#E5484D" stroke-width="1.8" stroke-linecap="round"/>',
};
const GLYPH_KEY = { horizontal: 'H', vertical: 'V', fix: 'fix', fixed: 'fix', parallel: 'par', perpendicular: 'perp', tangent: 'tan', equal: 'eq', concentric: 'conc', symmetry: 'sym', symmetric: 'sym', midpoint: 'mid', collinear: 'coll' };

function sketchOverlay() {
  const sk = S.sk, d = sk.data; if (!d) return '';
  const w = W(), h = H(), f = sk.frame, ppm = pxPerMm(f.origin);
  let out = '';
  // grid in the sketch plane
  const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => screenToSk(x, y)).filter(Boolean);
  if (corners.length === 4) {
    const us = corners.map(c => c[0]), vs = corners.map(c => c[1]);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    let major = 10; for (const s of [1, 2, 5, 10, 20, 50, 100, 200, 500]) { major = s; if (s * ppm >= 46) break; }
    const lines = step => {
      let g = ''; if (step * ppm < 7) return g;
      for (let u = Math.ceil(u0 / step) * step; u <= u1; u += step) { const A = sp(u, v0), B = sp(u, v1); g += `M${A[0].toFixed(1)} ${A[1].toFixed(1)}L${B[0].toFixed(1)} ${B[1].toFixed(1)}`; }
      for (let v = Math.ceil(v0 / step) * step; v <= v1; v += step) { const A = sp(u0, v), B = sp(u1, v); g += `M${A[0].toFixed(1)} ${A[1].toFixed(1)}L${B[0].toFixed(1)} ${B[1].toFixed(1)}`; }
      return g;
    };
    out += `<path d="${lines(major / 5)}" stroke="#E3E6EB" stroke-width="1"/><path d="${lines(major)}" stroke="#D3D8E0" stroke-width="1"/>`;
    const axisCol = v => (Math.abs(v[0]) > 0.9 ? '#E5484D' : Math.abs(v[1]) > 0.9 ? '#22A55A' : '#2F6BFF');
    const A0 = sp(u0, 0), A1 = sp(u1, 0), B0 = sp(0, v0), B1 = sp(0, v1);
    out += `<line x1="${A0[0]}" y1="${A0[1]}" x2="${A1[0]}" y2="${A1[1]}" stroke="${axisCol(f.xDir)}" stroke-width="1.2" opacity=".8"/><line x1="${B0[0]}" y1="${B0[1]}" x2="${B1[0]}" y2="${B1[1]}" stroke="${axisCol(f.yDir)}" stroke-width="1.2" opacity=".8"/>`;
  }
  // profiles, curves, points
  for (const p of d.profiles ?? []) {
    const outer = loop(p.curves); if (outer.length < 3) continue;
    out += `<path d="${pathOf(outer)}${(p.holes ?? []).map(hl => { const l = loop(hl); return l.length > 2 ? pathOf(l) : ''; }).join('')}" fill="rgba(47,107,255,.10)" fill-rule="evenodd"/>`;
  }
  const sel = new Set(sk.sel);
  for (const c of d.curves) {
    const pts = sampleCurve(c); if (pts.length < 2) continue;
    const dpath = 'M' + pts.map(([u, v]) => sp(u, v).map(x => x.toFixed(1)).join(' ')).join('L');
    // projected model edges (linked) are references: drawn thin and grey
    const col = c.link ? '#8A94A6' : c.construction ? '#E08A00' : c.fully_constrained ? '#1B2333' : '#2F6BFF';
    if (sel.has(c.id)) out += `<path d="${dpath}" stroke="rgba(47,107,255,.28)" stroke-width="10" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    out += `<path d="${dpath}" fill="none" stroke="${col}" stroke-width="${c.link ? 1.3 : 2}" stroke-linejoin="round"${c.construction ? ' stroke-dasharray="6 4"' : ''}/>`;
  }
  for (const p of d.points) {
    if (p.id === 'origin' || (p.link && !sel.has(p.id))) continue;
    const s = sp(...p.at), on = sel.has(p.id);
    if (on) out += `<circle cx="${s[0]}" cy="${s[1]}" r="9" fill="rgba(47,107,255,.25)"/>`;
    out += `<circle cx="${s[0]}" cy="${s[1]}" r="${on ? 3.6 : 2.8}" fill="${p.fixed ? '#E5484D' : '#fff'}" stroke="${p.fully_constrained ? '#1B2333' : '#2F6BFF'}" stroke-width="1.4"/>`;
  }
  const org = sp(0, 0);
  out += `<circle cx="${org[0]}" cy="${org[1]}" r="3.4" fill="#E5484D" stroke="#fff" stroke-width="1.4"/>`;
  // constraint glyphs, spread when several share a spot
  if (S.glyphs) {
    const used = new Map();
    for (const g of sk.glyphs) {
      if (g.dimension) continue;
      const k = GLYPH_KEY[String(g.name).toLowerCase()]; if (!k) continue;
      const s = sp(...g.at), key = `${Math.round(s[0] / 12)},${Math.round(s[1] / 12)}`, n = used.get(key) ?? 0; used.set(key, n + 1);
      const col = g.failing || g.redundant ? '#B42318' : '#E5484D';
      out += `<g transform="translate(${(s[0] + 12 + n * 20).toFixed(1)},${(s[1] - 12).toFixed(1)})"><rect x="-9" y="-9" width="18" height="18" rx="5" fill="#fff" stroke="${col}" stroke-width="1.2"/>${BSYM[k]}</g>`;
    }
  }
  // the shape being drawn
  const t = sk.tool, a = sk.pts, cur = sk.cur?.p;
  const ghost = 'fill="rgba(47,107,255,.08)" stroke="#2F6BFF" stroke-width="2" stroke-dasharray="6 4"';
  if (a.length && cur) {
    const A = sp(...a[0]), B = sp(...cur), L = sp(...a.at(-1));
    if (t === 'rect') out += `<path d="${pathOf([a[0], [cur[0], a[0][1]], cur, [a[0][0], cur[1]]])}" ${ghost}/>`;
    if (t === 'circle' || t === 'polygon') out += `<circle cx="${A[0]}" cy="${A[1]}" r="${Math.hypot(B[0] - A[0], B[1] - A[1])}" ${ghost}/>`;
    if (t === 'line' || t === 'slot' || t === 'arc') out += `<line x1="${L[0]}" y1="${L[1]}" x2="${B[0]}" y2="${B[1]}" ${ghost}/>`;
  }
  for (const p of a) { const s = sp(...p); out += `<circle cx="${s[0]}" cy="${s[1]}" r="4" fill="#2F6BFF" stroke="#fff" stroke-width="1.5"/>`; }
  if (sk.cur?.label) { const s = sp(...sk.cur.p); out += `<circle cx="${s[0]}" cy="${s[1]}" r="7" fill="none" stroke="#E5484D" stroke-width="2"/><text x="${s[0] + 10}" y="${s[1] - 10}" font-size="11" font-weight="700" fill="#E5484D">${sk.cur.label}</text>`; }
  return out;
}
function screenToSk(x, y) {
  const r = $('#gl').getBoundingClientRect(), f = S.sk.frame;
  const p = view.pickPlane(x + r.left, y + r.top, f.origin, f.normal);
  if (!p) return null;
  const q = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
  return [dot3(q, f.xDir), dot3(q, f.yDir)];
}
function snapSk(x, y) {
  const raw = screenToSk(x, y); if (!raw) return null;
  let best = null, bd = 16;
  for (const p of S.sk.data.points) {
    const s = sp(...p.at), d = Math.hypot(s[0] - x, s[1] - y);
    if (d < bd) { bd = d; best = { p: p.at.slice(), id: p.id, label: p.id === 'origin' ? 'Origen' : 'Punto' }; }
  }
  if (best) return best;
  const ppm = pxPerMm(S.sk.frame.origin);
  let step = 1; for (const s of [0.5, 1, 2, 5, 10, 20, 50]) { step = s; if (s * ppm >= 9) break; }
  return { p: [Math.round(raw[0] / step) * step, Math.round(raw[1] / step) * step] };
}
// What a tap in the sketch is on: a point first (within 14 px), then the nearest curve (18 px).
function skHit(x, y, { points = true } = {}) {
  const d = S.sk.data; let best = null, bd = 14;
  if (points) for (const p of d.points) { if (p.id === 'origin') continue; const s = sp(...p.at), dd = Math.hypot(s[0] - x, s[1] - y); if (dd < bd) { bd = dd; best = p.id; } }
  if (best) return best;
  bd = 18;
  for (const c of d.curves) {
    const pts = sampleCurve(c).map(q => sp(...q));
    for (let i = 1; i < pts.length; i++) { const dd = segDist(x, y, pts[i - 1], pts[i]); if (dd < bd) { bd = dd; best = c.id; } }
  }
  return best;
}
function segDist(x, y, A, B) { const dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy; let t = L ? ((x - A[0]) * dx + (y - A[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(x - A[0] - t * dx, y - A[1] - t * dy); }
const skKind = id => { const c = S.sk.data.curves.find(q => q.id === id); return c ? (c.type === 'arc' ? 'circle' : c.type) : 'point'; };

// ================================================================ overlay
function drawOverlay() {
  const svg = $('#ovl');
  if (!S.ready) { svg.innerHTML = ''; return; }
  let o = '';
  if (S.mode === 'sketch' && S.sk) o = sketchOverlay();
  else if (S.tool?.kind === 'extrude' && S.tool.anchor) {
    const { base, tip } = extrudeEnds(), A = proj(base), B = proj(tip);
    o += `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" stroke="#2F6BFF" stroke-width="2.4" stroke-dasharray="5 4"/>`;
  }
  svg.innerHTML = o;
}

// ================================================================ value tags
const tagEls = new Map();
let tagSpecs = new Map();
function extrudeEnds() {
  const t = S.tool, { o, n } = t.anchor;
  let dist = 10; try { dist = evalExpr(t.params.distance, paramValues()); } catch { /* keep the default */ }
  const sign = t.params.direction === 'negative' ? -1 : 1;
  return { base: o, tip: add3(o, n, dist * sign), n: n.map(x => x * sign), dist };
}
function toolSpecs() {
  const t = S.tool; if (!t || !t.values) return [];
  return t.values.map(v => {
    let val = NaN; try { val = evalExpr(t.params[v.key], paramValues()); } catch { /* shown as ? */ }
    return { id: v.key, world: v.world?.(), off: v.off ?? [30, -30], val, param: isParam(t.params[v.key]) ? t.params[v.key].trim() : null, prefix: v.prefix ?? '', label: v.label, iconName: v.icon,
      get: () => t.params[v.key], set: ex => { t.params[v.key] = ex; return runTool(); }, min: v.min ?? 0, signed: v.signed };
  }).filter(s => s.world);
}
function sketchSpecs() {
  const sk = S.sk; if (!sk?.glyphs) return [];
  const out = [];
  for (const g of sk.glyphs) {
    if (!g.dimension || g.value == null) continue;
    const p = cad.parameters.find(q => q.name === g.param);
    const angle = /angle|angular/i.test(g.name), dia = /diameter/i.test(g.name), rad = /radius/i.test(g.name);
    out.push({ id: g.id, screen: sp(...g.at), val: g.value, param: p && isParam(p.expression) ? p.expression.trim() : null, prefix: dia ? 'Ø' : rad ? 'R' : '', unit: angle ? '°' : '', dim: true, drv: !g.driven,
      label: dia ? 'Diámetro' : rad ? 'Radio' : angle ? 'Ángulo' : 'Cota', iconName: dia ? 'dDiameter' : rad ? 'dRadius' : angle ? 'dAngle' : 'dLinear',
      get: () => cad.parameters.find(q => q.name === g.param)?.expression ?? fmt(g.value),
      set: ex => guard(async () => { await cad.run('parameters.change', { name: g.param, expression: ex }); await refreshSketch(); }), min: 0.01, driven: g.driven });
  }
  return out;
}
function placeTags() {
  const layer = $('#tags'), seen = new Set();
  const specs = !S.ready ? [] : S.mode === 'sketch' ? sketchSpecs() : toolSpecs();
  tagSpecs = new Map(specs.map(s => [s.id, s]));
  for (const s of specs) {
    seen.add(s.id);
    let el = tagEls.get(s.id);
    if (!el) { el = document.createElement('button'); el.dataset.tag = s.id; layer.appendChild(el); tagEls.set(s.id, el); bindTag(el); }
    let [x, y] = s.world ? proj(s.world) : s.screen;
    if (s.id === 'distance' && S.tool?.kind === 'extrude' && S.tool.anchor) {
      // beside the arrow, not on it
      const { tip, n } = extrudeEnds(), B = proj(add3(tip, n, 1)), L = Math.hypot(B[0] - x, B[1] - y) || 1;
      const px = -(B[1] - y) / L, py = (B[0] - x) / L, k = px > 0 ? 1 : -1;
      x += px * k * 56; y += py * k * 56;
    } else if (s.off) { x += s.off[0]; y += s.off[1]; }
    el.style.left = x + 'px'; el.style.top = y + 'px';
    const cls = 'tag' + (s.dim ? ' dim' : '') + (s.drv ? ' drv' : '') + (S.kp?.spec.id === s.id ? ' on' : '');
    if (el.className !== cls) el.className = cls;
    const pre = s.prefix && (!s.param || s.prefix === 'Ø') ? s.prefix : '';
    const html = `${s.param ? `<span class="p">${esc(s.param)}</span>` : ''}${esc(pre)}${pre.length > 1 ? ' ' : ''}${Number.isFinite(s.val) ? nfmt(s.val) : '?'}${s.dim ? esc(s.unit ?? '') : '<span class="u">mm</span>'}`;
    if (el._h !== html) { el.innerHTML = html; el._h = html; el.setAttribute('aria-label', `${s.label}: ${fmt(s.val)}. Arrastra para ajustar, toca para escribir`); }
  }
  for (const [id, el] of tagEls) if (!seen.has(id)) { el.remove(); tagEls.delete(id); }
  if (S.ready && S.tool?.kind === 'extrude' && S.tool.anchor && S.mode === 'model') placeGizmo(); else $('#gizmo')?.remove();
  let mc = $('#mcard');
  if (S.mcard) {
    if (!mc) { mc = document.createElement('div'); mc.id = 'mcard'; mc.className = 'mcard'; layer.appendChild(mc); }
    mc.innerHTML = S.mcard.html; mc.style.left = Math.max(110, Math.min(W() - 110, S.mcard.x)) + 'px'; mc.style.top = Math.max(150, S.mcard.y - 18) + 'px';
  } else mc?.remove();
}
// Drag a tag sideways to change its value; a tap opens the keypad. Engine runs are coalesced: while
// one runs, only the latest value waits.
function bindTag(el) {
  let st = null;
  el.addEventListener('pointerdown', e => {
    const s = tagSpecs.get(el.dataset.tag); if (!s || s.driven) return;
    e.stopPropagation(); el.setPointerCapture(e.pointerId);
    st = { x: e.clientX, v0: s.val, moved: false };
  });
  el.addEventListener('pointermove', e => {
    if (!st) return; const s = tagSpecs.get(el.dataset.tag); if (!s || !Number.isFinite(st.v0)) return;
    const dx = e.clientX - st.x;
    if (!st.moved && Math.abs(dx) < 5) return;
    st.moved = true;
    const step = Math.abs(st.v0) > 50 ? 1 : 0.5;
    let v = st.v0 + Math.round(dx / 6) * step;
    if (!s.signed) v = Math.max(s.min || 0, v);
    latest(s.id, () => s.set(fmt(v)));
  });
  const end = () => {
    if (!st) return; const s = tagSpecs.get(el.dataset.tag), moved = st.moved; st = null;
    if (s && !moved) openKeypad(s);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', () => { st = null; });
}
const lanes = new Map();
function latest(key, job) {
  const lane = lanes.get(key) ?? { busy: false, next: null };
  lanes.set(key, lane);
  lane.next = job;
  if (lane.busy) return;
  lane.busy = true;
  (async () => { while (lane.next) { const j = lane.next; lane.next = null; await j(); } lane.busy = false; })();
}

// extrude arrow: drag along the extrusion direction on screen
function placeGizmo() {
  let g = $('#gizmo');
  if (!g) {
    g = document.createElement('div'); g.id = 'gizmo'; g.setAttribute('aria-label', 'Arrastra para cambiar la distancia');
    g.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3l6 7h-4v11h-4V10H6z" fill="#fff"/></svg>';
    $('#tags').appendChild(g);
    let st = null;
    g.addEventListener('pointerdown', e => {
      e.stopPropagation(); g.setPointerCapture(e.pointerId);
      const { tip, n, dist } = extrudeEnds(), A = proj(tip), B = proj(add3(tip, n, 1));
      st = { x: e.clientX, y: e.clientY, d0: dist, sv: [B[0] - A[0], B[1] - A[1]] };
    });
    g.addEventListener('pointermove', e => {
      if (!st || !S.tool) return;
      const L2 = st.sv[0] ** 2 + st.sv[1] ** 2;
      let d = L2 > 0.25 ? st.d0 + ((e.clientX - st.x) * st.sv[0] + (e.clientY - st.y) * st.sv[1]) / L2 : st.d0 - (e.clientY - st.y) / 4;
      d = Math.max(0.5, Math.round(d * 2) / 2);
      const t = S.tool; latest('distance', () => { t.params.distance = fmt(d); return runTool(); });
    });
    const end = () => { st = null; };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  }
  const { tip, n } = extrudeEnds(), A = proj(tip), B = proj(add3(tip, n, 1));
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L;
  g.style.left = (A[0] + ux * 30) + 'px'; g.style.top = (A[1] + uy * 30) + 'px';
  g.firstChild.style.transform = `rotate(${Math.atan2(uy, ux) * 180 / Math.PI + 90}deg)`;
}

// ================================================================ keypad
function openKeypad(spec) {
  const start = String(spec.get() ?? '');
  // a keypad opened from a sheet (Parameters) goes back to it
  S.kp = { spec, expr: start, fresh: true, start, back: S.sheet && S.sheet !== 'keypad' ? S.sheet : null };
  S.sheet = 'keypad'; renderUI();
}
function kpEval(expr) {
  try { return { ok: true, v: evalExpr(expr, paramValues()) }; }
  catch (e) { return { ok: false, err: e.message }; }
}
function kpInput(k) {
  const kp = S.kp; if (!kp) return;
  if (k === 'back') kp.expr = kp.fresh ? '' : kp.expr.slice(0, -1);
  else if (k === 'clear') kp.expr = '';
  else kp.expr = (kp.fresh && /^[\d.A-Za-z(]/.test(k) ? '' : kp.expr) + k;
  kp.fresh = false;
  renderSheet();
}
async function kpApply() {
  const kp = S.kp; if (!kp) return;
  S.kp = null; S.sheet = kp.back; renderUI();
  if (kp.expr.trim() && kp.expr !== kp.start) await kp.spec.set(kp.expr.trim());
  renderUI();
}
function kpCancel() { S.sheet = S.kp?.back ?? null; S.kp = null; renderUI(); }
async function kpMakeParam() {
  const kp = S.kp; const r = kpEval(kp.expr); if (!r.ok) return toast('Escribe primero un valor válido');
  if (isParam(kp.expr)) return toast('Ya es un parámetro');
  let i = params().length + 1; while (cad.parameters.some(p => p.name === 'P' + i)) i++;
  const name = 'P' + i;
  S.kp = null; S.sheet = null; renderUI();
  await guard(async () => {
    await cad.run('parameters.add', { name, expression: kp.expr, comment: kp.spec.label });
    await kp.spec.set(name);
    toast(`${name} = ${fmt(r.v)}, reutilizable en otras cotas`);
  });
}

// ================================================================ model tools
// A tool is one engine command previewed live: a checkpoint is taken, the command runs, and every
// change goes back to the checkpoint and runs it again with the new values. Apply keeps it as one
// undo step; Cancel returns to the checkpoint.
async function startTool(kind, params, extra = {}) {
  if (S.tool) await cancelTool();
  closeOverlays();
  const cmd = { extrude: 'solid.extrude', fillet: 'solid.fillet', chamfer: 'solid.chamfer', hole: 'solid.hole', shell: 'solid.shell', pushpull: 'solid.press_pull' }[kind];
  S.sel = null; S.mcard = null; view.setSelection([]);
  if (!cmd) { S.tool = { kind, ...extra }; renderUI(); return; }
  const cp = await guard(() => cad.query('edit.checkpoint'));
  if (!cp) return;
  S.tool = { kind, cmd, params, cp: cp.checkpoint, ran: false, err: null, ...extra };
  S.tool.values = toolValues(S.tool);
  await runTool();
  renderUI();
}
function toolValues(t) {
  const first = () => t.params.edges?.[0] ?? t.params.faces?.[0] ?? t.params.position;
  if (t.kind === 'extrude') return [{ key: 'distance', label: 'Distancia', icon: 'extrude', world: () => t.anchor && extrudeEnds().tip, min: 0.1 }];
  if (t.kind === 'fillet') return [{ key: 'radius', label: 'Radio', icon: 'fillet', prefix: 'R', world: first, min: 0.01 }];
  if (t.kind === 'chamfer') return [{ key: 'distance', label: 'Distancia', icon: 'chamfer', prefix: 'C', world: first, min: 0.01 }];
  if (t.kind === 'hole') return [{ key: 'diameter', label: 'Diámetro', icon: 'hole', prefix: 'Ø', world: first, off: [46, -30], min: 0.1 }];
  if (t.kind === 'shell') return [{ key: 'thickness', label: 'Espesor', icon: 'shell', world: first, min: 0.01 }];
  if (t.kind === 'pushpull') return [{ key: 'distance', label: 'Distancia', icon: 'extrude', world: () => t.params.face, signed: true }];
  return [];
}
let runChain = Promise.resolve();
function runTool() {
  const t = S.tool; if (!t?.cmd) return Promise.resolve();
  runChain = runChain.then(async () => {
    if (S.tool !== t) return;
    S.busy++; app.classList.add('busy');
    try {
      if (t.ran) await cad.query('edit.restore_checkpoint', { checkpoint: t.cp, keep: true });
      t.ran = false;
      const result = await cad.run(t.cmd, t.params);
      t.ran = true; t.err = null; t.warn = result?.warning ?? null; t.name = result?.name;
    } catch (error) {
      t.err = cleanError(error);
      await cad.refresh();
    } finally { if (--S.busy === 0) app.classList.remove('busy'); }
    if (S.tool === t) renderUI();
  });
  return runChain;
}
async function applyTool() {
  const t = S.tool; if (!t) return;
  await runChain;
  if (t.cmd && (t.err || !t.ran)) return toast(t.err || 'Aún no hay nada que aplicar');
  if (t.cp != null) await guard(() => cad.query('edit.restore_checkpoint', { checkpoint: t.cp, forget: true }));
  S.tool = null; S.sel = null;
  renderUI();
  if (t.name) toast(`${t.name} aplicado`, true);
}
async function cancelTool() {
  const t = S.tool; if (!t) return;
  S.tool = null; S.mcard = null;
  await runChain;
  if (t.cp != null) await guard(() => cad.run('edit.restore_checkpoint', { checkpoint: t.cp }));
  renderUI();
}

// Editing a feature that exists: its inputs (timeline.inspect) are parameters, changed in place.
async function editFeature(name) {
  const entry = cad.timeline.find(f => f.name === name); if (!entry) return;
  if (/^sketch/i.test(entry.type)) return enterSketch({ edit: name });
  const info = await guard(() => cad.query('timeline.inspect', { feature: name })); if (!info) return;
  if (!info.inputs?.length) return toast('Esta operación no tiene valores editables aquí');
  if (S.tool) await cancelTool();
  const cp = await guard(() => cad.query('edit.checkpoint')); if (!cp) return;
  S.browser = W() > 600 ? S.browser : false;
  S.tool = { kind: 'edit', name, type: entry.type, inputs: info.inputs, cp: cp.checkpoint, err: info.error };
  renderUI();
}
function inputSpec(input) {
  const cur = () => cad.parameters.find(p => p.name === input.param);
  return { id: 'in:' + input.param, label: INPUT_LABEL[input.label] ?? input.label, iconName: featureLook(S.tool?.type)[1], val: cur()?.value ?? Number(input.expression), min: 0, signed: /taper|angle/i.test(input.label),
    get: () => cur()?.expression ?? input.expression,
    set: ex => guard(async () => {
      await cad.run('parameters.change', { name: input.param, expression: ex });
      const t = S.tool; if (t?.kind === 'edit') { const i = await cad.query('timeline.inspect', { feature: t.name }); t.err = i.error; t.inputs = i.inputs; }
      renderUI();
    }) };
}

// ================================================================ taps on the model
view.addEventListener('tap', ({ detail: { x, y } }) => {
  if (!S.ready || S.kp) return;
  const r = $('#gl').getBoundingClientRect(), lx = x - r.left, ly = y - r.top;
  hideTip();
  if (S.mode === 'sketch') return tapSketch(lx, ly);
  S.mcard = null;
  const t = S.tool;
  if (t?.kind?.endsWith('-pick')) {
    const base = t.kind.slice(0, -5), p = view.pick(x, y, base === 'fillet' || base === 'chamfer' ? 'edge' : 'face'); if (!p) return;
    S.tool = null;
    if (base === 'fillet') return startTool('fillet', { edges: [p.point], radius: '3' });
    if (base === 'chamfer') return startTool('chamfer', { edges: [p.point], distance: '2' });
    if (base === 'hole') return startTool('hole', { position: p.point, diameter: '6' });
    if (base === 'shell') return startTool('shell', { faces: [p.point], thickness: '2' });
    return;
  }
  if (t?.kind === 'plane') { const p = view.pick(x, y, 'face'); if (p) { S.tool = null; return enterSketch({ plane: { face: p.point }, onFace: true }); } return toast('Toca una cara plana o elige un plano'); }
  if (t?.kind === 'fillet' || t?.kind === 'chamfer') {
    const p = view.pick(x, y, 'edge'); if (!p) return toast('Toca una arista');
    const i = t.params.edges.findIndex(e => Math.hypot(e[0] - p.point[0], e[1] - p.point[1], e[2] - p.point[2]) < 0.5);
    if (i >= 0) { if (t.params.edges.length > 1) t.params.edges.splice(i, 1); } else t.params.edges.push(p.point);
    return runTool();
  }
  if (t?.kind === 'shell') {
    const p = view.pick(x, y, 'face'); if (!p) return;
    const i = t.params.faces.findIndex(f => Math.hypot(f[0] - p.point[0], f[1] - p.point[1], f[2] - p.point[2]) < 0.5);
    if (i >= 0) t.params.faces.splice(i, 1); else t.params.faces.push(p.point);
    return runTool();
  }
  if (t?.kind === 'hole') { const p = view.pick(x, y, 'face'); if (!p) return; t.params.position = p.point; return runTool(); }
  if (t?.kind === 'measure') { const p = view.pick(x, y, 'auto'); S.sel = p; view.setSelection(p ? [p] : []); return showMeasure(p, lx, ly); }
  if (t) return;
  const p = view.pick(x, y, 'auto');
  S.sel = p; S.selPt = p ? [lx, ly] : null;
  view.setSelection(p ? [p] : []);
  renderUI();
});
view.addEventListener('doubletap', () => { if (S.mode === 'model' && !S.tool) view.fit(); });

async function showMeasure(p, x, y) {
  const m = await guard(() => cad.query('inspect.measure', p?.body ? { bodies: [p.body] } : {})); if (!m) return;
  const b = m.bodies?.[0];
  let html = '';
  if (p?.kind === 'face') html += `<b>Cara de ${esc(p.body)}</b><br><span>Punto</span> ${p.point.map(nfmt).join(', ')}<br><span>Normal</span> ${p.normal.map(v => fmt(v)).join(', ')}<br>`;
  else if (p?.kind === 'edge') html += `<b>Arista de ${esc(p.body)}</b><br><span>Punto</span> ${p.point.map(nfmt).join(', ')}<br>`;
  if (b) {
    const s = b.bbox.max.map((v, i) => v - b.bbox.min[i]);
    html += `${p ? '' : `<b>${esc(b.name)}</b><br>`}<span>Volumen</span> ${thousands(b.volume_mm3)} mm³<br><span>Caja</span> ${s.map(fmt).join(' × ')} mm<br><span>Masa</span> ${fmt(b.mass_g)} g`;
  } else if (!p) html = '<b>No hay cuerpos</b>';
  S.mcard = { html, x, y }; renderUI();
}

function quickActions(p) {
  if (!p) return [];
  const A = (ic, label, act) => ({ ic, label, act });
  if (p.kind === 'edge') return [A('fillet', 'Redondeo', 'q-fillet'), A('chamfer', 'Chaflán', 'q-chamfer'), A('measure', 'Medir', 'q-measure')];
  return [A('sketch', 'Croquis aquí', 'q-sketch'), A('extrude', 'Empujar o tirar', 'q-pushpull'), A('hole', 'Agujero', 'q-hole'), A('shell', 'Vaciar desde aquí', 'q-shell'), A('measure', 'Medir', 'q-measure')];
}

async function activateTool(id) {
  const info = toolInfo(id);
  if (S.sheet === 'alltools') S.sheet = null;
  if (!info[4]) return showTip(id, true);
  if (S.mode === 'sketch') return setSkTool(id);
  const sel = S.sel;
  const pick = (kind, msg) => { S.tool = { kind: kind + '-pick' }; S.sel = null; view.setSelection([]); renderUI(); toast(msg); };
  switch (id) {
    case 'sketch': if (sel?.kind === 'face') return enterSketch({ plane: { face: sel.point }, onFace: true }); return startTool('plane');
    case 'extrude': return extrudeLastSketch();
    case 'fillet': if (sel?.kind === 'edge') return startTool('fillet', { edges: [sel.point], radius: '3' }); return pick('fillet', 'Toca la arista que quieres redondear');
    case 'chamfer': if (sel?.kind === 'edge') return startTool('chamfer', { edges: [sel.point], distance: '2' }); return pick('chamfer', 'Toca la arista que quieres achaflanar');
    case 'hole': if (sel?.kind === 'face') return startTool('hole', { position: sel.point, diameter: '6' }); return pick('hole', 'Toca la cara donde va el agujero');
    case 'shell': if (sel?.kind === 'face') return startTool('shell', { faces: [sel.point], thickness: '2' }); return pick('shell', 'Toca la cara que queda abierta');
    case 'measure': { const pt = S.selPt ?? [W() / 2, H() / 2]; await startTool('measure'); S.sel = sel; if (sel) view.setSelection([sel]); return showMeasure(sel, pt[0], pt[1]); }
    case 'delete': S.browser = true; renderUI(); return toast('Toca ⋯ en una operación para eliminarla');
  }
}

async function sketchFrame(name) {
  const d = await cad.query('sketch.inspect', name ? { sketch: name } : {});
  const wp = d.world_plane ?? d.plane;
  return { data: d, frame: { origin: wp.origin, xDir: wp.x_dir, yDir: wp.y_dir, normal: norm3(cross3(wp.x_dir, wp.y_dir)) } };
}
// Extrude the profiles of a sketch (by default the newest one).
async function extrudeLastSketch(opts = {}) {
  const name = opts.sketch ?? cad.timeline.filter(f => /^sketch/i.test(f.type)).at(-1)?.name;
  if (!name) return toast('Dibuja primero un croquis');
  const got = await guard(() => sketchFrame(name)); if (!got) return;
  const { data, frame } = got;
  let profiles = data.profiles ?? [];
  if (opts.curves) profiles = profiles.filter(p => p.curves.every(c => opts.curves.includes(c)));
  if (!profiles.length) return toast('El croquis no tiene perfiles cerrados');
  const big = profiles.reduce((a, b) => (b.area_mm2 > a.area_mm2 ? b : a));
  const c = big.centroid_sketch;
  const anchor = { o: add3(add3(frame.origin, frame.xDir, c[0]), frame.yDir, c[1]), n: frame.normal };
  const p = { sketch: name, distance: '10', operation: view.bodies.children.length ? 'join' : 'new', direction: 'positive' };
  if (opts.curves) p.profiles = profiles.map(q => ({ curves: q.curves }));
  await startTool('extrude', p, { anchor, onFace: !!opts.onFace, flipped: false });
}

// ================================================================ sketch mode
async function enterSketch(target) {
  if (S.tool) await cancelTool();
  closeOverlays();
  const ok = await guard(async () => {
    if (target.edit) await cad.run('sketch.edit', { sketch: target.edit });
    else await cad.run('sketch.create', { plane: target.plane });
    return true;
  });
  if (!ok) return;
  const { data, frame } = await sketchFrame();
  S.mode = 'sketch'; S.sel = null; S.browser = false; view.setSelection([]);
  S.sk = { name: data.name, frame, data, glyphs: [], tool: null, pts: [], sel: [], cur: null, isNew: !target.edit, onFace: !!target.onFace, created: [] };
  await refreshSketch();
  view.panOnly = true;
  view.view(sketchViewDir(frame)); view.fit();
  applyDisplay(); renderUI();
}
// Look at the sketch from the side where its x axis runs to the right on screen.
function sketchViewDir(f) {
  const n = f.normal;
  if (Math.abs(n[2]) > 0.999) return n;
  const th = Math.atan2(n[1], n[0]), right = [-Math.sin(th), Math.cos(th), 0];
  return dot3(right, f.xDir) < 0 ? n.map(x => -x) : n;
}
async function refreshSketch() {
  if (!S.sk) return;
  const [data, g] = await Promise.all([cad.query('sketch.inspect'), cad.query('sketch.glyphs')]);
  if (!S.sk) return;
  S.sk.data = data; S.sk.glyphs = g.glyphs ?? [];
  const ids = new Set([...data.curves.map(c => c.id), ...data.points.map(p => p.id)]);
  S.sk.sel = S.sk.sel.filter(id => ids.has(id));
  renderUI();
}
function leaveSketch() {
  S.mode = 'model'; S.sk = null; view.panOnly = false;
  view.view('iso'); view.fit(); applyDisplay();
}
async function finishSketch() {
  const sk = S.sk; if (!sk) return;
  const profiles = sk.data.profiles?.length ?? 0;
  const done = await guard(() => cad.run('sketch.finish')); if (!done) return;
  leaveSketch(); renderUI();
  if (sk.isNew && profiles) await extrudeLastSketch({ sketch: sk.name, curves: sk.onFace ? sk.created : undefined, onFace: sk.onFace });
}
async function cancelSketch() {
  await guard(() => cad.run('sketch.cancel'));
  leaveSketch(); renderUI();
}
function setSkTool(t) { const sk = S.sk; sk.tool = sk.tool === t ? null : t; sk.pts = []; sk.cur = null; if (t) sk.sel = []; renderUI(); }

async function skRun(id, params) {
  const r = await guard(() => cad.run(id, params));
  if (r?.created) S.sk?.created.push(...(r.created.curves ?? []));
  await refreshSketch();
  return r;
}
async function tapSketch(x, y) {
  const sk = S.sk, t = sk.tool;
  if (!t) {
    const id = skHit(x, y);
    sk.sel = !id ? [] : sk.sel.includes(id) ? sk.sel.filter(s => s !== id) : [...sk.sel, id];
    return renderUI();
  }
  if (['trim', 'extend', 'offset', 'dimension', 'construction'].includes(t)) {
    const id = skHit(x, y, { points: false }); if (!id) return toast('Toca una curva');
    const at = screenToSk(x, y);
    if (t === 'trim') return skRun('sketch.trim', { curve: id, at });
    if (t === 'extend') return skRun('sketch.extend', { curve: id, at });
    if (t === 'offset') return skRun('sketch.offset', { curves: [id], distance: '3' });
    if (t === 'construction') return skRun('sketch.construction', { curves: [id] });
    const r = await skRun('sketch.dimension', { entities: [id] });
    const dimId = r?.created?.dimensions?.[0], spec = dimId && sketchSpecs().find(s => s.id === dimId);
    if (spec) openKeypad(spec);
    return;
  }
  if (t === 'skFillet') {
    const id = skHit(x, y); if (!id || skKind(id) !== 'point') return toast('Toca la esquina');
    return skRun('sketch.fillet', { point: id, radius: '3' });
  }
  const s = snapSk(x, y); if (!s) return;
  const p = s.p, a = sk.pts;
  if (t === 'point') return skRun('sketch.point', { point: p });
  if (t === 'line') {
    if (a.length && same2(a.at(-1), p)) { sk.pts = []; sk.cur = null; return renderUI(); }
    sk.pts = [p];
    if (a.length) return skRun('sketch.line', { points: [a.at(-1), p] });
    return renderUI();
  }
  const need = { rect: 2, circle: 2, polygon: 2, slot: 2, arc: 3 }[t];
  if (!need) return;
  sk.pts = [...a, p];
  if (sk.pts.length < need) return renderUI();
  const [p0, p1, p2] = sk.pts; sk.pts = []; sk.cur = null;
  const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  if (len < 1e-6) { renderUI(); return toast('Los puntos coinciden'); }
  if (t === 'rect') return skRun('sketch.rectangle.two_point', { p0, p1 });
  if (t === 'circle') return skRun('sketch.circle.center', { center: p0, diameter: fmt(2 * len) });
  if (t === 'polygon') return skRun('sketch.polygon.inscribed', { center: p0, radius: fmt(len), sides: 6, angle: fmt(Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI) });
  if (t === 'slot') return skRun('sketch.slot.center_to_center', { p0, p1, width: fmt(Math.max(1, len / 3)) });
  if (t === 'arc') return skRun('sketch.arc.three_point', { start: p0, end: p1, through: p2 });
}
view.addEventListener('hover', ({ detail: { x, y } }) => {
  if (S.mode !== 'sketch' || !S.sk?.tool || !S.sk.pts.length) return;
  const r = $('#gl').getBoundingClientRect();
  S.sk.cur = snapSk(x - r.left, y - r.top); view.requestRender();
});

function constraintChips() {
  const ids = S.sk.sel, kinds = ids.map(skKind), n = ids.length;
  const has = (k, c = 1) => kinds.filter(x => x === k).length === c;
  if (n === 1 && has('line')) return ['H', 'V', 'dim', 'fix', 'cons', 'del'];
  if (n === 1 && has('circle')) return ['dim', 'fix', 'cons', 'del'];
  if (n === 1) return ['fix', 'del'];
  if (n === 2 && has('line', 2)) return ['par', 'perp', 'eq', 'coll', 'dim', 'del'];
  if (n === 2 && has('circle', 2)) return ['conc', 'eq', 'tan', 'dim', 'del'];
  if (n === 2 && has('line') && has('circle')) return ['tan', 'dim', 'del'];
  if (n === 2 && has('point') && has('line')) return ['mid', 'coin', 'dim', 'del'];
  if (n === 2 && has('point', 2)) return ['coin', 'H', 'V', 'dim', 'del'];
  if (n === 2 && has('point') && has('circle')) return ['conc', 'coin', 'del'];
  return ['fix', 'del'];
}
async function applyConstraint(k) {
  const ids = S.sk.sel, [a, b] = ids, kinds = ids.map(skKind);
  const pt = ids[kinds.indexOf('point')], ln = ids[kinds.indexOf('line')];
  const cmds = {
    H: () => (ids.length === 1 ? ['sketch.constraint.horizontal', { line: a }] : ['sketch.constraint.horizontal', { points: [a, b] }]),
    V: () => (ids.length === 1 ? ['sketch.constraint.vertical', { line: a }] : ['sketch.constraint.vertical', { points: [a, b] }]),
    par: () => ['sketch.constraint.parallel', { a, b }], perp: () => ['sketch.constraint.perpendicular', { a, b }], eq: () => ['sketch.constraint.equal', { a, b }],
    coll: () => ['sketch.constraint.collinear', { a, b }], tan: () => ['sketch.constraint.tangent', { a, b }], conc: () => ['sketch.constraint.concentric', { a, b }],
    coin: () => ['sketch.constraint.coincident', { a, b }], mid: () => ['sketch.constraint.midpoint', { point: pt, line: ln }],
    fix: () => ['sketch.constraint.fix', { entities: ids }], cons: () => ['sketch.construction', { curves: ids }], del: () => ['sketch.delete', { entities: ids }],
    dim: () => ['sketch.dimension', { entities: ids }],
  };
  const [id, p] = cmds[k]();
  const r = await skRun(id, p);
  if (!r) return;
  S.sk.sel = [];
  if (k === 'dim') { const spec = sketchSpecs().find(s => s.id === r.created?.dimensions?.[0]); if (spec) openKeypad(spec); }
  renderUI();
}

// ================================================================ rendering
function renderUI() {
  if (!S.ready) return;
  renderTop(); renderRail(); renderBrowser(); renderBottom(); renderCtx(); renderSheet(); renderStatus();
  view.requestRender();
}
function renderTop() {
  const el = $('#top');
  el.style.maxWidth = S.mode === 'sketch' ? 'calc(100% - 24px)' : '';
  if (S.mode === 'sketch') {
    const d = S.sk.data, n = d.curves.filter(c => !c.construction).length;
    el.innerHTML = `<div class="card skpill">${icon('sketch')}<div style="min-width:0"><b style="font-size:14px;font-weight:650">${esc(S.sk.name)}</b><small style="display:block;font-size:11.5px;color:var(--muted);white-space:nowrap">${d.profiles?.length ?? 0} perfiles</small></div>`
      + (n ? `<span class="dof ${d.dof ? '' : 'ok'}">${d.dof ? d.dof + ' libres' : 'Definido'}</span>` : '')
      + `<button class="ib" data-act="glyphs" aria-pressed="${S.glyphs}" aria-label="Mostrar restricciones">${glyph(S.glyphs ? 'eye' : 'eyeOff')}</button>`
      + `<button class="ib" data-act="sk-cancel" aria-label="Descartar cambios del croquis">${glyph('x')}</button></div>`;
    return;
  }
  const n = cad.timeline.length;
  el.innerHTML = `<div class="card"><button class="ib" data-act="browser" aria-pressed="${S.browser}" aria-label="Navegador del modelo">${glyph('tree')}</button></div>`
    + `<div class="card doc"><div class="t"><b>Diseño</b><small>${S.saved ? 'Guardado' : 'Guardando…'}${n ? ' · ' + n + (n === 1 ? ' operación' : ' operaciones') : ''}</small></div></div>`;
}
function renderRail() {
  const el = $('#rail');
  el.style.display = S.mode === 'sketch' ? 'none' : '';
  el.innerHTML = `<button class="ib" data-act="fit" aria-label="Encuadrar">${glyph('home')}</button>`
    + `<button class="ib" data-act="params" aria-label="Parámetros">${glyph('sliders')}</button>`
    + `<button class="ib" data-act="display" aria-label="Visualización">${glyph('layers')}</button>`
    + `<button class="ib" data-act="export" aria-label="Archivo y exportar">${glyph('share')}</button>`;
}
function renderBrowser() {
  const el = $('#browser');
  el.hidden = !S.browser || S.mode === 'sketch';
  if (el.hidden) return;
  const st = cad.state ?? {};
  let h = `<div class="bh">Navegador<button class="ib" data-act="browser" aria-label="Cerrar navegador">${glyph('chevL')}</button></div>`;
  h += `<div class="grp">Cuerpos</div>` + (st.bodies ?? []).map(b => `<div class="row">${icon('union')}<span class="nm">${esc(b)}</span></div>`).join('');
  h += `<div class="grp">Historial</div>`;
  const marker = st.marker ?? 0;
  (st.timeline ?? []).forEach((f, i) => {
    const [, ic, label] = featureLook(f.type);
    h += `<div class="row ${f.suppressed || i >= marker ? 'sup' : ''} ${f.error ? 'err' : ''} ${S.open[f.name] ? 'on' : ''}"><button class="row" style="padding:0" data-act="edit-feat" data-id="${esc(f.name)}">${icon(ic)}<span class="nm">${esc(f.name)}</span><span class="val">${f.error ? '⚠ error' : esc(label)}</span></button>`
      + `<button class="eye" data-act="feat-more" data-id="${esc(f.name)}" aria-label="Más acciones de ${esc(f.name)}">${glyph('more')}</button></div>`;
    if (S.open[f.name]) h += `<div class="rowacts"><button class="chipbtn" data-act="feat-sup" data-id="${esc(f.name)}" aria-label="${f.suppressed ? 'Activar' : 'Suprimir'} ${esc(f.name)}">${f.suppressed ? 'Activar' : 'Suprimir'}</button><button class="chipbtn" data-act="feat-roll" data-id="${esc(f.name)}">Marcador aquí</button><button class="chipbtn danger" data-act="feat-del" data-id="${esc(f.name)}" aria-label="Eliminar ${esc(f.name)}">${glyph('trash')}Eliminar</button></div>`;
  });
  if (marker < (st.timeline?.length ?? 0)) h += `<div class="rowacts"><button class="chipbtn" data-act="roll-end">Reconstruir hasta el final</button></div>`;
  el.innerHTML = h;
}
// The dock holds the tools that work now; the grid button lists every tool, coming ones included.
function toolButtons(groups, active) {
  let h = '';
  groups.map(([g, items]) => [g, items.filter(t => t[4])]).filter(([, items]) => items.length).forEach(([, items], gi) => {
    if (gi) h += '<span class="sep"></span>';
    for (const [id, name] of items) h += `<button class="tb" data-act="tool" data-id="${id}" aria-label="${name}" aria-pressed="${active === id}">${icon(id)}</button>`;
  });
  return h;
}
function renderBottom() {
  const sk = S.mode === 'sketch', t = S.tool;
  const ur = `<div class="card ur"><button class="ib" data-act="undo" aria-label="Deshacer" ${cad.canUndo && !t ? '' : 'disabled'}>${glyph('undo')}</button><button class="ib" data-act="redo" aria-label="Rehacer" ${cad.canRedo && !t ? '' : 'disabled'}>${glyph('redo')}</button></div>`;
  let fab = '';
  if (sk) fab = `<button class="fab done" data-act="sk-finish" aria-label="Terminar croquis">${glyph('check')}</button>`;
  else if (!t) fab = `<button class="fab" data-act="fab-sketch" aria-label="Nuevo croquis">${glyph('pencil')}</button>`;
  $('#rowbar').innerHTML = (t && !sk ? '<span></span>' : ur) + '<div id="status"></div>' + (fab || '<span style="width:58px"></span>');
  const dw = $('#dockwrap');
  if (t && !sk) { dw.innerHTML = toolBar(); return; }
  dw.innerHTML = `<div id="dock" class="card"><div id="tools">${toolButtons(sk ? SKETCH_TOOLS : MODEL_TOOLS, sk ? S.sk.tool : null)}</div><button class="more" data-act="alltools" aria-label="Todas las herramientas">${glyph('grid')}</button></div>`;
}
function toolBar() {
  const t = S.tool, kindIcon = t.kind.replace('-pick', '').replace('pushpull', 'extrude');
  const info = toolInfo(t.kind === 'edit' ? featureLook(t.type)[1] : kindIcon);
  let opts = '', hint = info[3], title = info[1];
  const o = (act, id, ic, label, on) => `<button class="opt" data-act="${act}" data-id="${id}" aria-pressed="${!!on}" aria-label="${label}">${icon(ic)}</button>`;
  if (t.kind === 'extrude') {
    const op = t.params.operation, any = cad.state?.bodies?.length > 0;
    opts = (any ? o('ex-op', 'join', 'join', 'Unir al cuerpo', op === 'join') + o('ex-op', 'cut', 'cut', 'Cortar', op === 'cut') : '') + o('ex-op', 'new', 'newBody', 'Cuerpo nuevo', op === 'new') + o('ex-flip', '', 'flip', 'Invertir dirección', t.flipped);
    hint = op === 'cut' ? 'Corta · arrastra la flecha' : 'Arrastra la flecha o toca el valor';
  }
  if (t.kind === 'fillet' || t.kind === 'chamfer') {
    opts = o('fl-type', 'fillet', 'fillet', 'Redondeo', t.kind === 'fillet') + o('fl-type', 'chamfer', 'chamfer', 'Chaflán', t.kind === 'chamfer');
    const n = t.params.edges.length; hint = `${n} ${n === 1 ? 'arista' : 'aristas'} · toca más`;
  }
  if (t.kind === 'shell') { const n = t.params.faces.length; hint = `${n} ${n === 1 ? 'cara abierta' : 'caras abiertas'} · toca más`; }
  if (t.kind === 'hole') hint = 'Toca otra cara para moverlo';
  if (t.kind === 'pushpull') { title = 'Empujar o tirar'; hint = 'Negativo corta hacia dentro'; }
  if (t.kind === 'measure') hint = 'Toca caras, aristas o el cuerpo';
  if (t.kind.endsWith('-pick')) hint = /^(fillet|chamfer)/.test(t.kind) ? 'Toca una arista' : 'Toca una cara';
  if (t.kind === 'plane') { title = 'Croquis'; hint = 'Toca una cara plana o elige un plano'; opts = ['XY', 'XZ', 'YZ'].map(k => `<button class="opt" style="width:auto;padding:0 10px;font-weight:700;font-size:13px;color:#8A5300" data-act="plane-pick" data-id="${k}">${k}</button>`).join(''); }
  if (t.kind === 'edit') {
    title = t.name; hint = 'Toca un valor para cambiarlo';
    opts = t.inputs.map(inp => { const s = inputSpec(inp), ex = s.get(); return `<button class="opt" style="width:auto;padding:0 10px;font-weight:650;font-size:14px;font-variant-numeric:tabular-nums" data-act="edit-input" data-id="${esc(inp.param)}" aria-label="${esc(s.label)}"><span style="color:var(--muted);margin-right:4px">${esc(s.label)}</span>${isParam(ex) ? `<span class="pchip" style="height:22px;padding:0 6px;font-size:12px;margin-right:4px">${esc(ex)}</span>` : ''}${nfmt(s.val)}</button>`; }).join('');
  }
  if (t.warn) hint = `<span style="color:#B26B00">${esc(t.warn)}</span>`;
  if (t.err) hint = `<span style="color:var(--red)">⚠ ${esc(t.err)}</span>`;
  const needsApply = t.cp != null;
  const head = `<div class="ti">${icon(t.kind === 'edit' ? featureLook(t.type)[1] : t.kind === 'plane' ? 'sketch' : kindIcon)}<div style="min-width:0"><b>${esc(title)}</b><small>${hint}</small></div></div>`;
  const go = `<button class="go no" data-act="tool-cancel" aria-label="${needsApply ? 'Cancelar' : 'Cerrar'}">${glyph('x')}</button>` + (needsApply ? `<button class="go yes" data-act="tool-apply" aria-label="Aplicar" ${t.err ? 'disabled' : ''}>${glyph('check')}</button>` : '');
  if (opts && W() < 430) return `<div class="card optrow">${opts}</div><div class="card toolbar">${head}${go}</div>`;
  return `<div class="card toolbar">${head}${opts ? `<div class="opts">${opts}</div>` : ''}${go}</div>`;
}
function renderStatus() {
  const el = $('#status'); if (!el) return;
  let s = '';
  if (S.mode === 'sketch') {
    const sk = S.sk, t = sk.tool, n = sk.pts.length;
    const steps = { rect: ['la <b>primera esquina</b>', 'la <b>esquina opuesta</b>'], circle: ['el <b>centro</b>', 'el <b>borde</b>'], polygon: ['el <b>centro</b>', 'un <b>vértice</b>'],
      slot: ['el <b>primer centro</b>', 'el <b>segundo centro</b>'], arc: ['el <b>inicio</b>', 'el <b>final</b>', 'un <b>punto del arco</b>'], line: ['el <b>inicio</b>', 'el <b>siguiente punto</b>'] };
    if (steps[t]) s = 'Toca ' + steps[t][Math.min(n, steps[t].length - 1)];
    else if (t === 'point') s = 'Toca donde va el <b>punto</b>';
    else if (t === 'skFillet') s = 'Toca una <b>esquina</b>';
    else if (t) s = 'Toca una <b>curva</b>';
    else if (!sk.sel.length) s = sk.data.curves.length ? 'Toca una curva para ver sus <b>restricciones</b>' : 'Elige una herramienta de <b>dibujo</b>';
  } else if (!S.tool) s = S.sel ? '' : 'Toca una <b>cara</b> o una <b>arista</b>';
  el.innerHTML = s;
}
function renderCtx() {
  const el = $('#ctx');
  let items = [], label = '';
  if (S.mode === 'model' && !S.tool && S.sel) { items = quickActions(S.sel); label = `${S.sel.kind === 'edge' ? 'Arista' : 'Cara'} de ${esc(S.sel.body)}`; }
  if (S.mode === 'sketch' && S.sk.sel.length && !S.sk.tool) {
    const names = { line: 'Línea', circle: 'Círculo', point: 'Punto' };
    label = S.sk.sel.map(id => (S.sk.data.curves.find(q => q.id === id)?.type === 'arc' ? 'Arco' : names[skKind(id)])).join(' + ');
    items = constraintChips().map(k => ({ ic: CONSTRAINTS[k][0], label: CONSTRAINTS[k][1], act: 'con', id: k }));
  }
  if (!items.length && !label) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<div class="ctxlbl">${label}</div>` + (items.length ? `<div class="card ctxbar">${items.map(it => `<button class="tb" data-act="${it.act}" data-id="${it.id || ''}" data-ic="${it.ic}" aria-label="${esc(it.label)}">${icon(it.ic)}</button>`).join('')}</div>` : '');
  const w = el.offsetWidth, h = el.offsetHeight;
  let x, y;
  if (S.mode === 'model' && S.selPt) { x = S.selPt[0] - w / 2; y = S.selPt[1] - h - 34; if (y < 70) y = S.selPt[1] + 34; }
  else { x = (W() - w) / 2; y = H() - 160 - h; }
  x = Math.max(8, Math.min(W() - w - 8, x)); y = Math.max(64, Math.min(H() - 170 - h, y));
  el.style.left = x + 'px'; el.style.top = y + 'px';
}
function renderSheet() {
  const sh = $('#sheet'), sc = $('#scrim');
  if (!S.sheet) { sh.hidden = true; sc.hidden = true; return; }
  sh.hidden = false; sc.hidden = S.sheet === 'keypad';
  const head = (g, title) => `<div class="sh">${g}<b>${title}</b><button class="ib" data-act="sheet-close" aria-label="Cerrar">${glyph('x')}</button></div>`;
  if (S.sheet === 'keypad') {
    const kp = S.kp, r = kpEval(kp.expr), s = kp.spec;
    const lowOk = !r.ok || s.signed || r.v >= (s.min || 0);
    const self = isParam(kp.start) ? kp.start.trim() : null;
    const keys = [['7', '8', '9', 'back'], ['4', '5', '6', '/'], ['1', '2', '3', '*'], ['.', '0', '-', '+']];
    const lab = { back: glyph('backspace'), '/': '÷', '*': '×', '-': '−' };
    const res = r.ok ? (lowOk ? '= ' + nfmt(r.v) : 'Mínimo ' + (s.min || 0)) : kp.expr ? esc(r.err) + ' · lo comprobará el motor' : '';
    sh.innerHTML = `<div class="sh">${icon(s.iconName || 'dimension')}<b>${esc(s.label)}</b><button class="ib" data-act="kp-cancel" aria-label="Cancelar">${glyph('x')}</button></div>`
      + `<div class="kdisp"><div class="ex">${esc(kp.expr.replace(/\*/g, '×').replace(/\//g, '÷'))}<i></i></div><div class="res ${r.ok && lowOk ? '' : 'bad'}">${res}</div></div>`
      + `<div class="pchips">${params().filter(p => p.name !== self).map(p => `<button class="pchip" data-act="kp" data-id="${esc(p.name)}">${esc(p.name)}<span>${fmt(p.value)}</span></button>`).join('')}<button class="pchip" data-act="kp" data-id="(">(</button><button class="pchip" data-act="kp" data-id=")">)</button></div>`
      + `<div class="keys">${keys.flat().map(k => `<button class="key ${/[\d.]/.test(k) ? '' : 'op'}" data-act="kp" data-id="${k}" aria-label="${k === 'back' ? 'Borrar' : k}">${lab[k] || k}</button>`).join('')}`
      + `<button class="key op" data-act="kp" data-id="clear" aria-label="Borrar todo">C</button><button class="key op" data-act="kp-param" aria-label="Guardar como parámetro" style="font-size:13px;font-weight:650;line-height:1.1">Nuevo<br>parám.</button><button class="key ok" data-act="kp-apply" ${kp.expr.trim() && lowOk ? '' : 'disabled'}>Aplicar</button></div>`;
    return;
  }
  if (S.sheet === 'params') {
    sh.innerHTML = head(glyph('sliders'), 'Parámetros')
      + params().map(p => `<div class="prow"><span class="pn">${esc(p.name)}</span><span class="pd"><b>${esc(p.comment || '')}</b>${/^[\d.]+(\s*mm)?$/.test(p.expression) ? '' : '= ' + esc(p.expression)}</span><button class="pv ${p.error ? 'bad' : ''}" data-act="param-edit" data-id="${esc(p.name)}" aria-label="Editar ${esc(p.name)}">${p.error ? '⚠' : fmt(p.value)}<small>${esc(p.unit ?? 'mm')}</small></button></div>`).join('')
      + `<div style="padding-top:10px"><button class="chipbtn" data-act="param-new">${glyph('plus')}Nuevo parámetro</button></div>`;
    return;
  }
  if (S.sheet === 'display') {
    const b = (k, ic, l) => `<button data-act="disp" data-id="${k}" aria-pressed="${S.display === k}">${icon(ic)}${l}</button>`;
    sh.innerHTML = head(glyph('layers'), 'Visualización')
      + `<div class="disp">${b('shaded', 'appearance', 'Sombreado')}${b('wire', 'select', 'Aristas')}${b('xray', 'section', 'Rayos X')}</div>`
      + `<div style="display:flex;gap:8px;margin-top:10px"><button class="chipbtn" data-act="grid" aria-pressed="${S.grid}">${glyph('grid')}Rejilla ${S.grid ? 'sí' : 'no'}</button><button class="chipbtn" data-act="glyphs">${glyph('eye')}Restricciones ${S.glyphs ? 'sí' : 'no'}</button></div>`;
    return;
  }
  if (S.sheet === 'export') {
    const b = (ic, id, l, s) => `<button class="expbtn" data-act="exp" data-id="${id}">${icon(ic)}<span>${l}<small>${s}</small></span></button>`;
    sh.innerHTML = head(glyph('share'), 'Archivo')
      + `<div class="expgrid">${b('fileStl', 'stl', 'STL', 'Malla para imprimir')}${b('file3mf', '3mf', '3MF', 'Malla con unidades')}${b('fileStep', 'step', 'STEP', 'Sólido para otro CAD')}${b('print3d', 'design', 'Diseño', 'Guardar para seguir editando')}</div>`
      + `<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><label class="chipbtn">${glyph('plus')}Abrir diseño<input type="file" id="openfile" accept=".json,.sc,application/json" hidden></label><button class="chipbtn" data-act="demo">Pieza de ejemplo</button><button class="chipbtn danger" data-act="new">${glyph('trash')}Diseño vacío</button></div>`;
    $('#openfile').onchange = async e => { const file = e.target.files[0]; if (!file) return; S.sheet = null; await guard(async () => { await cad.load(await file.text()); view.fit(); }); renderUI(); };
    return;
  }
  if (S.sheet === 'alltools') {
    const groups = S.mode === 'sketch' ? SKETCH_TOOLS : MODEL_TOOLS;
    sh.innerHTML = head(glyph('grid'), S.mode === 'sketch' ? 'Herramientas de croquis' : 'Herramientas')
      + groups.map(([g, items]) => `<div class="allgrp">${g}</div><div class="allgrid">${items.map(([id, name, , , live]) => `<button class="allbtn ${live ? '' : 'na'}" data-act="tool" data-id="${id}">${icon(id)}${name}</button>`).join('')}</div>`).join('')
      + (S.mode === 'sketch' ? `<div class="allgrp">Restricciones (salen al tocar curvas)</div><div class="allgrid">${['H', 'V', 'coin', 'conc', 'tan', 'perp', 'par', 'eq', 'mid', 'coll', 'fix'].map(k => `<div class="allbtn">${icon(CONSTRAINTS[k][0])}${CONSTRAINTS[k][1]}</div>`).join('')}</div>` : '');
  }
}
function closeOverlays() { S.sheet = null; S.kp = null; hideTip(); }

// ================================================================ actions
let toastT = 0;
function toast(msg, withUndo) {
  const el = $('#toast'); el.innerHTML = esc(msg) + (withUndo ? ' <button data-act="undo">Deshacer</button>' : '');
  el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), withUndo ? 4200 : 2600);
}
const FILE_FORMATS = { stl: 'diseño.stl', '3mf': 'diseño.3mf', step: 'diseño.step' };
async function exportFile(id) {
  S.sheet = null; renderUI();
  await guard(async () => {
    const result = id === 'design' ? await shareFile('diseño.json', await cad.save()) : await shareFile(FILE_FORMATS[id], await cad.exportBytes(id));
    toast(result.saved ? `Guardado en ${result.saved}` : `Descargado ${result.downloaded}`);
  });
}
async function history(step) {
  if (S.tool) return;
  await guard(() => (step < 0 ? cad.undo() : cad.redo()));
  if (S.mode === 'sketch') await refreshSketch(); else renderUI();
}
app.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  if (b._lp) { b._lp = false; return; }
  const a = b.dataset.act, id = b.dataset.id, sel = S.sel;
  switch (a) {
    case 'undo': return history(-1);
    case 'redo': return history(1);
    case 'browser': S.browser = !S.browser; return renderUI();
    case 'fit': return view.fit();
    case 'params': case 'display': case 'export': case 'alltools': S.sheet = a; return renderUI();
    case 'sheet-close': S.sheet = null; return renderUI();
    case 'cube': view.view(b.dataset.n.split(',').map(Number)); return view.fit();
    case 'tool': return activateTool(id);
    case 'fab-sketch': return activateTool('sketch');
    case 'sk-finish': return finishSketch();
    case 'sk-cancel': return cancelSketch();
    case 'glyphs': S.glyphs = !S.glyphs; return renderUI();
    case 'grid': S.grid = !S.grid; applyDisplay(); return renderUI();
    case 'disp': S.display = id; applyDisplay(); return renderUI();
    case 'tool-apply': return applyTool();
    case 'tool-cancel': if (S.tool?.cp != null) return cancelTool(); S.tool = null; S.mcard = null; view.setSelection([]); return renderUI();
    case 'ex-op': {
      const t = S.tool; t.params.operation = id;
      t.params.direction = (id === 'cut' && t.onFace) !== t.flipped ? 'negative' : 'positive';
      return runTool();
    }
    case 'ex-flip': { const t = S.tool; t.flipped = !t.flipped; t.params.direction = t.params.direction === 'negative' ? 'positive' : 'negative'; return runTool(); }
    case 'fl-type': {
      const t = S.tool; if (t.kind === id) return;
      const v = t.params.radius ?? t.params.distance;
      t.kind = id; t.cmd = id === 'fillet' ? 'solid.fillet' : 'solid.chamfer';
      t.params = id === 'fillet' ? { edges: t.params.edges, radius: v } : { edges: t.params.edges, distance: v };
      t.values = toolValues(t); return runTool();
    }
    case 'plane-pick': S.tool = null; return enterSketch({ plane: id });
    case 'edit-input': return openKeypad(inputSpec(S.tool.inputs.find(i => i.param === id)));
    case 'q-sketch': return enterSketch({ plane: { face: sel.point }, onFace: true });
    case 'q-pushpull': return startTool('pushpull', { face: sel.point, distance: '5' });
    case 'q-hole': return startTool('hole', { position: sel.point, diameter: '6' });
    case 'q-shell': return startTool('shell', { faces: [sel.point], thickness: '2' });
    case 'q-measure': return activateTool('measure');
    case 'q-fillet': return startTool('fillet', { edges: [sel.point], radius: '3' });
    case 'q-chamfer': return startTool('chamfer', { edges: [sel.point], distance: '2' });
    case 'con': return applyConstraint(id);
    case 'kp': return kpInput(id);
    case 'kp-apply': return kpApply();
    case 'kp-cancel': return kpCancel();
    case 'kp-param': return kpMakeParam();
    case 'edit-feat': return editFeature(id);
    case 'feat-more': S.open[id] = !S.open[id]; return renderBrowser();
    case 'feat-sup': return guard(() => cad.run('timeline.suppress', { feature: id }));
    case 'feat-roll': return guard(() => cad.run('timeline.roll_to', { feature: id }));
    case 'roll-end': return guard(() => cad.run('timeline.roll_to', { position: 'end' }));
    case 'feat-del': S.open[id] = false; return guard(async () => { await cad.run('timeline.delete', { feature: id }); toast(`${id} eliminado`, true); });
    case 'param-edit': {
      const p = cad.parameters.find(q => q.name === id);
      return openKeypad({ id: 'param:' + id, label: `${p.name}${p.comment ? ' · ' + p.comment : ''}`, iconName: 'dimension', min: -Infinity, signed: true,
        get: () => cad.parameters.find(q => q.name === id)?.expression, set: ex => guard(async () => { await cad.run('parameters.change', { name: id, expression: ex }); renderUI(); }) });
    }
    case 'param-new': {
      let i = params().length + 1; while (cad.parameters.some(p => p.name === 'P' + i)) i++;
      return guard(async () => { await cad.run('parameters.add', { name: 'P' + i, expression: '10', comment: 'Nuevo' }); renderUI(); });
    }
    case 'exp': return exportFile(id);
    case 'demo': S.sheet = null; await guard(buildDemo); view.fit(); return renderUI();
    case 'new': S.sheet = null; await guard(async () => { await cad.reset(); await autosave.clear(); }); return renderUI();
  }
});
$('#scrim').addEventListener('click', () => { S.sheet = null; renderUI(); });
window.addEventListener('keydown', e => {
  if (S.kp) {
    if (/^[\d.+\-*/()]$/.test(e.key) || /^[A-Za-z_]$/.test(e.key)) { kpInput(e.key); e.preventDefault(); }
    else if (e.key === 'Backspace') kpInput('back');
    else if (e.key === 'Enter') kpApply();
    else if (e.key === 'Escape') kpCancel();
    return;
  }
  if (e.key === 'Escape') { if (S.tool) cancelTool(); else if (S.mode === 'sketch' && S.sk.tool) setSkTool(null); else if (S.sel) { S.sel = null; view.setSelection([]); renderUI(); } }
  if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); history(e.shiftKey ? 1 : -1); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.mode === 'sketch' && S.sk.sel.length) applyConstraint('del');
});

// long press = what does this do
let tipT = 0;
function showTip(id, na) {
  const [, name, desc, how, live] = toolInfo(id);
  const el = $('#tip'); el.hidden = false;
  el.innerHTML = `${icon(id)}<div><b>${name}</b><p>${desc}</p><em class="${live ? '' : 'na'}">${live ? how : 'Llega en una próxima versión'}</em></div>`;
  clearTimeout(tipT); tipT = setTimeout(hideTip, na ? 2600 : 4000);
}
function hideTip() { $('#tip').hidden = true; }
app.addEventListener('pointerdown', e => {
  const b = e.target.closest('.tb, .allbtn'); if (!b) return;
  const id = b.dataset.ic || b.dataset.id; if (!id) return;
  const t = setTimeout(() => { b._lp = true; showTip(id); }, 430);
  const clear = () => { clearTimeout(t); window.removeEventListener('pointerup', clear); window.removeEventListener('pointercancel', clear); };
  window.addEventListener('pointerup', clear); window.addEventListener('pointercancel', clear);
});
app.addEventListener('contextmenu', e => e.preventDefault());

// For automated checks (Playwright) and debugging on a device.
window.__cad = { cad, view, S, activateTool, enterSketch, finishSketch, tapSketch, applyTool, cancelTool, startTool, editFeature, openKeypad, kpInput, kpApply, sketchSpecs, applyConstraint, setSkTool, sp, renderUI, buildDemo };
