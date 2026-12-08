import * as THREE from 'three';
import { icon, glyph } from './icons.js';
import * as M from './model.js';
import './style.css';

const $ = s => document.querySelector(s);
const clone = o => JSON.parse(JSON.stringify(o));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = M.fmt;
const nfmt = n => fmt(n).replace('-', '−');
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const app = $('#app');

// ================================================================ tool catalogue
// [id, name, what it does, how to use it, simulated here?]
const MODEL_TOOLS = [
  ['Crear', [['sketch', 'Croquis', 'Dibuja un perfil 2D sobre un plano o una cara plana.', 'Toca un plano o una cara', 1],
    ['extrude', 'Extruir', 'Da espesor a un perfil o empuja una cara existente.', 'Arrastra la flecha o toca el valor', 1],
    ['revolve', 'Revolución', 'Gira un perfil alrededor de un eje para crear piezas de torno.', 'Elige perfil y eje'],
    ['sweep', 'Barrido', 'Lleva un perfil a lo largo de una trayectoria.', 'Elige perfil y trayectoria'],
    ['loft', 'Transición', 'Une dos o más perfiles con una superficie suave.', 'Toca los perfiles en orden']]],
  ['Modificar', [['fillet', 'Redondeo', 'Redondea aristas.', 'Toca aristas y arrastra el valor', 1],
    ['chamfer', 'Chaflán', 'Corta una arista en bisel.', 'Toca aristas y arrastra el valor', 1],
    ['shell', 'Vaciado', 'Vacía el cuerpo y deja paredes de un espesor.', 'Toca la cara que queda abierta'],
    ['hole', 'Agujero', 'Taladro pasante en una cara plana.', 'Toca donde va el centro', 1],
    ['draft', 'Desmoldeo', 'Inclina caras para poder desmoldar.', 'Toca caras y fija el ángulo']]],
  ['Combinar', [['union', 'Unir', 'Fusiona cuerpos en uno.', 'Toca los cuerpos'], ['subtract', 'Restar', 'Quita un cuerpo de otro.', 'Toca el cuerpo y la herramienta'],
    ['intersect', 'Intersecar', 'Deja solo el volumen común.', 'Toca los cuerpos'], ['split', 'Dividir', 'Corta un cuerpo con un plano o una cara.', 'Toca cuerpo y plano']]],
  ['Transformar', [['move', 'Mover', 'Desplaza o gira cuerpos con un manipulador.', 'Toca un cuerpo'], ['patternLinear', 'Patrón lineal', 'Repite en filas y columnas.', 'Elige objeto y dirección'],
    ['patternCircular', 'Patrón circular', 'Repite alrededor de un eje.', 'Elige objeto y eje'], ['mirror', 'Simetría', 'Refleja respecto a un plano.', 'Elige objeto y plano']]],
  ['Inspeccionar', [['measure', 'Medir', 'Muestra medidas de caras, aristas, agujeros y del cuerpo.', 'Toca lo que quieras medir', 1],
    ['section', 'Sección', 'Corta la vista con un plano para ver el interior.', 'Arrastra el plano'], ['plane', 'Plano', 'Crea un plano de referencia.', 'Toca una cara y desplaza'],
    ['delete', 'Eliminar', 'Borra la operación que creó lo que tocas.', 'Toca una cara o un agujero', 1]]],
];
const SKETCH_TOOLS = [
  ['Dibujar', [['line', 'Línea', 'Segmentos encadenados.', 'Toca puntos; toca el inicio para cerrar', 1], ['rect', 'Rectángulo', 'Rectángulo por dos esquinas.', 'Toca o arrastra de esquina a esquina', 1],
    ['circle', 'Círculo', 'Círculo por centro y radio.', 'Toca el centro y luego el borde', 1], ['arc', 'Arco', 'Arco por tres puntos.', 'Inicio, fin y un punto del arco'],
    ['spline', 'Spline', 'Curva suave por puntos.', 'Toca los puntos de paso'], ['slot', 'Ranura', 'Ranura recta por dos centros.', 'Toca los dos centros'],
    ['polygon', 'Polígono', 'Polígono regular.', 'Toca centro y vértice'], ['point', 'Punto', 'Punto de referencia.', 'Toca donde va', 1]]],
  ['Editar', [['trim', 'Recortar', 'Borra el tramo entre cruces.', 'Toca el tramo'], ['extend', 'Alargar', 'Alarga hasta la siguiente curva.', 'Toca el extremo'],
    ['offset', 'Desfase', 'Copia paralela a una distancia.', 'Toca y arrastra'], ['skFillet', 'Empalme', 'Redondea una esquina del croquis.', 'Toca la esquina'], ['skMirror', 'Simetría', 'Refleja respecto a una línea.', 'Elige curvas y eje']]],
  ['Anotar', [['dimension', 'Cota', 'Añade la cota que corresponde a lo que tocas.', 'Toca una línea, un círculo o un rectángulo', 1], ['construction', 'Construcción', 'Convierte en geometría auxiliar.', 'Toca curvas', 1]]],
];
const CONSTRAINTS = {
  H: ['cHorizontal', 'Horizontal'], V: ['cVertical', 'Vertical'], fix: ['cFix', 'Fijar'], coin: ['cCoincident', 'Coincidente'], conc: ['cConcentric', 'Concéntrico'],
  tan: ['cTangent', 'Tangente'], perp: ['cPerpendicular', 'Perpendicular'], par: ['cParallel', 'Paralela'], eq: ['cEqual', 'Igual'], mid: ['cMidpoint', 'Punto medio'],
  sym: ['cSymmetric', 'Centrar en el origen'], dim: ['dLinear', 'Cota'], cons: ['construction', 'Construcción'], del: ['delete', 'Eliminar'], sq: ['cEqual', 'Cuadrado'],
};
const toolInfo = id => { for (const [, items] of MODEL_TOOLS.concat(SKETCH_TOOLS)) for (const t of items) if (t[0] === id) return t; for (const k in CONSTRAINTS) if (CONSTRAINTS[k][0] === id) return [id, CONSTRAINTS[k][1], '', '', 1]; return [id, id, '', '', 1]; };

// ================================================================ state
const S = {
  doc: M.initialDoc(), E: null, undo: [], redo: [],
  mode: 'model', sel: null, selPt: null, tool: null, sk: null, kp: null, sheet: null,
  browser: false, open: {}, vis: {}, display: 'shaded', glyphs: true, grid: true, mcard: null,
};
window.__glyph = { S };
const doc = () => (S.tool && S.tool.draft) || S.doc;
const findF = (id, d = doc()) => d.feats.find(f => f.id === id);
function nextId(base, d = doc()) { d.n[base] = (d.n[base] || 0) + 1; return base + d.n[base]; }
function pushUndo(label) { S.undo.push({ doc: clone(S.doc), label }); if (S.undo.length > 80) S.undo.shift(); S.redo = []; }
function commit(label, fn) { pushUndo(label); fn(S.doc); rebuild(); renderUI(); }
function undo() { if (!S.undo.length || S.tool) return; const u = S.undo.pop(); S.redo.push({ doc: clone(S.doc), label: u.label }); S.doc = u.doc; afterHistory('Deshecho: ' + u.label); }
function redo() { if (!S.redo.length || S.tool) return; const r = S.redo.pop(); S.undo.push({ doc: clone(S.doc), label: r.label }); S.doc = r.doc; afterHistory('Rehecho: ' + r.label); }
function afterHistory(msg) { S.sel = null; if (S.sk && !findF(S.sk.fid)) exitSketch(true); if (S.sk) S.sk.sel = S.sk.sel.filter(id => skEnt(id)); rebuild(); renderUI(); toast(msg); }

// ================================================================ three.js
const renderer = new THREE.WebGLRenderer({ canvas: $('#gl'), antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
const scene = new THREE.Scene();
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 5000); cam.up.set(0, 0, 1);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8E9AAE, 1.25));
const sun = new THREE.DirectionalLight(0xffffff, 1.7); sun.position.set(70, -110, 160); scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.55); fill.position.set(-120, 80, 40); scene.add(fill);
const mats = {
  body: new THREE.MeshStandardMaterial({ color: 0xCAD3E0, roughness: 0.55, metalness: 0.06, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
  edge: new THREE.LineBasicMaterial({ color: 0x1E2838, transparent: true, opacity: 0.9 }),
  hi: new THREE.MeshBasicMaterial({ color: 0x2F6BFF, transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
  hiLine: new THREE.MeshBasicMaterial({ color: 0x2F6BFF }),
  prof: new THREE.MeshBasicMaterial({ color: 0x2F6BFF, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
  profOn: new THREE.MeshBasicMaterial({ color: 0x2F6BFF, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide }),
  skLine: new THREE.LineBasicMaterial({ color: 0x2F6BFF }),
  plane: new THREE.MeshBasicMaterial({ color: 0xF59E0B, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
  planeEdge: new THREE.LineBasicMaterial({ color: 0xE08A00 }),
  gizmo: new THREE.MeshBasicMaterial({ color: 0x2F6BFF, depthTest: false }),
};
// ground grid (10 mm) and axes
const grid = new THREE.GridHelper(400, 40, 0xD3D8E0, 0xDDE1E7); grid.rotation.x = Math.PI / 2; grid.position.z = -0.02; grid.material.transparent = true; grid.material.opacity = 0.9; scene.add(grid);
const axes = new THREE.Group();
[[0xE5484D, [-200, 0, 0], [200, 0, 0]], [0x22A55A, [0, -200, 0], [0, 200, 0]], [0x2F6BFF, [0, 0, 0], [0, 0, 70]]].forEach(([c, a, b]) => {
  const g = new THREE.BufferGeometry().setFromPoints([V3(...a), V3(...b)]);
  axes.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.55 })));
});
scene.add(axes);
const world = new THREE.Group(); scene.add(world);
const fx = new THREE.Group(); scene.add(fx); // highlights, gizmos, sketches in 3D
let built = null, skViz = [], hiGroup = new THREE.Group(), gizmo = null, planesViz = null;
fx.add(hiGroup);

// camera: orthographic turntable around Z
const camS = { q: new THREE.Quaternion(), target: V3(0, 0, 4), zoom: 1 };
const FR = 150;
const W = () => app.clientWidth, H = () => app.clientHeight;
const ppu = () => H() * camS.zoom / FR;
function qBasis(back, upHint = V3(0, 0, 1)) {
  const b = back.clone().normalize();
  let r = upHint.clone().cross(b); if (r.lengthSq() < 1e-6) r = V3(0, 1, 0).cross(b); r.normalize();
  const u = b.clone().cross(r).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, b));
}
const HOME_Q = qBasis(V3(1, -1.15, 0.95));
camS.q.copy(HOME_Q);
function applyCam() {
  const a = W() / H(), hh = FR / 2 / camS.zoom;
  cam.left = -hh * a; cam.right = hh * a; cam.top = hh; cam.bottom = -hh;
  cam.position.copy(camS.target).addScaledVector(V3(0, 0, 1).applyQuaternion(camS.q), 1500);
  cam.quaternion.copy(camS.q); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
}
function project(v) { const p = v.clone().project(cam); return [(p.x + 1) / 2 * W(), (1 - p.y) / 2 * H()]; }
function ray(x, y) { const rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(x / W() * 2 - 1, -(y / H() * 2 - 1)), cam); return rc; }
function orbit(dx, dy) {
  const k = 0.0085;
  const qy = new THREE.Quaternion().setFromAxisAngle(V3(0, 0, 1), -dx * k);
  const right = V3(1, 0, 0).applyQuaternion(camS.q);
  const qp = new THREE.Quaternion().setFromAxisAngle(right, -dy * k);
  let nq = qy.clone().multiply(qp).multiply(camS.q);
  if (Math.abs(V3(0, 0, 1).applyQuaternion(nq).z) > 0.999) nq = qy.clone().multiply(camS.q);
  camS.q.copy(nq.normalize());
}
function pan(dx, dy) { const p = ppu(); camS.target.addScaledVector(V3(1, 0, 0).applyQuaternion(camS.q), -dx / p).addScaledVector(V3(0, 1, 0).applyQuaternion(camS.q), dy / p); }
function zoomAt(f, x, y) {
  const nz = Math.max(0.15, Math.min(25, camS.zoom * f)); f = nz / camS.zoom;
  const p = ppu(), r = V3(1, 0, 0).applyQuaternion(camS.q), u = V3(0, 1, 0).applyQuaternion(camS.q);
  const off = r.clone().multiplyScalar((x - W() / 2) / p).addScaledVector(u, (H() / 2 - y) / p);
  camS.target.addScaledVector(off, 1 - 1 / f); camS.zoom = nz;
}
let anim = null;
function animCam(to, ms = 420) { anim = { from: { q: camS.q.clone(), t: camS.target.clone(), z: camS.zoom }, to, t0: performance.now(), ms }; kick(); }
function bounds() {
  const b = new THREE.Box3();
  if (built) built.group.traverse(o => { if (o.isMesh) b.expandByObject(o); });
  if (b.isEmpty()) b.set(V3(-30, -30, 0), V3(30, 30, 10));
  return b;
}
function fitView(q = camS.q, box = bounds(), frac = 0.86) {
  const c = box.getCenter(V3()), r = V3(1, 0, 0).applyQuaternion(q), u = V3(0, 1, 0).applyQuaternion(q);
  let ex = 0, ey = 0;
  for (let i = 0; i < 8; i++) { const p = V3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c); ex = Math.max(ex, Math.abs(p.dot(r))); ey = Math.max(ey, Math.abs(p.dot(u))); }
  const z = Math.min(W() * frac / (2 * ex + 1e-3), H() * 0.5 / (2 * ey + 1e-3)) * FR / H();
  // keep the part a little above centre: the dock covers the bottom
  return { q: q.clone(), t: c.clone().addScaledVector(u, -24 / (H() * z / FR)), z };
}
function resize() { renderer.setSize(W(), H(), false); kick(); }
window.addEventListener('resize', () => { resize(); renderUI(); });

