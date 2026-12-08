/* ===== harness, render loop, test flow ===== */
const DESIGNS = {};
const ORDER = ['dock', 'ring', 'sequence', 'bare', 'atlas'];
const keepScroll = {};
function render() {
  const root = $('#app'); if (!root || !S.D) return;
  root.querySelectorAll('[data-keep]').forEach(el => keepScroll[el.dataset.keep] = el.scrollLeft + ',' + el.scrollTop);
  root.className = 'app d-' + S.design + ' m-' + S.mode;
  root.innerHTML = S.D.html();
  root.querySelectorAll('[data-keep]').forEach(el => { const v = keepScroll[el.dataset.keep]; if (v) { const [l, t] = v.split(','); el.scrollLeft = +l; el.scrollTop = +t; } });
  mountVP($('#vp')); renderToast(); updateKeypad(); checkFlow(); renderHarness();
  if (S.D.after) S.D.after(root);
}
function switchDesign(id) {
  if (!DESIGNS[id]) id = 'dock';
  S.design = id; S.D = DESIGNS[id]; S.fitPending = false;
  try { localStorage.setItem('fc-cad-design', id); } catch (e) { }
  try { if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id); } catch (e) { }
  render(); requestAnimationFrame(sizeVP);
}
/* test flow: new sketch on XY → rect 60×40 → finish → extrude 10 → fillet r3 on 4 vertical edges → hole Ø5 top → W=80 → export STL */
const FLOW = ['New sketch on XY', 'Rectangle 60 × 40', 'Finish sketch', 'Extrude 10 mm', 'Fillet r 3 on 4 vertical edges', 'Hole Ø 5 on the top face', 'Change W to 80', 'Export STL'];
function flowProbe() {
  const d = S.doc, e = E(), pv = e.pv.val;
  const sk = d.features.find(f => f.type === 'sketch' && f.plane === 'XY');
  const sh = sk && (e.sketches[sk.id] || { shapes: [] }).shapes.find(s => s.k === 'rect');
  const ex = sk && d.features.find(f => f.type === 'extrude' && f.sketch === sk.id && e.active[f.id] && !e.errors[f.id]);
  const body = ex && e.bodies.find(b => b.feat === ex.id);
  const fi = ex && d.features.find(f => f.type === 'fillet' && f.body === ex.id && e.active[f.id] && !e.errors[f.id] && f.corners.length === 4);
  const ho = ex && d.features.find(f => f.type === 'hole' && f.body === ex.id && e.active[f.id] && !e.errors[f.id]);
  const rawW = sk && sk.shapes.find(s => s.k === 'rect');
  return [!!sk, !!(sh && ((Math.abs(sh.w - 60) < 1e-6 && Math.abs(sh.h - 40) < 1e-6) || (Math.abs(sh.w - 40) < 1e-6 && Math.abs(sh.h - 60) < 1e-6))), !!sk && S.mode !== 'sketch',
    !!(ex && Math.abs(pv[ex.dist] - 10) < 1e-6), !!(fi && Math.abs(pv[fi.r] - 3) < 1e-6), !!(ho && Math.abs(pv[ho.d] - 5) < 1e-6),
    !!(body && rawW && Math.abs(pv[rawW.w] - 80) < 1e-6 && (getParam(d, 'W') || {}).expr && Math.abs(pv.W - 80) < 1e-6), S.flow.exported === 'stl'];
}
function checkFlow() {
  const F = S.flow; if (!F.on) return; const p = flowProbe();
  for (let i = 0; i < FLOW.length; i++) { if (F.done[i]) continue; if (i > 0 && !F.done[i - 1]) break; if (p[i]) { F.done[i] = true; F.at[i] = F.taps; } else break; }
  if (F.done[FLOW.length - 1] && !F.end) { F.end = F.taps; F.result = F.result || {}; F.result[S.design] = F.taps; toast('Flow complete in ' + F.taps + ' taps'); }
}
function startFlow() {
  S.doc = emptyDoc(); S.undo = []; S.redo = []; S.sel = []; S.op = null; S.sk = null; S.edit = null; S.mode = 'idle'; S.chain = null; S.saved = null;
  S.view.yaw = -0.62; S.view.el = 0.6; S.flow = Object.assign(S.flow, { on: true, taps: 0, done: [], at: [], exported: '', end: 0 });
  S.ui = {}; S.ev = null; fitView(); S.ui.flowOpen = false; logCall('new_design()'); refresh();
}
function renderHarness() {
  const h = $('#harness'); if (!h) return; const F = S.flow;
  const n = F.done.filter(Boolean).length; h.classList.toggle('run', !!F.on);
  h.innerHTML = `<div class="hz-designs" role="tablist" aria-label="Design direction">${ORDER.map((id, i) => `<button role="tab" aria-selected="${S.design === id}" class="${S.design === id ? 'on' : ''}" data-act="design" data-arg="${id}" title="${DESIGNS[id].name}"><b>${i + 1}</b><span>${DESIGNS[id].name}</span></button>`).join('')}</div>
  <button class="hz-flow ${F.on ? 'run' : ''}" data-act="hzflow" aria-expanded="${!!S.ui.flowOpen}">${F.on ? `<b>${n}/8</b> · ${F.taps} taps` : 'Test flow'}</button>
  <button class="hz-log" data-act="hzlog" aria-label="Engine calls" aria-expanded="${!!S.ui.logOpen}">{ }</button>`;
  const fp = $('#flowPanel'); fp.hidden = !S.ui.flowOpen;
  if (S.ui.flowOpen) fp.innerHTML = `<div class="fp-head"><b>Test flow</b><span>${esc(DESIGNS[S.design].name)}</span><button class="ibtn" data-act="hzflow" aria-label="Close">${ICON.x}</button></div>
  <p class="fp-note">Start resets to an empty design and counts every touch inside the prototype. Steps tick themselves from the model state.</p>
  <ol class="fp-steps">${FLOW.map((s, i) => `<li class="${F.done[i] ? 'ok' : ''}"><span class="dot">${F.done[i] ? ICON.check : i + 1}</span><span>${s}</span><span class="tc">${F.done[i] ? F.at[i] + ' taps' : ''}</span></li>`).join('')}</ol>
  <div class="fp-row"><button class="pbtn" data-act="flowstart">${F.on ? 'Restart' : 'Start'} (empty design)</button>${F.on ? '<button class="sbtn" data-act="flowstop">Stop</button>' : ''}<button class="sbtn" data-act="sample">Load sample part</button></div>
  ${F.result ? `<p class="fp-note">Measured here: ${Object.entries(F.result).map(([k, v]) => esc(DESIGNS[k].name) + ' ' + v).join(' · ')}</p>` : ''}`;
  const lp = $('#logPanel'); lp.hidden = !S.ui.logOpen;
  if (S.ui.logOpen) lp.innerHTML = `<div class="fp-head"><b>Engine calls</b><span>CadEngine.execute(id, json)</span><button class="ibtn" data-act="hzlog" aria-label="Close">${ICON.x}</button></div>
  <ol class="log">${S.log.map(l => `<li><b>${esc(l.id)}</b> <code>${esc(l.p)}</code></li>`).join('') || '<li>No calls yet.</li>'}</ol>`;
}
Object.assign(ACT, {
  hzflow: () => { S.ui.flowOpen = !S.ui.flowOpen; S.ui.logOpen = false; renderHarness(); },
  hzlog: () => { S.ui.logOpen = !S.ui.logOpen; S.ui.flowOpen = false; renderHarness(); },
  flowstart: () => startFlow(), flowstop: () => { S.flow.on = false; renderHarness(); },
  sample: () => { S.doc = sampleDoc(); S.undo = []; S.redo = []; S.mode = 'idle'; S.op = null; S.sk = null; S.sel = []; S.edit = null; S.flow.on = false; S.ui.flowOpen = false; refresh(); fitView(); drawVP(); }
});
document.addEventListener('pointerdown', ev => { if (S.flow.on && ev.target.closest('#app')) { S.flow.taps++; const b = $('.hz-flow b'); if (b && b.parentElement) b.parentElement.innerHTML = `<b>${S.flow.done.filter(Boolean).length}/8</b> · ${S.flow.taps} taps`; } }, true);