// ================================================================ rebuild
function disposeTree(o) { o.traverse(c => { if (c.geometry) c.geometry.dispose(); }); }
function rebuild() {
  S.E = M.evaluate(doc());
  if (built) { world.remove(built.group); disposeTree(built.group); }
  built = M.buildMeshes(S.E, mats); world.add(built.group);
  buildSketchViz(); buildHighlight(); buildGizmo(); buildPlanes();
  const sk = S.mode === 'sketch';
  mats.body.transparent = sk; mats.body.opacity = sk ? 0.42 : 1; mats.body.depthWrite = !sk;
  mats.edge.opacity = sk ? 0.3 : 0.9;
  if (S.display === 'xray') { mats.body.transparent = true; mats.body.opacity = 0.35; mats.body.depthWrite = false; }
  mats.body.visible = S.display !== 'wire'; mats.body.needsUpdate = true;
  built.group.visible = S.vis.Body1 !== false;
  grid.visible = S.grid && !sk; axes.visible = !sk;
  kick();
}
const consumed = id => doc().feats.some(f => f.t === 'extrude' && f.sk === id);
const skVisible = id => (S.vis[id] !== undefined ? S.vis[id] : !consumed(id));
function buildSketchViz() {
  skViz.forEach(o => { fx.remove(o); disposeTree(o); }); skViz = [];
  if (S.mode === 'sketch') return;
  for (const id in S.E.sketches) {
    if (!skVisible(id)) continue;
    const sk = S.E.sketches[id], F = M.planeFrame(sk.f.plane, S.E.base), Mx = M.planeMatrix(F);
    const g = new THREE.Group();
    for (const it of sk.ents) {
      if (!it.g) continue;
      const pts = it.g.t === 'rect' || it.g.t === 'circle' ? it.g.pts.concat([it.g.pts[0]]) : it.g.t === 'line' ? [it.g.a, it.g.b] : null;
      if (pts) g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(p => V3(p[0], p[1], 0.06))), mats.skLine));
      if (M.isProfile(it.e) && !it.e.cons) {
        const on = (S.sel && S.sel.kind === 'profile' && S.sel.sk === id && S.sel.ent === it.e.id) || (S.tool && S.tool.kind === 'extrude' && S.tool.isNew && S.tool.f.sk === id && S.tool.f.ent === it.e.id);
        const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(it.g.pts.map(p => new THREE.Vector2(p[0], p[1])))), on ? mats.profOn : mats.prof);
        m.position.z = 0.05; m.userData = { profile: true, sk: id, ent: it.e.id }; g.add(m);
      }
    }
    g.applyMatrix4(Mx); fx.add(g); skViz.push(g);
  }
}
function tube(a, b, px = 2.4) {
  const r = px / ppu(), d = b.clone().sub(a), L = d.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 10), mats.hiLine);
  m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize());
  return m;
}
function buildHighlight() {
  fx.remove(hiGroup); disposeTree(hiGroup); hiGroup = new THREE.Group(); fx.add(hiGroup);
  if (S.mode !== 'model' || !S.E.base && !S.E.bosses.length) return;
  const sels = [];
  if (S.sel && S.sel.kind !== 'profile') sels.push(S.sel);
  if (S.tool && (S.tool.kind === 'fillet')) for (const k of S.tool.f.corners) sels.push({ kind: 'corner', k });
  for (const s of sels) {
    if (s.kind === 'edge') { const e = M.edgeCandidates(S.E).find(c => c.id === s.id); if (e) hiGroup.add(tube(e.a, e.b)); continue; }
    if (s.kind === 'corner') {
      const B = S.E.base, k = s.k, hx = B.W / 2, hy = B.L / 2, C = [[hx, -hy], [hx, hy], [-hx, hy], [-hx, -hy]][k];
      const c = S.E.corners[k];
      if (c && c.r > 0) { const g = M.highlightGeometry(S.E, { id: 'corner:' + k, k }); if (g) hiGroup.add(new THREE.Mesh(g, mats.hi)); }
      else hiGroup.add(tube(V3(C[0], C[1], 0), V3(C[0], C[1], B.T)));
      continue;
    }
    const g = M.highlightGeometry(S.E, s); if (g) hiGroup.add(new THREE.Mesh(g, mats.hi));
  }
}
function extrudeAxis() {
  const t = S.tool; if (!t || t.kind !== 'extrude') return null;
  const E = S.E, f = findF(t.fid);
  if (!f) return null;
  if (t.base) { if (!E.base) return null; return { o: V3(-E.base.W / 4, 0, 0), n: V3(0, 0, 1), dist: E.base.T }; }
  const b = E.bosses.find(x => x.fid === t.fid);
  const sk = E.sketches[f.sk]; const it = sk && sk.ents.find(x => x.e.id === f.ent);
  if (!it || !it.g) return null;
  const F = M.planeFrame(sk.f.plane, E.base);
  const c = it.g.t === 'circle' ? [it.g.cx, it.g.cy] : [it.g.cx, it.g.cy];
  let dist = 0; try { dist = M.evalExpr(f.dist, E.vals); } catch (e) { dist = 0; }
  void b;
  return { o: M.toWorld(F, c[0], c[1]), n: F.n.clone().multiplyScalar(f.dir || 1), dist };
}
function buildGizmo() {
  if (gizmo) { fx.remove(gizmo); disposeTree(gizmo); gizmo = null; }
  const ax = S.mode === 'model' && extrudeAxis(); if (!ax) return;
  gizmo = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 40, 12), mats.gizmo); shaft.position.y = 20;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(8, 16, 20), mats.gizmo); cone.position.y = 48;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(5, 16, 12), mats.gizmo);
  gizmo.add(shaft, cone, knob); gizmo.renderOrder = 10; gizmo.traverse(o => { o.renderOrder = 10; });
  gizmo.userData.ax = ax; fx.add(gizmo); placeGizmo();
}
function placeGizmo() {
  if (!gizmo) return;
  const ax = gizmo.userData.ax, s = 1 / ppu();
  gizmo.scale.setScalar(s); gizmo.position.copy(ax.o).addScaledVector(ax.n, ax.dist);
  gizmo.quaternion.setFromUnitVectors(V3(0, 1, 0), ax.n.clone().normalize());
}
function buildPlanes() {
  if (planesViz) { fx.remove(planesViz); disposeTree(planesViz); planesViz = null; }
  if (!(S.tool && S.tool.kind === 'plane')) return;
  planesViz = new THREE.Group();
  const sz = 46;
  for (const k of ['XY', 'XZ', 'YZ']) {
    const F = M.planeFrame(k), g = new THREE.PlaneGeometry(sz * 2, sz * 2);
    const m = new THREE.Mesh(g, mats.plane); m.applyMatrix4(M.planeMatrix(F)); m.userData = { plane: k };
    const e = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => M.toWorld(F, a * sz, b * sz))), mats.planeEdge);
    planesViz.add(m, e);
  }
  fx.add(planesViz);
}

// ================================================================ render loop
let raf = 0;
function kick() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(now) {
  raf = 0;
  if (anim) {
    const t = Math.min(1, (now - anim.t0) / anim.ms), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camS.q.slerpQuaternions(anim.from.q, anim.to.q, e); camS.target.lerpVectors(anim.from.t, anim.to.t, e);
    camS.zoom = Math.exp(Math.log(anim.from.z) + (Math.log(anim.to.z) - Math.log(anim.from.z)) * e);
    if (t >= 1) { anim = null; if (S.mode === 'model') buildHighlight(); } else kick();
  }
  applyCam(); placeGizmo();
  renderer.render(scene, cam);
  drawOverlay(); placeTags(); drawCube();
}

// ================================================================ view cube
const CUBE_FACES = [
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], l: 'ARRIBA' }, { n: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0], l: 'ABAJO' },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], l: 'FRENTE' }, { n: [0, 1, 0], u: [-1, 0, 0], v: [0, 0, 1], l: 'ATRÁS' },
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], l: 'DERECHA' }, { n: [-1, 0, 0], u: [0, -1, 0], v: [0, 0, 1], l: 'IZQ.' },
];
function drawCube() {
  const svg = $('#cube');
  if (S.mode === 'sketch') { svg.style.display = 'none'; return; }
  svg.style.display = '';
  const qi = camS.q.clone().invert(), s = 19, back = V3(0, 0, 1).applyQuaternion(camS.q);
  const P = (x, y, z) => { const v = V3(x, y, z).applyQuaternion(qi); return [v.x * s, -v.y * s, v.z]; };
  let out = '';
  // axes from the back-bottom-left corner
  const o = [-1, -1, -1], ax = [[[1.9, -1, -1], '#E5484D', 'X'], [[-1, 1.9, -1], '#22A55A', 'Y'], [[-1, -1, 1.9], '#2F6BFF', 'Z']];
  const po = P(...o);
  const faces = CUBE_FACES.map(f => ({ f, d: V3(...f.n).dot(back) })).filter(x => x.d > 0.02).sort((a, b) => a.d - b.d);
  const axSvg = ax.map(([p, c, l]) => { const q = P(...p); return `<line x1="${po[0]}" y1="${po[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/><text x="${q[0] + (q[0] - po[0]) * 0.12}" y="${q[1] + (q[1] - po[1]) * 0.12 + 3.5}" font-size="10" font-weight="700" fill="${c}" text-anchor="middle">${l}</text>`; }).join('');
  out += axSvg;
  for (const { f, d } of faces) {
    const n = V3(...f.n), u = V3(...f.u), v = V3(...f.v);
    const corner = (a, b) => P(...n.clone().add(u.clone().multiplyScalar(a)).add(v.clone().multiplyScalar(b)).toArray());
    const pts = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const c = corner(0, 0), pu = corner(1, 0), pv = corner(0, 1);
    const shade = Math.round(236 + 19 * d);
    out += `<polygon class="f" data-act="cube" data-n="${f.n.join(',')}" points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" fill="rgb(${shade},${shade},${Math.min(255, shade + 3)})" stroke="#AEB7C5" stroke-width="1" stroke-linejoin="round"/>`;
    if (d > 0.25) {
      const a = (pu[0] - c[0]), b = (pu[1] - c[1]), cc = -(pv[0] - c[0]), dd = -(pv[1] - c[1]);
      out += `<text transform="matrix(${(a / s).toFixed(3)},${(b / s).toFixed(3)},${(cc / s).toFixed(3)},${(dd / s).toFixed(3)},${c[0].toFixed(1)},${c[1].toFixed(1)})" font-size="${Math.min(9, 30 / (f.l.length * 0.66)).toFixed(2)}" font-weight="700" letter-spacing=".2" fill="#3A4558" text-anchor="middle" dominant-baseline="central" pointer-events="none">${f.l}</text>`;
    }
  }
  svg.innerHTML = out;
}
function cubeView(n) {
  const nn = V3(...n);
  const up = Math.abs(nn.z) > 0.9 ? V3(0, nn.z > 0 ? 1 : -1, 0).multiplyScalar(1) : V3(0, 0, 1);
  const q = qBasis(nn, up.z === 0 ? V3(0, 1, 0).multiplyScalar(nn.z > 0 ? 1 : -1) : up);
  if (Math.abs(nn.z) > 0.9) { const r = V3(1, 0, 0), b = nn.clone(); const u = b.clone().cross(r); q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, b)); }
  animCam(fitView(q));
}

// ================================================================ overlay (SVG)
const axisColor = v => (Math.abs(v.x) > 0.9 ? '#E5484D' : Math.abs(v.y) > 0.9 ? '#22A55A' : '#2F6BFF');
function drawOverlay() {
  const svg = $('#ovl');
  let o = '';
  if (S.mode === 'sketch' && S.sk) o = sketchOverlay();
  else if (S.tool && S.tool.kind === 'hole' && S.E.base) {
    const f = findF(S.tool.fid); const hl = S.E.holes.find(h => h.fid === S.tool.fid);
    if (f && hl && !f.pat) {
      const z = S.E.base.T, a = project(V3(0, hl.y, z)), b = project(V3(hl.x, hl.y, z)), c = project(V3(hl.x, 0, z)), oo = project(V3(0, 0, z));
      o += `<polyline points="${oo[0]},${oo[1]} ${c[0]},${c[1]} ${b[0]},${b[1]}" fill="none" stroke="#2F6BFF" stroke-width="1.3" stroke-dasharray="4 3"/>`;
      o += `<circle cx="${oo[0]}" cy="${oo[1]}" r="3" fill="#E5484D"/>`; void a;
    }
  } else if (S.tool && S.tool.kind === 'plane') {
    for (const k of ['XY', 'XZ', 'YZ']) { const F = M.planeFrame(k), p = project(M.toWorld(F, 40, 40)); o += `<text x="${p[0]}" y="${p[1]}" font-size="12" font-weight="700" fill="#B26B00">${k}</text>`; }
  }
  svg.innerHTML = o;
}

// ================================================================ sketch: geometry helpers
const skFeat = () => S.sk && findF(S.sk.fid);
const skFrame = () => { const f = skFeat(); return M.planeFrame(f ? f.plane : 'XY', S.E.base); };
const skEnt = id => { const f = skFeat(); return f && f.ents.find(e => e.id === id); };
const skGeom = id => { const it = S.E.sketches[S.sk.fid] && S.E.sketches[S.sk.fid].ents.find(x => x.e.id === id); return it && it.g; };
function sp(a, b) { return project(M.toWorld(skFrame(), a, b)); }
function screenToSk(x, y) {
  const F = skFrame(), pl = new THREE.Plane().setFromNormalAndCoplanarPoint(F.n, F.o), p = V3();
  if (!ray(x, y).ray.intersectPlane(pl, p)) return [0, 0];
  p.sub(F.o); return [p.dot(F.u), p.dot(F.v)];
}
function gridStep() { const p = ppu(); for (const s of [1, 2, 5, 10, 20, 50]) if (s * p >= 13) return s; return 100; }
function snapSk(x, y) {
  const raw = screenToSk(x, y);
  // origin, then existing points
  const cands = [{ p: [0, 0], pin: 'origin', l: 'Origen' }];
  const f = skFeat();
  for (const e of f.ents) {
    const g = skGeom(e.id); if (!g) continue;
    if (g.t === 'line') cands.push({ p: g.a, pin: 'pt', l: 'Extremo' }, { p: g.b, pin: 'pt', l: 'Extremo' });
    if (g.t === 'rect') g.pts.forEach(p => cands.push({ p, pin: 'pt', l: 'Esquina' }));
    if (g.t === 'circle') cands.push({ p: [g.cx, g.cy], pin: 'pt', l: 'Centro' });
    if (g.t === 'point') cands.push({ p: g.p, pin: 'pt', l: 'Punto' });
  }
  let best = null, bd = 16;
  for (const c of cands) { const s = sp(...c.p), d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; best = c; } }
  if (best) return { p: best.p.slice(), pin: best.pin, l: best.l };
  const st = gridStep() / (gridStep() >= 5 ? 5 : 1) >= 1 ? Math.max(1, gridStep() / 5) : 1;
  return { p: [Math.round(raw[0] / st) * st, Math.round(raw[1] / st) * st], pin: null };
}
function skHit(x, y) {
  const f = skFeat(); let best = null, bd = 18;
  const seg = (a, b) => { const A = sp(...a), B = sp(...b); const dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy; let t = L ? ((x - A[0]) * dx + (y - A[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(x - A[0] - t * dx, y - A[1] - t * dy); };
  for (const e of f.ents) {
    const g = skGeom(e.id); if (!g) continue;
    let d = 99;
    if (g.t === 'rect') for (let i = 0; i < 4; i++) d = Math.min(d, seg(g.pts[i], g.pts[(i + 1) % 4]));
    if (g.t === 'circle') { const c = sp(g.cx, g.cy); d = Math.abs(Math.hypot(x - c[0], y - c[1]) - g.r * ppu()); }
    if (g.t === 'line') d = seg(g.a, g.b);
    if (g.t === 'point') { const c = sp(...g.p); d = Math.hypot(x - c[0], y - c[1]) - 4; }
    if (d < bd) { bd = d; best = e.id; }
  }
  return best;
}
const skDofTotal = () => { const f = skFeat(); return f ? f.ents.filter(e => !e.cons).reduce((s, e) => s + M.entDof(e), 0) : 0; };

function sketchOverlay() {
  const F = skFrame(), w = W(), h = H(), p = ppu();
  let o = '';
  // grid in the sketch plane, labelled along the axes
  const c0 = screenToSk(0, 0), c1 = screenToSk(w, h), c2 = screenToSk(w, 0), c3 = screenToSk(0, h);
  const amin = Math.min(c0[0], c1[0], c2[0], c3[0]), amax = Math.max(c0[0], c1[0], c2[0], c3[0]);
  const bmin = Math.min(c0[1], c1[1], c2[1], c3[1]), bmax = Math.max(c0[1], c1[1], c2[1], c3[1]);
  let major = 10; for (const s of [5, 10, 20, 50, 100]) { major = s; if (s * p >= 46) break; }
  const minor = major / 5;
  let gl = '';
  if (minor * p >= 7) for (let a = Math.ceil(amin / minor) * minor; a <= amax; a += minor) { const A = sp(a, bmin), B = sp(a, bmax); gl += `M${A[0].toFixed(1)} ${A[1].toFixed(1)}L${B[0].toFixed(1)} ${B[1].toFixed(1)}`; }
  if (minor * p >= 7) for (let b = Math.ceil(bmin / minor) * minor; b <= bmax; b += minor) { const A = sp(amin, b), B = sp(amax, b); gl += `M${A[0].toFixed(1)} ${A[1].toFixed(1)}L${B[0].toFixed(1)} ${B[1].toFixed(1)}`; }
  o += `<path d="${gl}" stroke="#E3E6EB" stroke-width="1"/>`;
  gl = '';
  for (let a = Math.ceil(amin / major) * major; a <= amax; a += major) { const A = sp(a, bmin), B = sp(a, bmax); gl += `M${A[0].toFixed(1)} ${A[1].toFixed(1)}L${B[0].toFixed(1)} ${B[1].toFixed(1)}`; }
  for (let b = Math.ceil(bmin / major) * major; b <= bmax; b += major) { const A = sp(amin, b), B = sp(amax, b); gl += `M${A[0].toFixed(1)} ${A[1].toFixed(1)}L${B[0].toFixed(1)} ${B[1].toFixed(1)}`; }
  o += `<path d="${gl}" stroke="#D3D8E0" stroke-width="1"/>`;
  const A0 = sp(amin, 0), A1 = sp(amax, 0), B0 = sp(0, bmin), B1 = sp(0, bmax);
  o += `<line x1="${A0[0]}" y1="${A0[1]}" x2="${A1[0]}" y2="${A1[1]}" stroke="${axisColor(F.u)}" stroke-width="1.2" opacity=".8"/>`;
  o += `<line x1="${B0[0]}" y1="${B0[1]}" x2="${B1[0]}" y2="${B1[1]}" stroke="${axisColor(F.v)}" stroke-width="1.2" opacity=".8"/>`;
  const org = sp(0, 0);
  const lx = Math.max(24, Math.min(w - 24, org[0])), ly = Math.max(70, Math.min(h - 170, org[1]));
  for (let a = Math.ceil(amin / major) * major; a <= amax; a += major) { if (!a) continue; const P = sp(a, 0); o += `<text x="${P[0]}" y="${ly + 15}" font-size="10.5" fill="#6B7280" text-anchor="middle">${nfmt(a)}</text>`; }
  for (let b = Math.ceil(bmin / major) * major; b <= bmax; b += major) { if (!b) continue; const P = sp(0, b); o += `<text x="${lx + 6}" y="${P[1] + 3.5}" font-size="10.5" fill="#6B7280">${nfmt(b)}</text>`; }
  // entities
  const f = skFeat(), sel = new Set(S.sk.sel);
  const fills = [], strokes = [], badges = [];
  const col = e => (e.cons ? '#E08A00' : M.entDof(e) === 0 ? '#1B2333' : '#2F6BFF');
  for (const e of f.ents) {
    const g = skGeom(e.id); if (!g) continue;
    const c = col(e), on = sel.has(e.id), dashA = e.cons ? ' stroke-dasharray="6 4"' : '';
    const halo = on ? `stroke="rgba(47,107,255,.28)" stroke-width="10" fill="none" stroke-linecap="round" stroke-linejoin="round"` : '';
    if (g.t === 'rect' || g.t === 'circle') {
      const pts = g.pts.map(q => sp(...q)), d = 'M' + pts.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L') + 'Z';
      if (!e.cons) fills.push(`<path d="${d}" fill="rgba(47,107,255,.10)"/>`);
      if (on) strokes.push(`<path d="${d}" ${halo}/>`);
      strokes.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"${dashA}/>`);
      if (g.t === 'rect') g.pts.forEach(q => { const s = sp(...q); strokes.push(`<circle cx="${s[0]}" cy="${s[1]}" r="3" fill="#fff" stroke="${c}" stroke-width="1.5"/>`); });
      else { const s = sp(g.cx, g.cy); strokes.push(`<circle cx="${s[0]}" cy="${s[1]}" r="2.6" fill="${c}"/>`); }
    } else if (g.t === 'line') {
      const A = sp(...g.a), B = sp(...g.b);
      if (on) strokes.push(`<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" ${halo}/>`);
      strokes.push(`<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" stroke="${c}" stroke-width="2" stroke-linecap="round"${dashA}/>`);
      [A, B].forEach(s => strokes.push(`<circle cx="${s[0]}" cy="${s[1]}" r="3" fill="#fff" stroke="${c}" stroke-width="1.5"/>`));
    } else if (g.t === 'point') {
      const s = sp(...g.p); if (on) strokes.push(`<circle cx="${s[0]}" cy="${s[1]}" r="9" fill="rgba(47,107,255,.25)"/>`);
      strokes.push(`<circle cx="${s[0]}" cy="${s[1]}" r="4" fill="${c}" stroke="#fff" stroke-width="1.5"/>`);
    }
    if (S.glyphs) badges.push(...entBadges(e, g));
    o += ''; // dims are HTML tags; their lines are drawn here
    strokes.push(dimLines(e, g));
  }
  o += fills.join('') + strokes.join('') + badges.join('');
  // rubber band preview
  const sk = S.sk;
  if (sk.anchor && sk.cur) {
    const a = sk.anchor.p, b = sk.cur.p;
    if (sk.tool === 'rect') { const P = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]].map(q => sp(...q)); o += `<path d="M${P.map(q => q.join(' ')).join('L')}Z" fill="rgba(47,107,255,.08)" stroke="#2F6BFF" stroke-width="2" stroke-dasharray="6 4"/>`; }
    if (sk.tool === 'circle') { const c = sp(...a), r = Math.hypot(b[0] - a[0], b[1] - a[1]) * p; o += `<circle cx="${c[0]}" cy="${c[1]}" r="${r}" fill="rgba(47,107,255,.08)" stroke="#2F6BFF" stroke-width="2" stroke-dasharray="6 4"/><line x1="${c[0]}" y1="${c[1]}" x2="${sp(...b)[0]}" y2="${sp(...b)[1]}" stroke="#2F6BFF" stroke-width="1" stroke-dasharray="3 3"/>`; }
    if (sk.tool === 'line') { const A = sp(...a), B = sp(...b); o += `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" stroke="#2F6BFF" stroke-width="2" stroke-dasharray="6 4"/>`; }
  }
  if (sk.anchor) { const s = sp(...sk.anchor.p); o += `<circle cx="${s[0]}" cy="${s[1]}" r="4" fill="#2F6BFF" stroke="#fff" stroke-width="1.5"/>`; }
  const snap = sk.cur && sk.cur.pin ? sk.cur : sk.anchor && sk.anchor.pin && !sk.cur ? sk.anchor : null;
  if (snap) { const s = sp(...snap.p); o += `<circle cx="${s[0]}" cy="${s[1]}" r="7" fill="none" stroke="#E5484D" stroke-width="2"/><text x="${s[0] + 10}" y="${s[1] - 10}" font-size="11" font-weight="700" fill="#E5484D">${snap.l}</text>`; }
  return o;
}
function badge(x, y, sym, title) {
  return `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)})"><title>${title}</title><rect x="-9" y="-9" width="18" height="18" rx="5" fill="#fff" stroke="#E5484D" stroke-width="1.2"/>${sym}</g>`;
}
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
};
function entBadges(e, g) {
  const out = [], off = 14;
  const at = (q, dx, dy, k, t) => { const s = sp(...q); out.push(badge(s[0] + dx, s[1] + dy, BSYM[k], t)); };
  if (g.t === 'rect') {
    const top = [(g.pts[2][0] + g.pts[3][0]) / 2, g.pts[2][1]], right = [g.pts[1][0], (g.pts[1][1] + g.pts[2][1]) / 2];
    at([top[0] + Math.min(g.w * 0.3, 18 / ppu() * 2), top[1]], 0, -off, 'H', 'Horizontal');
    at(right, off, 12, 'V', 'Vertical');
    if (e.sym) at([0, 0], 0, 0, 'sym', 'Simétrico respecto al origen');
    if (e.fix) at(g.pts[0], -off, off, 'fix', 'Fijo');
    if (e.sq) at(right, off, -12, 'eq', 'Lados iguales');
    if (e.pin && !e.sym) { const s = sp(e.pin.p ? e.pin.p[0] : 0, e.pin.p ? e.pin.p[1] : 0); out.push(`<circle cx="${s[0]}" cy="${s[1]}" r="4.2" fill="#E5484D" stroke="#fff" stroke-width="1.4"/>`); }
  }
  if (g.t === 'circle') {
    if (e.pin) { const s = sp(g.cx, g.cy); out.push(`<circle cx="${s[0]}" cy="${s[1]}" r="4.2" fill="#E5484D" stroke="#fff" stroke-width="1.4"/>`); }
    if (e.fix) at([g.cx + g.r * 0.7, g.cy - g.r * 0.7], 10, 10, 'fix', 'Fijo');
    if (e.relk) at([g.cx - g.r * 0.7, g.cy + g.r * 0.7], -10, -10, e.relk, 'Relación');
  }
  if (g.t === 'line') {
    const m = [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2], A = sp(...g.a), B = sp(...g.b);
    let nx = -(B[1] - A[1]), ny = B[0] - A[0]; const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
    let k = 0;
    const put = (sym, t) => { const s = sp(...m); out.push(badge(s[0] - nx * off + (k - 0.5) * 20 * Math.abs(ny), s[1] - ny * off + (k - 0.5) * 20 * Math.abs(nx), BSYM[sym], t)); k++; };
    if (e.H) put('H', 'Horizontal'); if (e.V) put('V', 'Vertical'); if (e.fix) put('fix', 'Fijo'); if (e.relk) put(e.relk, 'Relación');
    if (e.pinA) out.push(`<circle cx="${A[0]}" cy="${A[1]}" r="4.2" fill="#E5484D" stroke="#fff" stroke-width="1.4"/>`);
    if (e.pinB) out.push(`<circle cx="${B[0]}" cy="${B[1]}" r="4.2" fill="#E5484D" stroke="#fff" stroke-width="1.4"/>`);
  }
  if (g.t === 'point' && e.pin) { const s = sp(...g.p); out.push(`<circle cx="${s[0]}" cy="${s[1]}" r="6" fill="none" stroke="#E5484D" stroke-width="1.6"/>`); }
  return out;
}
// dimension geometry shared by the overlay (lines) and the tags (labels)
function dimSpecs(e, g) {
  const out = [], p = ppu();
  if (g.t === 'rect') {
    if (e.dw || e.base) { const y = g.pts[2][1] + 26 / p; out.push({ key: 'w', a: [g.pts[3][0], y], b: [g.pts[2][0], y], ext: [[g.pts[3], [g.pts[3][0], y]], [g.pts[2], [g.pts[2][0], y]]], field: 'w', val: g.w }); }
    if (e.dh || e.base) { const x = g.pts[0][0] - 26 / p; out.push({ key: 'h', a: [x, g.pts[0][1]], b: [x, g.pts[3][1]], ext: [[g.pts[0], [x, g.pts[0][1]]], [g.pts[3], [x, g.pts[3][1]]]], field: 'h', val: g.h }); }
  }
  if (g.t === 'circle' && e.dd) {
    const t = Math.PI / 4, a = [g.cx - g.r * Math.cos(t), g.cy - g.r * Math.sin(t)], b = [g.cx + g.r * Math.cos(t), g.cy + g.r * Math.sin(t)];
    const tip = [g.cx + (g.r + 16 / p) * Math.cos(t), g.cy + (g.r + 16 / p) * Math.sin(t)];
    out.push({ key: 'd', a, b, lead: tip, field: 'd', val: g.d, dia: true });
  }
  if (g.t === 'line' && e.dl) {
    const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * 20 / p, ny = dx / L * 20 / p;
    out.push({ key: 'l', a: [g.a[0] + nx, g.a[1] + ny], b: [g.b[0] + nx, g.b[1] + ny], ext: [[g.a, [g.a[0] + nx, g.a[1] + ny]], [g.b, [g.b[0] + nx, g.b[1] + ny]]], field: 'len', val: L });
  }
  return out;
}
function dimLines(e, g) {
  let o = '';
  for (const d of dimSpecs(e, g)) {
    const A = sp(...d.a), B = sp(...d.b);
    for (const [u, v] of d.ext || []) { const U = sp(...u), Vv = sp(...v); o += `<line x1="${U[0]}" y1="${U[1]}" x2="${Vv[0]}" y2="${Vv[1]}" stroke="#4B5563" stroke-width=".9"/>`; }
    o += `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" stroke="#4B5563" stroke-width="1"/>`;
    o += arrowHeads(A, B);
    if (d.lead) { const T = sp(...d.lead); o += `<line x1="${B[0]}" y1="${B[1]}" x2="${T[0]}" y2="${T[1]}" stroke="#4B5563" stroke-width="1"/>`; }
  }
  return o;
}
function arrowHeads(A, B) {
  const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, s = 7, w = 3;
  const head = (P, sx) => `<path d="M${P[0]} ${P[1]}L${P[0] - sx * (ux * s) - uy * w} ${P[1] - sx * (uy * s) + ux * w}L${P[0] - sx * (ux * s) + uy * w} ${P[1] - sx * (uy * s) - ux * w}Z" fill="#4B5563"/>`;
  return head(B, 1) + head(A, -1);
}