/* small helpers for designs */
const selChip = (cls = 'selchip') => `<span class="${cls}" aria-live="polite">${esc(selLabel())}</span>`;
function opHeader() { const o = S.op; return `${ICON[o.type]}<b>${o.editId ? 'Edit ' + o.editId : OPS[o.type].label}</b>`; }
function applyBtns(cls = '') { const err = opError(); return `<button class="sbtn ${cls}" data-act="cancel">Cancel</button><button class="pbtn ${cls}" data-act="apply" ${err ? 'disabled' : ''}>${ICON.check}Apply</button>`; }
function sketchDimsHTML() {
  const f = curSketchFeat(); if (!f) return ''; const pv = E().pv.val;
  if (!f.shapes.length) return `<p class="hint">${S.sk.tool === 'circle' ? 'Drag from the centre outwards, or tap centre then edge.' : 'Drag corner to corner on the grid, or tap two corners. Snaps to 5 mm.'}</p>`;
  const names = []; f.shapes.forEach(s => s.k === 'rect' ? names.push(s.w, s.h) : names.push(s.d));
  return `<div class="dims">${names.map(n => `<button class="dimchip" data-act="pedit" data-arg="${esc(n)}"><span>${esc(n)}</span><b>${pv[n] != null ? fmt(pv[n]) : '?'}</b></button>`).join('')}</div>`;
}