// ================================================================ value tags
const tagEls = new Map();
let tagSpecs = new Map();
function buildTagSpecs() {
  const out = [];
  const t = S.tool, E = S.E;
  if (S.mode === 'model' && t) {
    if (t.kind === 'extrude') {
      const ax = extrudeAxis(); const f = findF(t.fid);
      if (ax && f) {
        const pn = paramOf(f.dist);
        const tip = ax.o.clone().addScaledVector(ax.n, ax.dist);
        out.push({ id: 'dist', world: tip, off: [34, -34], val: ax.dist, param: pn, label: 'Distancia', iconName: 'extrude', get: () => findF(t.fid).dist, set: v => setField(findF(t.fid), 'dist', v), min: 0.5 });
      }
    }
    if (t.kind === 'fillet' && E.base) {
      const f = findF(t.fid), k = f.corners[0], B = E.base, hx = B.W / 2, hy = B.L / 2, C = [[hx, -hy], [hx, hy], [-hx, hy], [-hx, -hy]][k];
      let v = 0; try { v = M.evalExpr(f.r, E.vals); } catch (e) { v = 0; }
      out.push({ id: 'r', world: V3(C[0], C[1], B.T * 0.5), off: [0, 0], push: 34, val: v, param: paramOf(f.r), prefix: f.t === 'fillet' ? 'R' : 'C', label: f.t === 'fillet' ? 'Radio' : 'Distancia', iconName: f.t, get: () => findF(t.fid).r, set: x => setField(findF(t.fid), 'r', x), min: 0 });
    }
    if (t.kind === 'hole' && E.base) {
      const f = findF(t.fid), hl = E.holes.find(h => h.fid === t.fid);
      if (f && hl) {
        const z = E.base.T;
        out.push({ id: 'd', world: V3(hl.x, hl.y, z), off: [46, -30], val: hl.d, param: paramOf(f.d), prefix: 'Ø', label: 'Diámetro', iconName: 'hole', get: () => findF(t.fid).d, set: x => setField(findF(t.fid), 'd', x), min: 0.5 });
      }
    }
  }
  if (S.mode === 'sketch' && S.sk) {
    const f = skFeat();
    for (const e of f.ents) {
      const g = skGeom(e.id); if (!g) continue;
      for (const d of dimSpecs(e, g)) {
        const A = sp(...d.a), B = sp(...d.b), Lp = d.lead ? sp(...d.lead) : null;
        const pos = Lp ? [Lp[0] + 18, Lp[1] + 6] : [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
        const ex = d.field === 'len' ? (e.len || fmt(d.val)) : e[d.field];
        out.push({ id: e.id + ':' + d.key, screen: pos, val: d.val, param: paramOf(ex), prefix: d.dia ? 'Ø' : '', dim: true, drv: true, label: d.dia ? 'Diámetro' : d.field === 'len' ? 'Longitud' : d.field === 'w' ? 'Ancho' : 'Alto', iconName: d.dia ? 'dDiameter' : 'dLinear', get: () => ex, set: v => setEntDim(e.id, d.field, v), min: 0.1 });
      }
    }
    const sk = S.sk;
    if (sk.anchor && sk.cur) {
      const a = sk.anchor.p, b = sk.cur.p;
      if (sk.tool === 'rect') { out.push({ id: 'gw', screen: sp((a[0] + b[0]) / 2, Math.max(a[1], b[1])), off: [0, -18], text: fmt(Math.abs(b[0] - a[0])), ghost: true }); out.push({ id: 'gh', screen: sp(Math.max(a[0], b[0]), (a[1] + b[1]) / 2), off: [28, 0], text: fmt(Math.abs(b[1] - a[1])), ghost: true }); }
      if (sk.tool === 'circle') out.push({ id: 'gd', screen: sp(...b), off: [26, -18], text: 'Ø' + fmt(2 * Math.hypot(b[0] - a[0], b[1] - a[1])), ghost: true });
      if (sk.tool === 'line') out.push({ id: 'gl', screen: sp((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), off: [0, -18], text: fmt(Math.hypot(b[0] - a[0], b[1] - a[1])), ghost: true });
    }
  }
  return out;
}
const paramOf = ex => (typeof ex === 'string' && doc().params.some(p => p.n === ex.trim()) ? ex.trim() : null);
function placeTags() {
  const specs = buildTagSpecs(), layer = $('#tags'), seen = new Set();
  tagSpecs = new Map(specs.map(s => [s.id, s]));
  for (const s of specs) {
    seen.add(s.id);
    let el = tagEls.get(s.id);
    if (!el) { el = document.createElement(s.ghost ? 'div' : 'button'); el.dataset.tag = s.id; layer.appendChild(el); tagEls.set(s.id, el); if (!s.ghost) bindTag(el); }
    let x, y;
    if (s.world) { [x, y] = project(s.world); } else [x, y] = s.screen;
    if (s.push) { const c = project(V3(0, 0, S.E.base ? S.E.base.T / 2 : 0)); const dx = x - c[0], dy = y - c[1], L = Math.hypot(dx, dy) || 1; x += dx / L * s.push; y += dy / L * s.push; }
    if (s.off) { x += s.off[0]; y += s.off[1]; }
    el.style.left = x + 'px'; el.style.top = y + 'px';
    const cls = 'tag' + (s.dim ? ' dim' : '') + (s.drv ? ' drv' : '') + (s.ghost ? ' ghost' : '') + (S.kp && S.kp.tagId === s.id ? ' on' : '');
    if (el.className !== cls) el.className = cls;
    const pre = s.prefix && (!s.param || s.prefix === 'Ø') ? s.prefix : '';
    const html = s.text ? esc(s.text) : `${s.param ? `<span class="p">${esc(s.param)}</span>` : ''}${pre ? esc(pre) + (pre.length > 1 ? ' ' : '') : ''}${nfmt(s.val)}${s.dim ? '' : '<span class="u">mm</span>'}`;
    if (el._h !== html) { el.innerHTML = html; el._h = html; }
    if (!s.ghost) el.setAttribute('aria-label', `${s.label}: ${fmt(s.val)} mm. Arrastra para ajustar, toca para escribir`);
  }
  for (const [id, el] of tagEls) if (!seen.has(id)) { el.remove(); tagEls.delete(id); }
  // measurement card
  let mc = $('#mcard');
  if (S.mcard) {
    if (!mc) { mc = document.createElement('div'); mc.id = 'mcard'; mc.className = 'mcard'; $('#tags').appendChild(mc); }
    mc.innerHTML = S.mcard.html; mc.style.left = Math.max(110, Math.min(W() - 110, S.mcard.x)) + 'px'; mc.style.top = Math.max(150, S.mcard.y - 18) + 'px';
  } else if (mc) mc.remove();
}
function bindTag(el) {
  let st = null;
  el.addEventListener('pointerdown', e => {
    const s = tagSpecs.get(el.dataset.tag); if (!s) return;
    e.stopPropagation(); el.setPointerCapture(e.pointerId);
    st = { x: e.clientX, v0: s.val, moved: false };
  });
  el.addEventListener('pointermove', e => {
    if (!st) return; const s = tagSpecs.get(el.dataset.tag); if (!s) return;
    const dx = e.clientX - st.x;
    if (!st.moved && Math.abs(dx) < 5) return;
    if (!st.moved) { st.moved = true; beginScrub(); }
    const step = s.val > 50 || st.v0 > 50 ? 1 : 0.5;
    let v = st.v0 + Math.round(dx / 6) * step;
    if (!s.signed) v = Math.max(s.min || 0, v);
    s.set(fmt(v)); afterEdit(false);
  });
  const end = () => {
    if (!st) return; const s = tagSpecs.get(el.dataset.tag); const moved = st.moved; st = null;
    if (!s) return;
    if (moved) afterEdit(true); else openKeypad(s);
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', () => { st = null; });
}
// scrubbing inside a tool edits its draft; in a sketch it edits the document (one undo step)
let scrubUndo = false;
function beginScrub() { if (S.mode === 'sketch' && !S.tool) { pushUndo('Cota'); scrubUndo = true; } }
function afterEdit(final) { rebuild(); if (final) { scrubUndo = false; renderUI(); } else renderStatusOnly(); }
function setField(f, k, v) {
  const pn = paramOf(f[k]);
  if (pn) { const p = doc().params.find(q => q.n === pn); p.e = v; } else f[k] = v;
}
function setEntDim(id, field, v) {
  const e = skEnt(id); if (!e) return;
  if (field === 'len') {
    const g = skGeom(id); let L; try { L = M.evalExpr(v, S.E.vals); } catch (er) { return; }
    const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1], l0 = Math.hypot(dx, dy) || 1;
    e.bx = fmt(g.a[0] + dx / l0 * L); e.by = fmt(g.a[1] + dy / l0 * L); e.len = paramOf(v) ? v : fmt(L);
    return;
  }
  setField(e, field, v);
  if (e.sq && field === 'w') e.h = e.w;
}

// ================================================================ keypad
function openKeypad(s) {
  const d = doc();
  const startExpr = s.get();
  const pn = paramOf(startExpr);
  // live edits happen on a scratch copy and are committed on Apply
  const snapshot = clone(S.tool ? S.tool.draft : S.doc);
  S.kp = { s, tagId: s.id, expr: pn ? d.params.find(p => p.n === pn).e : startExpr, param: pn, snapshot, fresh: true };
  S.sheet = 'keypad'; renderUI(); kick();
}
function kpEval(expr) {
  try {
    const vals = { ...S.E.vals }; if (S.kp.param) delete vals[S.kp.param];
    const v = M.evalExpr(expr, vals); return { ok: true, v };
  } catch (e) { return { ok: false, err: e.message }; }
}
function kpInput(k) {
  const kp = S.kp; if (!kp) return;
  if (k === 'back') kp.expr = kp.fresh ? '' : kp.expr.slice(0, -1);
  else if (k === 'clear') kp.expr = '';
  else kp.expr = (kp.fresh && /^[\d.A-Za-z(]/.test(k) ? '' : kp.expr) + k;
  kp.fresh = false;
  const r = kpEval(kp.expr);
  if (r.ok && (kp.s.signed || r.v >= (kp.s.min || 0))) { restoreKpSnapshot(); kp.s.set(kp.expr); rebuild(); }
  renderSheet(); renderStatusOnly();
}
function restoreKpSnapshot() {
  const snap = clone(S.kp.snapshot);
  if (S.tool) { S.tool.draft = snap; if (S.tool.fid) S.tool.f = findF(S.tool.fid); } else S.doc = snap;
}
function kpApply() {
  const kp = S.kp, r = kpEval(kp.expr);
  if (!r.ok) return;
  restoreKpSnapshot();
  if (S.tool) { kp.s.set(kp.expr); }
  else { pushUndo(kp.s.label); kp.s.set(kp.expr); }
  S.kp = null; S.sheet = null; rebuild(); renderUI();
}
function kpCancel() { restoreKpSnapshot(); S.kp = null; S.sheet = null; rebuild(); renderUI(); }

// ================================================================ model picking and tools
function pickModel(x, y) {
  const rc = ray(x, y), E = S.E;
  const objs = (built ? built.pick : []).concat(skViz.flatMap(g => g.children.filter(c => c.userData.profile)));
  const hits = rc.intersectObjects(objs, false);
  const hit = hits.find(h => !h.object.userData.profile), prof = hits.find(h => h.object.userData.profile);
  // edges win when the finger is close to one that is visible
  let be = null, bd = 13;
  for (const e of M.edgeCandidates(E)) {
    const A = project(e.a), B = project(e.b), dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy;
    let t = L ? ((x - A[0]) * dx + (y - A[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - A[0] - t * dx, y - A[1] - t * dy);
    if (d < bd) {
      const P = e.a.clone().lerp(e.b, t);
      if (hit && hit.point.distanceTo(P) > 2.5 && hit.distance < rc.ray.origin.distanceTo(P) - 1) continue;
      bd = d; be = e;
    }
  }
  if (be) return { kind: 'edge', id: be.id, k: be.k, label: be.label + ' · ' + fmt(be.a.distanceTo(be.b)) + ' mm', vertical: be.vertical, len: be.a.distanceTo(be.b) };
  if (prof && (!hit || prof.distance <= hit.distance + 0.5)) return { kind: 'profile', sk: prof.object.userData.sk, ent: prof.object.userData.ent, label: 'Perfil de ' + prof.object.userData.sk };
  if (hit) { const c = M.classifyHit(E, hit); c.point = hit.point.clone(); return c; }
  return null;
}
function tapModel(x, y) {
  S.mcard = null;
  const t = S.tool;
  if (t && t.kind === 'plane') {
    const hits = ray(x, y).intersectObjects((built ? built.pick : []).concat(planesViz ? planesViz.children.filter(c => c.isMesh) : []), false);
    const h = hits[0];
    if (!h) return;
    if (h.object.userData.plane) return enterSketch(h.object.userData.plane);
    const c = M.classifyHit(S.E, h);
    if (c.plane) return enterSketch(c.plane);
    return toast('Elige una cara plana del cuerpo o un plano');
  }
  const p = pickModel(x, y);
  if (t && t.kind === 'fillet') {
    if (p && (p.kind === 'edge' && p.vertical || p.id && p.id.startsWith('corner:'))) {
      const f = findF(t.fid), k = p.k, i = f.corners.indexOf(k);
      if (i >= 0) { if (f.corners.length > 1) f.corners.splice(i, 1); } else f.corners.push(k);
      rebuild(); renderUI();
    } else toast('Toca una arista vertical');
    return;
  }
  if (t && t.kind === 'hole') {
    if (p && (p.id === 'top' || p.id === 'bottom')) {
      const f = findF(t.fid); if (f.pat) return toast('El patrón se coloca con su margen');
      let hx = Math.round(p.point.x), hy = Math.round(p.point.y); if (Math.hypot(hx, hy) < 2.5) { hx = 0; hy = 0; }
      f.x = String(hx); f.y = String(hy); rebuild(); renderUI();
    } else toast('Toca la cara superior o la inferior');
    return;
  }
  if (t && t.kind === 'measure') { S.sel = p; showMeasure(p, x, y); buildHighlight(); renderUI(); return; }
  if (t && t.kind === 'delete') { if (p) { S.sel = p; deleteSelection(); } return; }
  if (t && t.kind === 'extrude') {
    if (p && p.kind === 'profile' && t.isNew) { const f = findF(t.fid); f.sk = p.sk; f.ent = p.ent; rebuild(); renderUI(); }
    return;
  }
  if (t) return;
  S.sel = p; S.selPt = p ? [x, y] : null;
  buildHighlight(); buildSketchViz(); renderUI(); kick();
}
function showMeasure(p, x, y) {
  const E = S.E;
  let html;
  if (!p) {
    const B = E.base;
    html = `<b>Body1</b><br><span>Volumen</span> ${nfmt(Math.round(E.volume || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} mm³` + (B ? `<br><span>Caja</span> ${fmt(B.W)} × ${fmt(B.L)} × ${fmt(B.T)} mm` : '');
  } else if (p.kind === 'edge') html = `<b>${esc(p.label.split(' · ')[0])}</b><br><span>Longitud</span> ${fmt(p.len)} mm`;
  else if (p.id === 'top' || p.id === 'bottom') html = `<b>${esc(p.label)}</b><br><span>Área</span> ${Math.round(E.topArea).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} mm²<br><span>Contorno</span> ${fmt(E.base.W)} × ${fmt(E.base.L)} mm`;
  else if (p.id && p.id.startsWith('hole:')) { const c = p.cut; html = `<b>Agujero Ø${fmt(c.g.r * 2)}</b><br><span>Centro</span> (${nfmt(c.g.cx)}, ${nfmt(c.g.cy)})<br><span>Profundidad</span> ${fmt(c.z1 - c.z0)} mm`; }
  else if (p.id && p.id.startsWith('corner:')) { const c = E.corners[p.k]; html = `<b>${c.type === 'round' ? 'Redondeo' : 'Chaflán'}</b><br><span>${c.type === 'round' ? 'Radio' : 'Distancia'}</span> ${fmt(c.r)} mm`; }
  else if (p.id && p.id.startsWith('side:')) { const B = E.base, l = p.id.endsWith('N') || p.id.endsWith('S') ? B.W : B.L; html = `<b>${esc(p.label)}</b><br><span>Tamaño</span> ${fmt(l)} × ${fmt(B.T)} mm`; }
  else html = `<b>${esc(p.label)}</b>`;
  S.mcard = { html, x, y };
}
function quickActions(p) {
  if (!p) return [];
  const A = (ic, label, act) => ({ ic, label, act });
  if (p.kind === 'profile') return [A('extrude', 'Extruir', 'q-extrude-profile'), A('revolve', 'Revolución', 'na'), A('sketch', 'Editar croquis', 'q-edit-sketch'), A('measure', 'Medir', 'q-measure')];
  if (p.kind === 'edge') return p.vertical ? [A('fillet', 'Redondeo', 'q-fillet'), A('chamfer', 'Chaflán', 'q-chamfer'), A('measure', 'Medir', 'q-measure')] : [A('measure', 'Medir', 'q-measure'), A('fillet', 'Redondeo', 'q-fillet-h')];
  const id = p.id || '';
  if (id === 'top') return [A('sketch', 'Croquis aquí', 'q-sketch'), A('extrude', 'Empujar o tirar', 'q-pushpull'), A('hole', 'Agujero', 'q-hole'), A('measure', 'Medir', 'q-measure')];
  if (id === 'bottom') return [A('sketch', 'Croquis aquí', 'q-sketch'), A('hole', 'Agujero', 'q-hole'), A('measure', 'Medir', 'q-measure')];
  if (id.startsWith('side:')) return [A('sketch', 'Croquis aquí', 'q-sketch'), A('measure', 'Medir', 'q-measure')];
  if (id.startsWith('corner:')) return [A(p.label.startsWith('Red') ? 'fillet' : 'chamfer', 'Editar ' + (p.fid || ''), 'q-edit-corner'), A('measure', 'Medir', 'q-measure'), A('delete', 'Eliminar ' + (p.fid || ''), 'q-delete')];
  if (id.startsWith('hole:')) return [A('hole', 'Editar ' + p.fid, 'q-edit-hole'), A('measure', 'Medir', 'q-measure'), A('delete', 'Eliminar ' + p.fid, 'q-delete')];
  if (id.startsWith('boss:')) return [A('extrude', 'Editar ' + p.fid, 'q-edit-boss'), id.endsWith(':top') ? A('sketch', 'Croquis aquí', 'q-sketch-boss') : null, A('measure', 'Medir', 'q-measure'), A('delete', 'Eliminar ' + p.fid, 'q-delete')].filter(Boolean);
  if (id.startsWith('floor:') || id.startsWith('wall:')) return [A('extrude', 'Editar ' + p.fid, 'q-edit-boss'), A('measure', 'Medir', 'q-measure'), A('delete', 'Eliminar ' + p.fid, 'q-delete')];
  return [A('measure', 'Medir', 'q-measure')];
}
function startTool(kind, opts = {}) {
  closeOverlays();
  const draft = clone(S.doc);
  S.tool = { kind, draft, ...opts };
  S.mcard = null;
  const d = draft;
  if (kind === 'extrude') {
    if (opts.fid) { S.tool.isNew = false; const f = d.feats.find(x => x.id === opts.fid); S.tool.base = f.id === 'Extrude1'; S.tool.f = f; }
    else {
      const sk = d.feats.find(x => x.id === opts.sk), base = !!S.E.base, face = !['XY', 'XZ', 'YZ'].includes(sk.plane);
      const f = { id: nextId('Extrude', d), t: 'extrude', sk: opts.sk, ent: opts.ent, dist: '10', op: base ? 'join' : 'new', dir: 1 };
      if (!base || (!face && opts.forceNew)) f.op = 'new';
      if (f.op === 'new') { f.body = 'Body' + (d.n.Body = (d.n.Body || 1) + 1); }
      d.feats.push(f); S.tool.fid = f.id; S.tool.isNew = true; S.tool.f = f;
    }
    S.tool.fid = S.tool.fid || opts.fid;
  }
  if (kind === 'fillet') {
    if (opts.fid) { S.tool.fid = opts.fid; }
    else { const type = opts.type || 'fillet'; const f = { id: nextId(type === 'fillet' ? 'Fillet' : 'Chamfer', d), t: type, r: type === 'fillet' ? '3' : '2', corners: [opts.k] }; d.feats.push(f); S.tool.fid = f.id; }
    S.tool.f = d.feats.find(x => x.id === S.tool.fid);
  }
  if (kind === 'hole') {
    if (opts.fid) S.tool.fid = opts.fid;
    else { const f = { id: nextId('Hole', d), t: 'hole', d: '6', x: String(opts.x ?? 0), y: String(opts.y ?? 0) }; d.feats.push(f); S.tool.fid = f.id; S.tool.isNew = true; }
  }
  if (kind === 'measure' || kind === 'delete' || kind === 'plane') S.tool.draft = null;
  S.sel = kind === 'measure' ? S.sel : null;
  rebuild(); renderUI();
}
function applyTool() {
  const t = S.tool; if (!t) return;
  if (t.draft) {
    const err = t.fid && S.E.ferr[t.fid];
    if (err) return toast(err);
    pushUndo(toolInfo(t.kind === 'fillet' ? t.f.t : t.kind)[1]);
    S.doc = t.draft;
  }
  const after = t.after;
  S.tool = null; S.sel = null; rebuild(); renderUI();
  if (after) after();
}
function cancelTool() { S.tool = null; S.mcard = null; rebuild(); renderUI(); }
function deleteSelection() {
  const p = S.sel; if (!p) return toast('Selecciona una cara, un agujero o un perfil');
  let fid = p.fid;
  if (p.kind === 'profile') fid = p.sk;
  if (!fid) return toast('Esto pertenece a la pieza base: edita su croquis');
  const label = 'Eliminar ' + fid;
  pushUndo(label);
  S.doc.feats = S.doc.feats.filter(f => f.id !== fid && !(f.t === 'extrude' && f.sk === fid));
  S.sel = null; if (S.tool && S.tool.kind === 'delete') S.tool = null;
  rebuild(); renderUI(); toast(fid + ' eliminado', true);
}

// ================================================================ sketch mode
function enterSketch(plane, editId) {
  closeOverlays();
  const saved = { q: camS.q.clone(), t: camS.target.clone(), z: camS.zoom };
  const snap = clone(S.doc), undoLen = S.undo.length;
  let fid = editId, isNew = false;
  if (!fid) {
    pushUndo('Croquis');
    fid = nextId('Sketch', S.doc); S.doc.feats.push({ id: fid, t: 'sketch', plane, ents: [] }); isNew = true;
  }
  S.tool = null; S.sel = null; S.mcard = null;
  S.mode = 'sketch';
  S.sk = { fid, tool: null, anchor: null, cur: null, sel: [], isNew, saved, snap, undoLen };
  rebuild();
  const F = skFrame();
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.v, F.n));
  // fit the body (or a 100 mm square) seen straight on
  const box = bounds(); const to = fitView(q, box, 0.66);
  to.t = F.o.clone().addScaledVector(F.n, 0).add(box.getCenter(V3()).sub(F.o).projectOnPlane(F.n)).addScaledVector(F.v, -30 / (H() * to.z / FR));
  animCam(to, 480);
  renderUI();
}
function exitSketch(silent) {
  const sk = S.sk; if (!sk) return;
  S.mode = 'model'; S.sk = null;
  animCam(sk.saved, 420);
  rebuild(); renderUI();
  if (silent) return;
  const f = findF(sk.fid);
  if (f && !f.ents.length && sk.isNew) { S.doc.feats = S.doc.feats.filter(x => x.id !== f.id); S.undo.length = Math.min(S.undo.length, sk.undoLen); rebuild(); renderUI(); return; }
  const prof = f && f.ents.find(e => M.isProfile(e) && !e.cons && !e.base);
  if (prof && !consumed(f.id)) setTimeout(() => startTool('extrude', { sk: f.id, ent: prof.id }), 300);
}
function cancelSketch() {
  const sk = S.sk;
  S.doc = clone(sk.snap); S.undo.length = Math.min(S.undo.length, sk.undoLen); S.redo = [];
  S.sk.isNew = false; exitSketch(true); toast('Croquis descartado');
}
function setSkTool(t) { const sk = S.sk; sk.tool = sk.tool === t ? null : t; sk.anchor = null; sk.cur = null; if (t) sk.sel = []; renderUI(); kick(); }
const newEntId = () => 'e' + (S.doc.n.ent = (S.doc.n.ent || 1) + 1);
function skAdd(label, ent) { commit(label, d => { d.feats.find(f => f.id === S.sk.fid).ents.push(ent); }); }
function skPlace(pt) {
  const sk = S.sk, t = sk.tool;
  if (t === 'point') { skAdd('Punto', { id: newEntId(), t: 'point', x: fmt(pt.p[0]), y: fmt(pt.p[1]), pin: pt.pin ? { p: pt.p } : null }); return; }
  if (!sk.anchor) { sk.anchor = pt; sk.cur = null; renderStatusOnly(); kick(); return; }
  const a = sk.anchor.p, b = pt.p;
  if (t === 'rect') {
    const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
    if (w < 0.5 || h < 0.5) return;
    let pin = sk.anchor.pin ? { p: a } : pt.pin ? { p: b } : null, px = a[0], py = a[1], sx = Math.sign(b[0] - a[0]), sy = Math.sign(b[1] - a[1]);
    if (!sk.anchor.pin && pt.pin) { px = b[0]; py = b[1]; sx = -sx; sy = -sy; }
    skAdd('Rectángulo', { id: newEntId(), t: 'rect', px: fmt(px), py: fmt(py), sx, sy, w: fmt(w), h: fmt(h), dw: true, dh: true, pin });
    sk.anchor = null;
  } else if (t === 'circle') {
    const r = Math.hypot(b[0] - a[0], b[1] - a[1]); if (r < 0.5) return;
    skAdd('Círculo', { id: newEntId(), t: 'circle', cx: fmt(a[0]), cy: fmt(a[1]), d: fmt(2 * r), dd: true, pin: !!sk.anchor.pin });
    sk.anchor = null;
  } else if (t === 'line') {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) { sk.anchor = null; renderUI(); return; }
    const H_ = Math.abs(b[1] - a[1]) < 1e-6, V_ = Math.abs(b[0] - a[0]) < 1e-6;
    const closes = sk.chain0 && Math.hypot(b[0] - sk.chain0[0], b[1] - sk.chain0[1]) < 1e-6;
    skAdd('Línea', { id: newEntId(), t: 'line', ax: fmt(a[0]), ay: fmt(a[1]), bx: fmt(b[0]), by: fmt(b[1]), H: H_, V: V_, pinA: !!sk.anchor.pin || !!sk.chainPrev, pinB: !!pt.pin });
    if (!sk.chain0) sk.chain0 = a;
    if (closes) { sk.anchor = null; sk.chain0 = null; sk.chainPrev = null; }
    else { sk.anchor = { p: b, pin: 'pt', l: 'Extremo' }; sk.chainPrev = true; }
  }
  sk.cur = null; renderUI(); kick();
}
function tapSketch(x, y) {
  const sk = S.sk;
  if (sk.tool && ['line', 'rect', 'circle', 'point'].includes(sk.tool)) return skPlace(snapSk(x, y));
  const id = skHit(x, y);
  if (sk.tool === 'dimension') {
    if (!id) return toast('Toca una línea, un círculo o un rectángulo');
    const e = skEnt(id); commit('Cota', d => { const en = d.feats.find(f => f.id === sk.fid).ents.find(q => q.id === id); if (en.t === 'rect') { en.dw = true; en.dh = true; } if (en.t === 'circle') en.dd = true; if (en.t === 'line') en.dl = true; });
    void e; return;
  }
  if (sk.tool === 'construction') { if (id) commit('Construcción', d => { const en = d.feats.find(f => f.id === sk.fid).ents.find(q => q.id === id); en.cons = !en.cons; }); return; }
  if (!id) { sk.sel = []; renderUI(); kick(); return; }
  const i = sk.sel.indexOf(id);
  if (i >= 0) sk.sel.splice(i, 1); else { sk.sel.push(id); if (sk.sel.length > 2) sk.sel.shift(); }
  renderUI(); kick();
}
function constraintChips() {
  const sk = S.sk; if (!sk || !sk.sel.length) return [];
  const ents = sk.sel.map(skEnt).filter(Boolean);
  if (ents.some(e => e.base)) return ['dimHint'];
  const types = ents.map(e => e.t).sort().join('+');
  const c = [];
  if (types === 'line') c.push('H', 'V', 'dim', 'fix');
  else if (types === 'rect') c.push('sym', 'sq', 'dim', 'fix');
  else if (types === 'circle') c.push('sym', 'dim', 'fix');
  else if (types === 'point') c.push('sym', 'fix');
  else if (types === 'line+line') c.push('par', 'perp', 'eq', 'coin');
  else if (types === 'circle+circle') c.push('conc', 'eq');
  else if (types === 'circle+line') c.push('tan');
  else if (types === 'line+point') c.push('coin', 'mid');
  c.push('cons', 'del');
  return c;
}
function applyConstraint(k) {
  const sk = S.sk, ids = sk.sel.slice();
  const label = (CONSTRAINTS[k] || [, k])[1];
  commit(label, d => {
    const f = d.feats.find(x => x.id === sk.fid), E = ids.map(id => f.ents.find(e => e.id === id));
    const g = ids.map(id => skGeom(id));
    const [a, b] = E, [ga, gb] = g;
    if (k === 'del') { f.ents = f.ents.filter(e => !ids.includes(e.id)); sk.sel = []; return; }
    if (k === 'cons') { E.forEach(e => { e.cons = !e.cons; }); return; }
    if (k === 'fix') { E.forEach(e => { e.fix = true; }); return; }
    if (k === 'dim') { if (a.t === 'rect') { a.dw = a.dh = true; } if (a.t === 'circle') a.dd = true; if (a.t === 'line') a.dl = true; return; }
    if (k === 'H') { a.by = a.ay; a.H = true; a.V = false; return; }
    if (k === 'V') { a.bx = a.ax; a.V = true; a.H = false; return; }
    if (k === 'sym') {
      if (a.t === 'rect') { a.sym = true; a.pin = null; }
      if (a.t === 'circle') { a.cx = '0'; a.cy = '0'; a.pin = true; }
      if (a.t === 'point') { a.x = '0'; a.y = '0'; a.pin = { p: [0, 0] }; }
      return;
    }
    if (k === 'sq') { a.h = a.w; a.sq = true; return; }
    if (k === 'par' || k === 'perp' || k === 'eq') {
      const ta = Math.atan2(ga.b[1] - ga.a[1], ga.b[0] - ga.a[0]), la = Math.hypot(ga.b[0] - ga.a[0], ga.b[1] - ga.a[1]);
      const tb0 = Math.atan2(gb.b[1] - gb.a[1], gb.b[0] - gb.a[0]), lb = Math.hypot(gb.b[0] - gb.a[0], gb.b[1] - gb.a[1]);
      let t = tb0, L = lb;
      if (k === 'par') { t = Math.cos(tb0 - ta) >= 0 ? ta : ta + Math.PI; }
      if (k === 'perp') { t = Math.sin(tb0 - ta) >= 0 ? ta + Math.PI / 2 : ta - Math.PI / 2; }
      if (k === 'eq') L = la;
      b.bx = fmt(gb.a[0] + Math.cos(t) * L); b.by = fmt(gb.a[1] + Math.sin(t) * L); b.relk = k; b.rel = true; b.H = b.V = false;
      return;
    }
    if (k === 'coin') {
      if (b.t === 'point' || a.t === 'point') {
        const pt = a.t === 'point' ? a : b, ln = a.t === 'point' ? gb : ga, lnE = a.t === 'point' ? b : a; void ln;
        pt.x = lnE.ax; pt.y = lnE.ay; pt.pin = { p: [+lnE.ax, +lnE.ay] }; return;
      }
      const pa = [ga.a, ga.b], pb = [gb.a, gb.b]; let best = [0, 0, 1e9];
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const dd = Math.hypot(pa[i][0] - pb[j][0], pa[i][1] - pb[j][1]); if (dd < best[2]) best = [i, j, dd]; }
      const P = pa[best[0]]; if (best[1] === 0) { b.ax = fmt(P[0]); b.ay = fmt(P[1]); b.pinA = true; } else { b.bx = fmt(P[0]); b.by = fmt(P[1]); b.pinB = true; }
      return;
    }
    if (k === 'mid') {
      const pt = a.t === 'point' ? a : b, lnG = a.t === 'point' ? gb : ga;
      pt.x = fmt((lnG.a[0] + lnG.b[0]) / 2); pt.y = fmt((lnG.a[1] + lnG.b[1]) / 2); pt.pin = { p: [+pt.x, +pt.y] }; return;
    }
    if (k === 'conc') { b.cx = a.cx; b.cy = a.cy; b.pin = true; b.relk = 'conc'; return; }
    if (k === 'tan') {
      const C = a.t === 'circle' ? a : b, cg = a.t === 'circle' ? ga : gb, lg = a.t === 'circle' ? gb : ga;
      const dx = lg.b[0] - lg.a[0], dy = lg.b[1] - lg.a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
      const dist = (cg.cx - lg.a[0]) * nx + (cg.cy - lg.a[1]) * ny, s = dist >= 0 ? 1 : -1, mv = s * cg.r - dist;
      C.cx = fmt(cg.cx + nx * mv); C.cy = fmt(cg.cy + ny * mv); C.relk = 'tan'; C.rel = true; return;
    }
  });
  if (k === 'eq' && sk.sel.length === 2) {
    const [a, b] = sk.sel.map(skEnt);
    if (a.t === 'circle' && b.t === 'circle') { commit('Igual', d => { const f = d.feats.find(x => x.id === sk.fid); f.ents.find(e => e.id === b.id).d = a.d; }); S.undo.splice(S.undo.length - 2, 1); }
  }
}

// ================================================================ UI rendering
function renderUI() {
  renderTop(); renderRail(); renderBrowser(); renderBottom(); renderCtx(); renderSheet(); renderStatusOnly();
  $('#about').style.display = ''; kick();
}
function renderTop() {
  const el = $('#top');
  el.style.maxWidth = S.mode === 'sketch' ? 'calc(100% - 24px)' : '';
  if (S.mode === 'sketch') {
    const f = skFeat(), dof = skDofTotal(), n = f.ents.filter(e => !e.cons).length;
    el.innerHTML = `<div class="card skpill">${icon('sketch')}<div style="min-width:0"><b style="font-size:14px;font-weight:650">${f.id}</b><small style="display:block;font-size:11.5px;color:var(--muted);white-space:nowrap">${M.PLANE_NAME[f.plane]}</small></div>`
      + (n ? `<span class="dof ${dof ? '' : 'ok'}">${dof ? dof + ' libres' : 'Definido'}</span>` : '')
      + `<button class="ib" data-act="glyphs" aria-pressed="${S.glyphs}" aria-label="Mostrar restricciones">${glyph(S.glyphs ? 'eye' : 'eyeOff')}</button>`
      + `<button class="ib" data-act="sk-cancel" aria-label="Descartar cambios del croquis">${glyph('x')}</button></div>`;
    return;
  }
  el.innerHTML = `<div class="card"><button class="ib" data-act="browser" aria-pressed="${S.browser}" aria-label="Navegador del modelo">${glyph('tree')}</button></div>`
    + `<div class="card doc"><div class="t"><b>Soporte</b><small>${S.undo.length ? 'Guardado · ' + S.undo.length + ' cambios' : 'Guardado'}</small></div></div>`;
}
function renderRail() {
  const el = $('#rail');
  el.style.display = S.mode === 'sketch' ? 'none' : '';
  el.innerHTML = `<button class="ib" data-act="fit" aria-label="Encuadrar">${glyph('home')}</button>`
    + `<button class="ib" data-act="params" aria-label="Parámetros">${glyph('sliders')}</button>`
    + `<button class="ib" data-act="display" aria-label="Visualización">${glyph('layers')}</button>`
    + `<button class="ib" data-act="export" aria-label="Exportar">${glyph('share')}</button>`;
}
function featVal(f) {
  const E = S.E, v = ex => { try { return fmt(M.evalExpr(ex, E.vals)); } catch (e) { return '?'; } };
  const pre = ex => (paramOf(ex) ? paramOf(ex) + ' ' : '');
  if (f.t === 'sketch') return M.PLANE_NAME[f.plane];
  if (f.t === 'extrude') return pre(f.dist) + v(f.dist) + ' mm' + (f.op === 'cut' ? ' · corte' : f.op === 'new' && f.id !== 'Extrude1' ? ' · cuerpo nuevo' : '');
  if (f.t === 'fillet') return (paramOf(f.r) ? pre(f.r) : 'R') + v(f.r) + (f.corners.length < 4 ? ' · ' + f.corners.length + (f.corners.length === 1 ? ' arista' : ' aristas') : '');
  if (f.t === 'chamfer') return (paramOf(f.r) ? pre(f.r) : 'C') + v(f.r) + (f.corners.length < 4 ? ' · ' + f.corners.length + (f.corners.length === 1 ? ' arista' : ' aristas') : '');
  if (f.t === 'hole') return (f.pat ? '4× ' : '') + 'Ø' + v(f.d);
  return '';
}
function renderBrowser() {
  const el = $('#browser');
  el.hidden = !S.browser || S.mode === 'sketch';
  if (el.hidden) return;
  const d = S.doc, E = S.E;
  const eye = (id, on) => `<button class="eye" data-act="vis" data-id="${id}" aria-label="${on ? 'Ocultar' : 'Mostrar'} ${id}">${glyph(on ? 'eye' : 'eyeOff')}</button>`;
  let h = `<div class="bh">Navegador<button class="ib" data-act="browser" aria-label="Cerrar navegador">${glyph('chevL')}</button></div>`;
  const bodies = ['Body1'].concat(d.feats.filter(f => f.t === 'extrude' && f.op === 'new' && f.body).map(f => f.body));
  h += `<div class="grp">Cuerpos</div>` + bodies.map(b => `<div class="row">${eye(b, S.vis[b] !== false)}${icon('union')}<span class="nm">${b}</span></div>`).join('');
  const sks = d.feats.filter(f => f.t === 'sketch');
  h += `<div class="grp">Croquis</div>` + sks.map(f => `<div class="row">${eye(f.id, skVisible(f.id))}<button class="row" style="padding:0;min-height:40px" data-act="edit-feat" data-id="${f.id}">${icon('sketch')}<span class="nm">${f.id}</span><span class="val">${esc(M.PLANE_NAME[f.plane])}</span></button></div>`).join('');
  h += `<div class="grp">Historial</div>`;
  for (const f of d.feats) {
    const err = E.ferr[f.id];
    const ic = f.pat ? 'patternLinear' : M.FEAT_ICON[f.t];
    h += `<div class="row ${f.sup ? 'sup' : ''} ${err ? 'err' : ''} ${S.open[f.id] ? 'on' : ''}"><button class="row" style="padding:0" data-act="edit-feat" data-id="${f.id}">${icon(ic)}<span class="nm">${f.id}</span><span class="val">${err ? '⚠ ' + esc(err) : esc(featVal(f))}</span></button>`
      + `<button class="eye" data-act="feat-more" data-id="${f.id}" aria-label="Más acciones de ${f.id}">${glyph('more')}</button></div>`;
    if (S.open[f.id]) h += `<div class="rowacts"><button class="chipbtn" data-act="feat-sup" data-id="${f.id}">${f.sup ? 'Activar' : 'Suprimir'}</button><button class="chipbtn danger" data-act="feat-del" data-id="${f.id}">${glyph('trash')}Eliminar</button></div>`;
  }
  el.innerHTML = h;
}
function toolButtons(groups, active) {
  let h = '';
  groups.forEach(([, items], gi) => {
    if (gi) h += '<span class="sep"></span>';
    for (const [id, name] of items) h += `<button class="tb" data-act="tool" data-id="${id}" aria-label="${name}" aria-pressed="${active === id}">${icon(id)}</button>`;
  });
  return h;
}
function renderBottom() {
  const sk = S.mode === 'sketch', t = S.tool;
  const ur = `<div class="card ur"><button class="ib" data-act="undo" aria-label="Deshacer" ${S.undo.length && !t ? '' : 'disabled'}>${glyph('undo')}</button><button class="ib" data-act="redo" aria-label="Rehacer" ${S.redo.length && !t ? '' : 'disabled'}>${glyph('redo')}</button></div>`;
  let fab = '';
  if (sk) fab = `<button class="fab done" data-act="sk-finish" aria-label="Terminar croquis">${glyph('check')}</button>`;
  else if (!t) fab = `<button class="fab" data-act="fab-sketch" aria-label="Nuevo croquis">${glyph('pencil')}</button>`;
  $('#rowbar').innerHTML = (t && !sk ? '<span></span>' : ur) + '<div id="status"></div>' + (fab || '<span style="width:58px"></span>');
  const dw = $('#dockwrap');
  if (t && !sk) { dw.innerHTML = toolBar(); return; }
  const groups = sk ? SKETCH_TOOLS : MODEL_TOOLS;
  dw.innerHTML = `<div id="dock" class="card"><div id="tools">${toolButtons(groups, sk ? S.sk.tool : null)}</div><button class="more" data-act="alltools" aria-label="Todas las herramientas">${glyph('grid')}</button></div>`;
}
function toolBar() {
  const t = S.tool, E = S.E;
  const info = toolInfo(t.kind === 'fillet' ? t.f.t : t.kind);
  const err = t.fid && E.ferr[t.fid];
  let opts = '', hint = info[3];
  if (t.kind === 'extrude' && t.isNew) {
    const f = t.f;
    const o = (op, ic, l) => `<button class="opt" data-act="ex-op" data-id="${op}" aria-pressed="${f.op === op}" aria-label="${l}">${icon(ic)}</button>`;
    opts = (E.base ? o('join', 'join', 'Unir al cuerpo') + o('cut', 'cut', 'Cortar') : '') + o('new', 'newBody', 'Cuerpo nuevo') + `<button class="opt" data-act="ex-flip" aria-label="Invertir dirección">${icon('flip')}</button>`;
    hint = f.op === 'cut' ? 'Corta hacia dentro · arrastra la flecha' : 'Arrastra la flecha o toca el valor';
  }
  if (t.kind === 'extrude' && !t.isNew) hint = t.base ? 'Empuja o tira de la cara · cambia T' : 'Arrastra la flecha o toca el valor';
  if (t.kind === 'fillet') {
    const f = t.f;
    opts = `<button class="opt" data-act="fl-type" data-id="fillet" aria-pressed="${f.t === 'fillet'}" aria-label="Redondeo">${icon('fillet')}</button><button class="opt" data-act="fl-type" data-id="chamfer" aria-pressed="${f.t === 'chamfer'}" aria-label="Chaflán">${icon('chamfer')}</button><button class="opt" data-act="fl-all" aria-label="Las 4 aristas verticales">${icon('allVertical')}</button>`;
    hint = f.corners.length + (f.corners.length === 1 ? ' arista' : ' aristas') + ' · toca más aristas';
  }
  if (t.kind === 'hole') {
    const f = findF(t.fid), hl = E.holes.find(h => h.fid === t.fid);
    hint = f && f.pat ? 'Patrón de 4 · arrastra Ø' : 'Toca la cara para moverlo';
    if (f && hl && !f.pat) opts = ['x', 'y'].map(k => `<button class="opt" style="width:auto;padding:0 10px;font-weight:650;font-size:14px;font-variant-numeric:tabular-nums" data-act="hole-xy" data-id="${k}" aria-label="Posición ${k.toUpperCase()}"><span style="color:var(--muted);margin-right:4px">${k}</span>${nfmt(hl[k])}</button>`).join('');
  }
  if (t.kind === 'measure') hint = 'Toca caras, aristas o el vacío (cuerpo)';
  if (t.kind === 'delete') hint = 'Toca lo que quieras borrar';
  if (t.kind === 'plane') { hint = 'Toca un plano o una cara plana'; opts = ['XY', 'XZ', 'YZ'].map(k => `<button class="opt" style="width:auto;padding:0 10px;font-weight:700;font-size:13px;color:#8A5300" data-act="plane-pick" data-id="${k}">${k}</button>`).join(''); }
  if (err) hint = `<span style="color:var(--red)">⚠ ${esc(err)}</span>`;
  const needsApply = !!t.draft;
  const wide = opts && W() < 430;
  const head = `<div class="ti">${icon(t.kind === 'fillet' ? t.f.t : t.kind === 'plane' ? 'sketch' : t.kind)}<div style="min-width:0"><b>${info[1]}</b><small>${hint}</small></div></div>`;
  const go = `<button class="go no" data-act="tool-cancel" aria-label="${needsApply ? 'Cancelar' : 'Cerrar'}">${glyph('x')}</button>` + (needsApply ? `<button class="go yes" data-act="tool-apply" aria-label="Aplicar" ${err ? 'disabled' : ''}>${glyph('check')}</button>` : '');
  if (wide) return `<div class="card optrow">${opts}</div><div class="card toolbar">${head}${go}</div>`;
  return `<div class="card toolbar">${head}${opts ? `<div class="opts">${opts}</div>` : ''}${go}</div>`;
}
function renderStatusOnly() {
  const el = $('#status'); if (!el) return;
  let s = '';
  if (S.mode === 'sketch') {
    const sk = S.sk, t = sk.tool;
    if (t === 'rect') s = sk.anchor ? 'Toca o arrastra hasta la <b>esquina opuesta</b>' : 'Toca la <b>primera esquina</b>';
    else if (t === 'circle') s = sk.anchor ? 'Toca el <b>borde</b>' : 'Toca el <b>centro</b>';
    else if (t === 'line') s = sk.anchor ? 'Toca el <b>siguiente punto</b>' : 'Toca el <b>inicio</b>';
    else if (t === 'point') s = 'Toca donde va el <b>punto</b>';
    else if (t === 'dimension') s = 'Toca una <b>curva</b> para acotarla';
    else if (t === 'construction') s = 'Toca curvas para hacerlas <b>auxiliares</b>';
    else if (sk.sel.length) s = '';
    else s = skFeat().ents.length ? 'Toca una curva para ver sus <b>restricciones</b>' : 'Elige una herramienta de <b>dibujo</b>';
  } else if (!S.tool) s = S.sel ? '' : 'Toca una <b>cara</b> o una <b>arista</b>';
  el.innerHTML = s;
}
function renderCtx() {
  const el = $('#ctx');
  let items = [], label = '';
  if (S.mode === 'model' && !S.tool && S.sel) { items = quickActions(S.sel); label = S.sel.label; }
  if (S.mode === 'sketch' && S.sk.sel.length && !S.sk.tool) {
    const chips = constraintChips();
    const ents = S.sk.sel.map(skEnt).filter(Boolean);
    const names = { rect: 'Rectángulo', circle: 'Círculo', line: 'Línea', point: 'Punto' };
    label = ents.map(e => names[e.t]).join(' + ');
    const dof = ents.reduce((s, e) => s + M.entDof(e), 0);
    label += ents.some(e => e.base) ? ' · base: cambia W y L en las cotas' : dof ? `<span class="dofs">· ${dof} libres</span>` : ' · definido';
    items = chips.filter(c => c !== 'dimHint').map(k => ({ ic: CONSTRAINTS[k][0], label: CONSTRAINTS[k][1], act: 'con', id: k }));
  }
  if (!items.length && !label) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<div class="ctxlbl">${label}</div>` + (items.length ? `<div class="card ctxbar">${items.map(it => `<button class="tb" data-act="${it.act}" data-id="${it.id || ''}" data-ic="${it.ic}" aria-label="${esc(it.label)}">${icon(it.ic)}</button>`).join('')}</div>` : '');
  // place it: near the tap in the model, above the dock in a sketch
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
  if (S.sheet === 'keypad') {
    const kp = S.kp, r = kpEval(kp.expr), s = kp.s;
    const lowOk = r.ok && (s.signed || r.v >= (s.min || 0));
    const params = doc().params.filter(p => p.n !== kp.param);
    const keys = [['7', '8', '9', 'back'], ['4', '5', '6', '/'], ['1', '2', '3', '*'], ['.', '0', '-', '+']];
    const lab = { back: glyph('backspace'), '/': '÷', '*': '×', '-': '−' };
    sh.innerHTML = `<div class="sh">${icon(s.iconName || 'dimension')}<b>${esc(s.label)}${kp.param ? ` <span class="pchip" style="height:26px;padding:0 7px;font-size:13px">${kp.param}</span>` : ''}</b><button class="ib" data-act="kp-cancel" aria-label="Cancelar">${glyph('x')}</button></div>`
      + `<div class="kdisp"><div class="ex">${esc(kp.expr.replace(/\*/g, '×').replace(/\//g, '÷'))}<i></i></div><div class="res ${r.ok && lowOk ? '' : 'bad'}">${r.ok ? (lowOk ? '= ' + nfmt(r.v) + ' mm' : 'Mínimo ' + (s.min || 0)) : esc(kp.expr ? r.err : '')}</div></div>`
      + `<div class="pchips">${params.map(p => `<button class="pchip" data-act="kp" data-id="${p.n}">${p.n}<span>${fmt(S.E.vals[p.n])}</span></button>`).join('')}<button class="pchip" data-act="kp" data-id="(">(</button><button class="pchip" data-act="kp" data-id=")">)</button></div>`
      + `<div class="keys">${keys.flat().map(k => `<button class="key ${/[\d.]/.test(k) ? '' : 'op'}" data-act="kp" data-id="${k}" aria-label="${k === 'back' ? 'Borrar' : k}">${lab[k] || k}</button>`).join('')}`
      + `<button class="key op" data-act="kp" data-id="clear" aria-label="Borrar todo">C</button><button class="key op" data-act="kp-param" aria-label="Guardar como parámetro" style="font-size:13px;font-weight:650;line-height:1.1">Nuevo<br>parám.</button><button class="key ok" data-act="kp-apply" ${r.ok && lowOk ? '' : 'disabled'}>Aplicar</button></div>`;
    return;
  }
  if (S.sheet === 'params') {
    const ps = S.doc.params;
    sh.innerHTML = `<div class="sh">${glyph('sliders')}<b>Parámetros</b><button class="ib" data-act="sheet-close" aria-label="Cerrar">${glyph('x')}</button></div>`
      + ps.map(p => `<div class="prow"><span class="pn">${p.n}</span><span class="pd"><b>${esc(p.d)}</b>${/^[\d.]+$/.test(p.e) ? '' : '= ' + esc(p.e)}</span><button class="pv ${S.E.perr[p.n] ? 'bad' : ''}" data-act="param-edit" data-id="${p.n}">${S.E.perr[p.n] ? '⚠' : fmt(S.E.vals[p.n])}<small>mm</small></button></div>`).join('')
      + `<div style="padding-top:10px"><button class="chipbtn" data-act="param-new">${glyph('plus')}Nuevo parámetro</button></div>`;
    return;
  }
  if (S.sheet === 'display') {
    const b = (k, ic, l) => `<button data-act="disp" data-id="${k}" aria-pressed="${S.display === k}">${icon(ic)}${l}</button>`;
    sh.innerHTML = `<div class="sh">${glyph('layers')}<b>Visualización</b><button class="ib" data-act="sheet-close" aria-label="Cerrar">${glyph('x')}</button></div>`
      + `<div class="disp">${b('shaded', 'appearance', 'Sombreado')}${b('wire', 'select', 'Aristas')}${b('xray', 'section', 'Rayos X')}</div>`
      + `<div style="display:flex;gap:8px;margin-top:10px"><button class="chipbtn" data-act="grid" aria-pressed="${S.grid}">${glyph('grid')}Rejilla ${S.grid ? 'sí' : 'no'}</button><button class="chipbtn" data-act="glyphs">${glyph('eye')}Restricciones ${S.glyphs ? 'sí' : 'no'}</button></div>`;
    return;
  }
  if (S.sheet === 'export') {
    const b = (ic, l, s) => `<button class="expbtn" data-act="exp" data-id="${l}">${icon(ic)}<span>${l}<small>${s}</small></span></button>`;
    sh.innerHTML = `<div class="sh">${glyph('share')}<b>Exportar</b><button class="ib" data-act="sheet-close" aria-label="Cerrar">${glyph('x')}</button></div>`
      + `<div class="expgrid">${b('fileStl', 'STL', 'Malla para imprimir')}${b('file3mf', '3MF', 'Malla con unidades')}${b('fileStep', 'STEP', 'Sólido para otro CAD')}${b('print3d', 'Imprimir', 'Abrir en el laminador')}</div>`;
    return;
  }
  if (S.sheet === 'alltools') {
    const groups = S.mode === 'sketch' ? SKETCH_TOOLS : MODEL_TOOLS;
    sh.innerHTML = `<div class="sh">${glyph('grid')}<b>${S.mode === 'sketch' ? 'Herramientas de croquis' : 'Herramientas'}</b><button class="ib" data-act="sheet-close" aria-label="Cerrar">${glyph('x')}</button></div>`
      + groups.map(([g, items]) => `<div class="allgrp">${g}</div><div class="allgrid">${items.map(([id, name, , , live]) => `<button class="allbtn ${live ? '' : 'na'}" data-act="tool" data-id="${id}">${icon(id)}${name}</button>`).join('')}</div>`).join('')
      + (S.mode === 'sketch' ? `<div class="allgrp">Restricciones (salen al tocar curvas)</div><div class="allgrid">${['H', 'V', 'coin', 'conc', 'tan', 'perp', 'par', 'eq', 'mid', 'sym', 'fix'].map(k => `<div class="allbtn na">${icon(CONSTRAINTS[k][0])}${CONSTRAINTS[k][1]}</div>`).join('')}</div>` : '');
  }
}
function closeOverlays() { S.sheet = null; S.kp = null; S.browser = S.browser && S.mode !== 'sketch' ? S.browser : false; hideTip(); }

// ================================================================ actions
let toastT = 0;
function toast(msg, withUndo) {
  const el = $('#toast'); el.innerHTML = esc(msg) + (withUndo ? ' <button data-act="undo">Deshacer</button>' : '');
  el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), withUndo ? 4200 : 2400);
}
function activateTool(id) {
  const info = toolInfo(id);
  if (S.sheet === 'alltools') S.sheet = null;
  if (S.mode === 'sketch') {
    if (!info[4]) { showTip(id, true); return; }
    if (['line', 'rect', 'circle', 'point', 'dimension', 'construction'].includes(id)) return setSkTool(id);
    return;
  }
  if (!info[4]) { showTip(id, true); return; }
  const sel = S.sel;
  switch (id) {
    case 'sketch': if (sel && sel.plane) return enterSketch(sel.plane); return startTool('plane');
    case 'extrude':
      if (sel && sel.kind === 'profile') return startTool('extrude', { sk: sel.sk, ent: sel.ent });
      if (sel && sel.id === 'top') return startTool('extrude', { fid: 'Extrude1' });
      if (sel && sel.fid && sel.id.startsWith('boss')) return startTool('extrude', { fid: sel.fid });
      { const sk = [...S.doc.feats].reverse().find(f => f.t === 'sketch' && !consumed(f.id) && f.ents.some(e => M.isProfile(e) && !e.cons)); if (sk) return startTool('extrude', { sk: sk.id, ent: sk.ents.find(e => M.isProfile(e) && !e.cons).id }); }
      return startTool('extrude', { fid: 'Extrude1' });
    case 'fillet': case 'chamfer':
      if (sel && sel.kind === 'edge' && sel.vertical) return startTool('fillet', { k: sel.k, type: id });
      if (sel && sel.id && sel.id.startsWith('corner:') && sel.fid) { const t = startToolRet('fillet', { fid: sel.fid }); if (t && t.f.t !== id) { t.f.t = id; rebuild(); renderUI(); } return; }
      { const free = [0, 1, 2, 3].find(k => !S.E.corners[k] || !S.E.corners[k].r); if (free !== undefined) return startTool('fillet', { k: free, type: id }); }
      { const fid = S.E.cornerFeat.find(Boolean); if (fid) { startTool('fillet', { fid }); if (S.tool.f.t !== id) { S.tool.f.t = id; rebuild(); renderUI(); } } }
      return;
    case 'hole': if (sel && sel.id === 'top' && sel.point) return startTool('hole', { x: Math.round(sel.point.x), y: Math.round(sel.point.y) }); return startTool('hole', { x: 0, y: S.E.base ? -Math.round(S.E.base.L / 4) : 0 });
    case 'measure': startTool('measure'); if (sel) { const pt = S.selPt || [W() / 2, H() / 2]; showMeasure(sel, pt[0], pt[1]); } return;
    case 'delete': if (sel) return deleteSelection(); return startTool('delete');
  }
}
function startToolRet(k, o) { startTool(k, o); return S.tool; }
function editFeature(id) {
  const f = findF(id, S.doc); if (!f) return;
  S.browser = W() > 600 ? S.browser : false;
  if (f.t === 'sketch') return enterSketch(f.plane, f.id);
  if (f.t === 'extrude') return startTool('extrude', { fid: f.id });
  if (f.t === 'fillet' || f.t === 'chamfer') return startTool('fillet', { fid: f.id });
  if (f.t === 'hole') return startTool('hole', { fid: f.id });
}
app.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  if (b._lp) { b._lp = false; return; }
  const a = b.dataset.act, id = b.dataset.id;
  switch (a) {
    case 'undo': return undo();
    case 'redo': return redo();
    case 'browser': S.browser = !S.browser; return renderUI();
    case 'fit': return animCam(fitView());
    case 'params': S.sheet = 'params'; return renderUI();
    case 'display': S.sheet = 'display'; return renderUI();
    case 'export': S.sheet = 'export'; return renderUI();
    case 'alltools': S.sheet = 'alltools'; return renderUI();
    case 'sheet-close': S.sheet = null; return renderUI();
    case 'cube': return cubeView(b.dataset.n.split(',').map(Number));
    case 'tool': return activateTool(id);
    case 'fab-sketch': return activateTool('sketch');
    case 'sk-finish': return exitSketch();
    case 'sk-cancel': return cancelSketch();
    case 'glyphs': S.glyphs = !S.glyphs; renderUI(); return kick();
    case 'grid': S.grid = !S.grid; rebuild(); return renderUI();
    case 'disp': S.display = id; rebuild(); return renderUI();
    case 'tool-apply': return applyTool();
    case 'tool-cancel': return cancelTool();
    case 'ex-op': { const f = S.tool.f; f.op = id; f.dir = id === 'cut' ? (['XY'].includes(findF(f.sk).plane) ? 1 : -1) : 1; if (id === 'new' && !f.body) f.body = 'Body' + (S.tool.draft.n.Body = (S.tool.draft.n.Body || 1) + 1); rebuild(); return renderUI(); }
    case 'ex-flip': { const f = S.tool.f; f.dir = -(f.dir || 1); rebuild(); return renderUI(); }
    case 'fl-type': { const f = S.tool.f; f.t = id; rebuild(); return renderUI(); }
    case 'fl-all': { S.tool.f.corners = [0, 1, 2, 3]; rebuild(); return renderUI(); }
    case 'plane-pick': return enterSketch(id);
    case 'hole-xy': { const f = findF(S.tool.fid), hl = S.E.holes.find(h => h.fid === S.tool.fid); return openKeypad({ id: 'hole-' + id, label: 'Posición ' + id.toUpperCase(), iconName: 'hole', val: hl[id], get: () => f[id], set: v => setField(findF(S.tool.fid), id, v), signed: true }); }
    case 'q-sketch': return enterSketch(S.sel.plane);
    case 'q-sketch-boss': return toast('Croquis sobre caras de salientes: no simulado');
    case 'q-pushpull': return startTool('extrude', { fid: 'Extrude1' });
    case 'q-hole': return startTool('hole', { x: Math.round(S.sel.point.x), y: Math.round(S.sel.point.y) });
    case 'q-measure': { const p = S.sel, pt = S.selPt; startTool('measure'); S.sel = p; showMeasure(p, pt[0], pt[1]); buildHighlight(); return renderUI(); }
    case 'q-fillet': return startTool('fillet', { k: S.sel.k, type: 'fillet' });
    case 'q-chamfer': return startTool('fillet', { k: S.sel.k, type: 'chamfer' });
    case 'q-fillet-h': return toast('Redondeo de aristas horizontales: no simulado en el prototipo');
    case 'q-edit-corner': return startTool('fillet', { fid: S.sel.fid });
    case 'q-edit-hole': return startTool('hole', { fid: S.sel.fid });
    case 'q-edit-boss': return startTool('extrude', { fid: S.sel.fid });
    case 'q-extrude-profile': return startTool('extrude', { sk: S.sel.sk, ent: S.sel.ent });
    case 'q-edit-sketch': { const f = findF(S.sel.sk, S.doc); return enterSketch(f.plane, f.id); }
    case 'q-delete': return deleteSelection();
    case 'na': return showTip(b.dataset.ic, true);
    case 'con': return applyConstraint(id);
    case 'kp': return kpInput(id);
    case 'kp-apply': return kpApply();
    case 'kp-cancel': return kpCancel();
    case 'kp-param': return kpMakeParam();
    case 'vis': { const cur = id.startsWith('Body') ? S.vis[id] !== false : skVisible(id); S.vis[id] = !cur; rebuild(); return renderUI(); }
    case 'edit-feat': return editFeature(id);
    case 'feat-more': S.open[id] = !S.open[id]; return renderBrowser();
    case 'feat-sup': return commit(findF(id, S.doc).sup ? 'Activar ' + id : 'Suprimir ' + id, d => { const f = d.feats.find(x => x.id === id); f.sup = !f.sup; });
    case 'feat-del': S.open[id] = false; S.sel = { fid: id }; return deleteSelection();
    case 'param-edit': { const p = S.doc.params.find(q => q.n === id); return openKeypad({ id: 'param:' + id, label: p.n + ' · ' + p.d, iconName: 'dimension', val: S.E.vals[id], get: () => p.n, set: v => { doc().params.find(q => q.n === id).e = v; }, min: 0 }); }
    case 'param-new': { const n = 'P' + (S.doc.params.length + 1); commit('Nuevo parámetro', d => d.params.push({ n, e: '10', d: 'Nuevo' })); return; }
    case 'exp': S.sheet = null; renderUI(); return toast(id === 'Imprimir' ? 'Enviado al laminador (simulado)' : `Soporte.${id.toLowerCase()} guardado (simulado)`);
  }
});
function kpMakeParam() {
  const kp = S.kp; const r = kpEval(kp.expr); if (!r.ok) return;
  if (kp.param) return toast('Ya es un parámetro');
  const n = 'P' + (doc().params.length + 1);
  restoreKpSnapshot();
  const target = S.tool ? S.tool.draft : S.doc;
  if (!S.tool) pushUndo('Nuevo parámetro ' + n);
  target.params.push({ n, e: kp.expr, d: kp.s.label });
  kp.s.set(n);
  S.kp = null; S.sheet = null; rebuild(); renderUI(); toast(`${n} = ${fmt(r.v)} mm, reutilizable en otras cotas`);
}
$('#scrim').addEventListener('click', () => { S.sheet = null; renderUI(); });
window.addEventListener('keydown', e => {
  if (S.kp) {
    if (/^[\d.+\-*/()]$/.test(e.key) || /^[A-Za-z]$/.test(e.key)) { kpInput(e.key); e.preventDefault(); }
    else if (e.key === 'Backspace') kpInput('back');
    else if (e.key === 'Enter') kpApply();
    else if (e.key === 'Escape') kpCancel();
    return;
  }
  if (e.key === 'Escape') { if (S.tool) cancelTool(); else if (S.mode === 'sketch' && S.sk.tool) setSkTool(null); else if (S.sel) { S.sel = null; buildHighlight(); renderUI(); } }
  if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.shiftKey ? redo() : undo(); e.preventDefault(); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.mode === 'sketch' && S.sk.sel.length) applyConstraint('del');
});

// long press = what does this do
let tipT = 0;
function showTip(id, na) {
  const [, name, desc, how, live] = toolInfo(id);
  const el = $('#tip'); el.hidden = false;
  el.innerHTML = `${icon(id)}<div><b>${name}</b><p>${desc}</p><em class="${live ? '' : 'na'}">${live ? how : 'Solo ilustrado en este prototipo · ' + how}</em></div>`;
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

// ================================================================ gestures on the canvas
const touch = $('#touch');
const ptrs = new Map();
let G = null;
function gizmoHit(x, y) {
  if (!gizmo) return false;
  const ax = gizmo.userData.ax, base = ax.o.clone().addScaledVector(ax.n, ax.dist), A = project(base);
  const tipW = base.clone().addScaledVector(ax.n.clone().normalize(), 56 / ppu()), B = project(tipW);
  const dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy; let t = L ? ((x - A[0]) * dx + (y - A[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - A[0] - t * dx, y - A[1] - t * dy) < 26;
}
touch.addEventListener('pointerdown', e => {
  touch.setPointerCapture(e.pointerId);
  const r = app.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  ptrs.set(e.pointerId, { x, y });
  hideTip();
  if (ptrs.size === 1) {
    G = { type: 'pending', x0: x, y0: y, x, y, t0: performance.now(), btn: e.button };
    if (S.mode === 'model' && gizmoHit(x, y)) {
      const ax = gizmo.userData.ax, A = project(ax.o.clone().addScaledVector(ax.n, ax.dist)), B = project(ax.o.clone().addScaledVector(ax.n, ax.dist + 1));
      G = { type: 'gizmo', x0: x, y0: y, d0: ax.dist, sv: [B[0] - A[0], B[1] - A[1]] };
    }
  } else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    if (G && G.type === 'draw') { S.sk.anchor = G.prevAnchor; S.sk.cur = null; }
    G = { type: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), m: [(a.x + b.x) / 2, (a.y + b.y) / 2] };
  }
});
touch.addEventListener('pointermove', e => {
  const r = app.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (!ptrs.has(e.pointerId)) {
    // mouse hover drives the sketch preview
    if (S.mode === 'sketch' && S.sk.anchor && e.pointerType === 'mouse') { S.sk.cur = snapSk(x, y); kick(); }
    return;
  }
  const p = ptrs.get(e.pointerId), dx = x - p.x, dy = y - p.y; p.x = x; p.y = y;
  if (!G) return;
  if (G.type === 'pending') {
    if (Math.hypot(x - G.x0, y - G.y0) < 7) return;
    if (S.mode === 'sketch') {
      const t = S.sk.tool;
      if (t && ['rect', 'circle', 'line'].includes(t)) {
        G.prevAnchor = S.sk.anchor;
        if (!S.sk.anchor) S.sk.anchor = snapSk(G.x0, G.y0);
        G.type = 'draw';
      } else G.type = 'pan';
    } else G.type = G.btn === 2 || G.btn === 1 || e.shiftKey ? 'pan' : 'orbit';
    S.mcard = null;
  }
  if (G.type === 'orbit') { orbit(dx, dy); kick(); if (S.sel) $('#ctx').hidden = true; }
  else if (G.type === 'pan') { pan(dx, dy); kick(); }
  else if (G.type === 'draw') { S.sk.cur = snapSk(x, y); kick(); }
  else if (G.type === 'gizmo') {
    const sv = G.sv, L2 = sv[0] * sv[0] + sv[1] * sv[1];
    let d = L2 > 4 ? G.d0 + ((x - G.x0) * sv[0] + (y - G.y0) * sv[1]) / L2 : G.d0 - (y - G.y0) / ppu();
    d = Math.max(0.5, Math.round(d * 2) / 2);
    const f = findF(S.tool.fid);
    setField(f, 'dist', fmt(d)); rebuild(); renderStatusOnly();
  } else if (G.type === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), m = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    zoomAt(d / G.d0, m[0], m[1]); pan(m[0] - G.m[0], m[1] - G.m[1]); G.d0 = d; G.m = m; kick();
  }
});
function endPtr(e) {
  const r = app.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  ptrs.delete(e.pointerId);
  if (!G) return;
  const g = G;
  if (ptrs.size === 0) G = null; else if (g.type === 'pinch') { G = { type: 'none' }; return; }
  if (g.type === 'pending' && e.type === 'pointerup') { if (S.mode === 'sketch') tapSketch(x, y); else tapModel(x, y); }
  else if (g.type === 'draw') { skPlace(snapSk(x, y)); }
  else if (g.type === 'orbit' && S.sel) { S.selPt = null; renderCtx(); }
  else if (g.type === 'gizmo') renderUI();
}
touch.addEventListener('pointerup', endPtr);
touch.addEventListener('pointercancel', endPtr);
touch.addEventListener('wheel', e => { e.preventDefault(); const r = app.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); kick(); }, { passive: false });

// ================================================================ boot
$('#aboutIcons').innerHTML = ['extrude', 'fillet', 'hole', 'shell', 'subtract', 'patternCircular', 'rect', 'circle', 'trim', 'cTangent', 'cPerpendicular', 'dDiameter'].map(n => icon(n)).join('');
resize();
rebuild();
{ const v = fitView(HOME_Q); camS.q.copy(v.q); camS.target.copy(v.t); camS.zoom = v.z; }
renderUI();
// state hooks for automated checks and screenshots
Object.assign(window.__glyph, { tapModel, tapSketch, activateTool, enterSketch, exitSketch, startTool, applyTool, applyConstraint, openKeypad, project, renderUI, rebuild, skPlace, snapSk, sp, setSkTool, editFeature, camS, kick, fitView });
