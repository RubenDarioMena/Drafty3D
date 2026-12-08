/* ===== 1 · Dock: bottom tab bar + draggable sheets ===== */
DESIGNS.dock = {
  name: 'Dock', vpBias: 0.4,
  html() {
    const u = S.ui.dock || (S.ui.dock = { tab: 'sketch', sheet: 'half' });
    let title = '', body = '', foot = '', size = u.sheet;
    if (S.edit) { title = '<b>Value</b><span class="sub">numbers or expressions with parameters</span>'; body = keypadHTML(); size = 'auto'; }
    else if (S.mode === 'op') { title = opHeader() + `<span class="sub">${S.op.type === 'hole' ? 'tap the top face to place it' : S.op.type === 'extrude' ? 'live preview' : 'tap edges to add or remove'}</span>`; body = opFieldsHTML(); foot = applyBtns(); size = 'auto'; }
    else if (S.mode === 'sketch') { title = ICON.sketch + `<b>${S.sk.fid}</b><span class="sub">tap a dimension to change it</span>`; body = sketchDimsHTML(); size = 'auto'; }
    else if (S.mode === 'plane') { title = '<b>Pick a face</b>'; body = '<p class="hint">Tap a flat top face on the model.</p><button class="sbtn" data-act="planeoff">Cancel</button>'; size = 'auto'; }
    else {
      const T = { sketch: ['New sketch', `<div class="grid4">${planesHTML()}</div><p class="hint">Pick a plane, then draw on the grid with your finger.</p>`], solid: ['Solid', `<div class="grid4">${opsHTML()}</div><p class="hint">Select faces or edges first, or pick them after choosing the tool.</p>`], params: ['Parameters', paramsHTML()], history: ['Timeline', timelineHTML()], export: ['Export', exportHTML()] }[u.tab];
      title = `<b>${T[0]}</b>`; body = T[1];
    }
    const tabs = [['sketch', 'Sketch', 'sketch'], ['solid', 'Solid', 'extrude'], ['params', 'Params', 'params'], ['history', 'History', 'history'], ['export', 'Export', 'exportI']];
    const nav = S.mode === 'sketch' && !S.edit ? `<nav class="dk-tools">${sketchToolsHTML('dk-tool')}</nav>`
      : S.mode === 'idle' && !S.edit ? `<nav class="dk-tabs" role="tablist">${tabs.map(([k, l, i]) => `<button role="tab" aria-selected="${u.tab === k && u.sheet !== 'closed'}" class="${u.tab === k && u.sheet !== 'closed' ? 'on' : ''}" data-act="dktab" data-arg="${k}">${ICON[i]}<span>${l}</span></button>`).join('')}</nav>` : '';
    return `<div class="dk"><div class="vp" id="vp"></div>
    <header class="dk-top"><div class="grp">${undoRedoHTML()}</div>${selChip()}<button class="ibtn" data-act="fit" aria-label="Fit view">${ICON.fit}</button></header>
    <section class="dk-sheet s-${size}" aria-label="Panel"><button class="dk-handle" data-act="dkhandle" aria-label="Resize panel"><i></i></button>
      <div class="dk-head">${title}</div><div class="dk-body" data-keep="dkbody">${body}</div>${foot ? `<div class="dk-foot">${foot}</div>` : ''}</section>
    ${nav}<div id="toast" class="toast" role="status"></div></div>`;
  },
  after(root) {
    const h = root.querySelector('.dk-handle'); if (!h) return; let y0 = null;
    h.onpointerdown = e => { y0 = e.clientY; h.setPointerCapture(e.pointerId); };
    h.onpointerup = e => { if (y0 == null) return; const dy = e.clientY - y0; y0 = null; const u = S.ui.dock, st = ['closed', 'half', 'full'], i = st.indexOf(u.sheet);
      if (Math.abs(dy) < 8) u.sheet = u.sheet === 'closed' ? 'half' : 'closed'; else u.sheet = st[Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1)))];
      if (S.mode === 'idle' && !S.edit) render(); };
  },
  act: {
    dktab: a => { const u = S.ui.dock; if (u.tab === a && u.sheet !== 'closed') u.sheet = 'closed'; else { u.tab = a; if (u.sheet === 'closed') u.sheet = 'half'; } render(); },
    dkhandle: () => { }, planeoff: () => { S.mode = 'idle'; render(); }
  }
};

/* ===== 2 · Ring: radial menus at the finger + dial ===== */
DESIGNS.ring = {
  name: 'Ring', vpBias: 0.46,
  html() {
    const u = S.ui.ring || (S.ui.ring = { ring: null, panel: null });
    const fs = S.doc.features, m = S.doc.marker == null ? fs.length : S.doc.marker;
    const rail = `<nav class="rg-rail" aria-label="Timeline" data-keep="rgrail">${fs.map((f, i) => `${i === m && m < fs.length ? '<i class="rg-mark" aria-label="Marker"></i>' : ''}<button class="bead ${featState(f, i)}" data-act="rgbead" data-arg="${f.id}" aria-label="${f.id}: ${esc(featSummary(f))}">${ICON[FEAT_ICON[f.type]]}</button>`).join('')}</nav>`;
    let ring = '';
    if (u.ring) {
      const R = u.ring, n = R.items.length, rad = 92;
      ring = `<button class="rg-scrim" data-act="rgclose" aria-label="Close menu"></button><div class="ring" style="left:${R.x}px;top:${R.y}px" role="menu" aria-label="${esc(R.title)}"><span class="ring-c">${esc(R.title)}</span>${R.items.map((it, i) => {
        const a = (R.a0 != null ? R.a0 : -90) + (R.span || 360) * (n === 1 ? 0 : i / ((R.span || 360) >= 360 ? n : n - 1)), x = Math.cos(a * Math.PI / 180) * rad, y = Math.sin(a * Math.PI / 180) * rad;
        return `<button role="menuitem" class="ring-i ${it.off ? 'off' : ''}" style="transform:translate(${x.toFixed(1)}px,${y.toFixed(1)}px)" data-act="rgdo" data-arg="${it.a}" ${it.off ? 'aria-disabled="true"' : ''}>${ICON[it.i]}<span>${it.l}</span></button>`;
      }).join('')}</div>`;
    }
    let bottom = '';
    if (S.edit) bottom = `<div class="rg-card kp">${keypadHTML(true)}</div>`;
    else if (S.mode === 'op') bottom = this.dial();
    else if (S.mode === 'sketch') bottom = `<div class="rg-skring" role="toolbar" aria-label="Sketch tools">${sketchToolsHTML('rg-sk')}</div><div class="rg-skinfo"><b>${S.sk.fid}</b>${sketchDimsHTML()}</div>`;
    else if (S.mode === 'plane') bottom = `<div class="rg-tip">Tap a flat top face <button class="sbtn" data-act="rgplaneoff">Cancel</button></div>`;
    else if (!u.panel) bottom = `<div class="rg-tip">${S.sel.length ? 'Tap the selection again to open its ring' : 'Tap the model or empty space for a ring of actions'}</div>`;
    const panel = u.panel && !S.edit && S.mode === 'idle' ? `<section class="rg-card panel"><div class="rg-ph"><b>${{ params: 'Parameters', history: 'Timeline', export: 'Export' }[u.panel]}</b><button class="ibtn" data-act="rgpanel" aria-label="Close">${ICON.x}</button></div><div class="rg-pb" data-keep="rgpb">${u.panel === 'params' ? paramsHTML() : u.panel === 'history' ? timelineHTML() : exportHTML()}</div></section>` : '';
    return `<div class="rg"><div class="vp" id="vp"></div>
    <div class="rg-tl">${undoRedoHTML('round')}</div><div class="rg-tr">${selChip()}<button class="ibtn round" data-act="rgmenu" aria-label="All actions">${ICON.more}</button></div>
    ${rail}${bottom}${panel}${ring}<div id="toast" class="toast" role="status"></div></div>`;
  },
  dial() {
    const o = S.op, f = OPS[o.type].fields.find(x => !x.seg), segs = OPS[o.type].fields.filter(x => x.seg);
    const pv = paramValues(S.doc.params, { [o.pmap[f.key]]: o.vals[f.key] }), v = pv.val[o.pmap[f.key]];
    const t = Math.max(0, Math.min(1, ((v || f.min) - f.min) / (f.max - f.min))), a = Math.PI * (1 - t), kx = 130 + 104 * Math.cos(a), ky = 124 - 104 * Math.sin(a);
    return `<div class="rg-dial"><div class="rg-dh">${opHeader()}<span class="sub">${o.type === 'hole' ? 'tap top face to place' : o.type === 'extrude' ? 'turn the dial or drag the arrow' : o.sel.length + ' edges · tap more'}</span></div>
    ${segs.map(sf => `<div class="seg mini" role="group" aria-label="${sf.label}">${sf.seg.map(([k, l]) => `<button class="${o.vals[sf.key] === k ? 'on' : ''}" data-act="opseg" data-arg="${sf.key}:${k}">${l}</button>`).join('')}</div>`).join('')}
    ${o.type === 'fillet' || o.type === 'chamfer' ? `<button class="chipbtn" data-act="allv">All vertical edges</button>` : o.type === 'hole' ? `<button class="chipbtn" data-act="holectr">Center on face</button>` : ''}
    <div class="rg-dialrow"><button class="rbtn no" data-act="cancel" aria-label="Cancel">${ICON.x}</button>
    <div class="dialbox"><svg class="dialsvg" viewBox="0 0 260 136" role="slider" aria-label="${f.label}" aria-valuemin="${f.min}" aria-valuemax="${f.max}" aria-valuenow="${v}"><path d="M26 124 A104 104 0 0 1 234 124" class="track"/><path d="M26 124 A104 104 0 0 1 ${kx.toFixed(1)} ${ky.toFixed(1)}" class="fill" id="dialFill"/><circle id="dialKnob" cx="${kx.toFixed(1)}" cy="${ky.toFixed(1)}" r="15" class="knob"/></svg>
    <button class="dialval" data-act="opedit" data-arg="${f.key}"><small>${f.label} · ${o.pmap[f.key]}</small><b data-val="${f.key}">${esc(/^[0-9.]+$/.test(o.vals[f.key]) ? fmt(v || 0) : o.vals[f.key])}</b><small>mm</small></button></div>
    <button class="rbtn yes" data-act="apply" ${opError() ? 'disabled' : ''} aria-label="Apply">${ICON.check}</button></div><div class="operr" id="opErr">${esc(opError() || '')}</div></div>`;
  },
  after(root) {
    const svg = root.querySelector('.dialsvg'); if (!svg) return;
    const o = S.op, f = OPS[o.type].fields.find(x => !x.seg);
    const set = e => { const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 260 - 130, y = 124 - (e.clientY - r.top) / r.height * 136; let a = Math.atan2(Math.max(0, y), x); const t = 1 - a / Math.PI; let v = f.min + t * (f.max - f.min); const st = f.step || 1; v = Math.round(v / st) * st; setOpVal(f.key, fmt(Math.max(f.min, Math.min(f.max, v)))); };
    svg.onpointerdown = e => { svg.setPointerCapture(e.pointerId); set(e); svg.onpointermove = set; };
    svg.onpointerup = () => { svg.onpointermove = null; render(); };
  },
  live() {
    const o = S.op; if (!o) return; const f = OPS[o.type].fields.find(x => !x.seg); const v = paramValues(S.doc.params, { [o.pmap[f.key]]: o.vals[f.key] }).val[o.pmap[f.key]];
    const t = Math.max(0, Math.min(1, ((v || f.min) - f.min) / (f.max - f.min))), a = Math.PI * (1 - t), kx = 130 + 104 * Math.cos(a), ky = 124 - 104 * Math.sin(a);
    const k = $('#dialKnob'), fl = $('#dialFill'); if (k) { k.setAttribute('cx', kx); k.setAttribute('cy', ky); fl.setAttribute('d', `M26 124 A104 104 0 0 1 ${kx.toFixed(1)} ${ky.toFixed(1)}`); }
  },
  onTap(hit, X, Y) {
    if (S.mode !== 'idle') return false;
    const u = S.ui.ring; u.panel = null;
    if (hit && (hit.t === 'face' || hit.t === 'edge')) {
      const already = S.sel.some(s => sameSel(s, hit));
      if (!already) { if (hit.t === 'edge' && S.sel.length && S.sel.every(s => s.t === 'edge')) S.sel.push(hit); else S.sel = [hit]; }
      this.openRing(hit, X, Y); return true;
    }
    if (hit && hit.t === 'dim') return false;
    S.sel = []; this.openRing(null, X, Y); return true;
  },
  openRing(hit, X, Y) {
    const open = !!lastOpenSketch(), body = !!firstBody(); let items, title;
    if (!hit) { title = 'Design'; items = [{ i: 'sketch', l: 'Sketch XY', a: 'sk:XY' }, { i: 'extrude', l: 'Extrude', a: 'op:extrude', off: !open }, { i: 'params', l: 'Params', a: 'panel:params' }, { i: 'history', l: 'History', a: 'panel:history' }, { i: 'exportI', l: 'Export', a: 'panel:export', off: !body }, { i: 'fit', l: 'Fit', a: 'fit' }]; }
    else if (hit.t === 'edge') { title = S.sel.length + ' edge' + (S.sel.length > 1 ? 's' : ''); items = [{ i: 'fillet', l: 'Fillet', a: 'op:fillet' }, { i: 'chamfer', l: 'Chamfer', a: 'op:chamfer' }, { i: 'plus', l: 'All 4', a: 'selv' }, { i: 'x', l: 'Clear', a: 'clear' }]; }
    else if (hit.fid === 'top') { title = 'Top face'; items = [{ i: 'sketch', l: 'Sketch', a: 'sk:face' }, { i: 'hole', l: 'Hole', a: 'op:hole' }, { i: 'extrude', l: 'Extrude', a: 'op:extrude', off: !open }, { i: 'x', l: 'Clear', a: 'clear' }]; }
    else { title = FACE_LABEL(hit.fid); items = [{ i: 'ruler', l: 'Measure', a: 'measure' }, { i: 'hole', l: 'Hole', a: 'op:hole' }, { i: 'x', l: 'Clear', a: 'clear' }]; }
    const pad = 112, x = Math.max(pad, Math.min(VW - pad, X)), y = Math.max(pad, Math.min(VH - pad - 20, Y));
    S.ui.ring.ring = { x, y, items, title }; render();
  },
  act: {
    rgclose: () => { S.ui.ring.ring = null; render(); },
    rgmenu: () => DESIGNS.ring.openRing(null, VW / 2, VH / 2),
    rgpanel: () => { S.ui.ring.panel = null; render(); }, rgplaneoff: () => { S.mode = 'idle'; render(); },
    rgdo: a => {
      const u = S.ui.ring, it = u.ring && u.ring.items.find(i => i.a === a); if (it && it.off) { toast(a === 'op:extrude' ? 'Draw a sketch first' : 'Nothing to export yet'); return; }
      u.ring = null; const [k, v] = a.split(':');
      if (k === 'sk') return newSketch(v); if (k === 'op') return startOp(v); if (k === 'panel') { u.panel = v; return render(); }
      if (k === 'fit') { fitView(); return render(); } if (k === 'clear') { S.sel = []; return render(); } if (k === 'measure') { toast('Measure: illustrative in this prototype'); return render(); }
      if (k === 'selv') { const b = S.sel[0] && E().bodies.find(x => x.id === S.sel[0].body); if (b && b.prof.k === 'rect') S.sel = [0, 1, 2, 3].filter(c => b.prof.corners[c].t === 'sharp').map(c => ({ t: 'edge', body: b.id, eid: 'v' + c, kind: 'v', corner: c, pt: [0, 0, 0], label: 'Vertical edge' })); render(); const s = S.sel[0]; if (s) DESIGNS.ring.openRing({ t: 'edge' }, u.lx || VW / 2, u.ly || VH / 2); }
    },
    rgbead: a => {
      const i = S.doc.features.findIndex(f => f.id === a), f = S.doc.features[i], el = document.querySelector(`.bead[data-arg="${a}"]`), r = el.getBoundingClientRect(), base = $('#vp').getBoundingClientRect();
      S.ui.ring.ring = { x: Math.max(112, r.left - base.left + 22), y: Math.max(150, Math.min(VH - 150, r.top - base.top + 22)), title: a, a0: -80, span: 160,
        items: [{ i: 'edit', l: 'Edit', a: 'tl:edit:' + a }, { i: f.suppressed ? 'eye' : 'eyeOff', l: f.suppressed ? 'Show' : 'Suppress', a: 'tl:sup:' + a }, { i: 'rollback', l: 'Roll here', a: 'tl:roll:' + (i + 1) }, { i: 'trash', l: 'Delete', a: 'tl:del:' + a }] };
      render();
    }
  }
};
/* ring actions with timeline targets */
const _rgdo = DESIGNS.ring.act.rgdo;
DESIGNS.ring.act.rgdo = a => { if (a.startsWith('tl:')) { S.ui.ring.ring = null; const [, k, v] = a.split(':'); return k === 'edit' ? editFeature(v) : k === 'sup' ? suppress(v) : k === 'roll' ? rollTo(+v) : delFeature(v); } _rgdo(a); };

/* ===== 3 · Sequence: timeline-first with a step guide ===== */
DESIGNS.sequence = {
  name: 'Sequence', vpBias: 0.5,
  html() {
    const u = S.ui.seq || (S.ui.seq = { pick: null, next: false, exp: false });
    const fs = S.doc.features, m = S.doc.marker == null ? fs.length : S.doc.marker, pv = E().pv;
    const inputs = `<div class="sq-inputs" data-keep="sqin"><span class="sq-lab">Inputs</span>${S.doc.params.map(p => `<button class="pchip ${S.edit && S.edit.target.name === p.name ? 'on' : ''}" data-act="pedit" data-arg="${esc(p.name)}"><span>${esc(p.name)}</span><b>${pv.err[p.name] ? '!' : fmt(pv.val[p.name])}</b></button>`).join('') || '<span class="sq-none">none yet</span>'}<button class="pchip add" data-act="padd" aria-label="Add parameter">${ICON.plus}</button></div>`;
    const cards = fs.map((f, i) => `${i === m && m < fs.length ? '<div class="sq-mark" aria-label="Timeline marker"><span>marker</span></div>' : ''}<button class="sq-card ${featState(f, i)} ${u.pick === f.id ? 'on' : ''} ${S.op && S.op.editId === f.id ? 'on' : ''}" data-act="sqpick" data-arg="${f.id}"><span class="ci">${ICON[FEAT_ICON[f.type]]}</span><span class="cn">${i + 1} · ${f.id}</span><b class="cv">${esc(featSummary(f).split(' · ').pop())}</b></button>`).join('');
    const live = S.mode === 'op' && !S.op.editId ? `<div class="sq-card draft on"><span class="ci">${ICON[S.op.type]}</span><span class="cn">new</span><b class="cv">${OPS[S.op.type].label}</b></div>` : S.mode === 'sketch' ? '' : '';
    const strip = `<div class="sq-strip" data-keep="sqstrip">${cards}${live}<button class="sq-card next ${u.next ? 'on' : ''}" data-act="sqnext">${ICON.plus}<span class="cn">Next step</span></button></div>`;
    let det = '';
    if (S.edit) det = keypadHTML(true);
    else if (S.mode === 'sketch') {
      const f = curSketchFeat(), has = f && f.shapes.length;
      det = this.steps(['Plane', 'Draw', 'Size', 'Finish'], has ? 2 : 1) + `<div class="sq-row">${sketchToolsHTML('sq-tool')}</div>${sketchDimsHTML()}`;
    } else if (S.mode === 'op') {
      const o = S.op, pickDone = o.type === 'extrude' || (o.type === 'hole') || o.sel.length > 0;
      det = this.steps(o.type === 'extrude' ? ['Profile', 'Distance', 'Apply'] : ['Pick', 'Values', 'Apply'], pickDone ? 1 : 0) + `<div class="sq-ophead">${opHeader()}</div>${opFieldsHTML()}<div class="sq-foot">${applyBtns()}</div>`;
    } else if (S.mode === 'plane') det = `<p class="hint">Tap a flat top face on the model.</p><button class="sbtn" data-act="sqplaneoff">Cancel</button>`;
    else if (u.exp) det = `<div class="sq-ophead">${ICON.exportI}<b>Export</b><button class="ibtn" data-act="sqexp" aria-label="Close">${ICON.x}</button></div>${exportHTML()}`;
    else if (u.next) det = this.chooser();
    else if (u.pick && fs.find(f => f.id === u.pick)) {
      const i = fs.findIndex(f => f.id === u.pick), f = fs[i], st = featState(f, i);
      det = `<div class="sq-ophead">${ICON[FEAT_ICON[f.type]]}<b>${f.id}</b><span class="sub">${esc(featSummary(f))}</span></div>${st === 'error' ? `<p class="ferr">${esc(E().errors[f.id])}</p>` : ''}
      <div class="sq-acts"><button class="pbtn" data-act="tledit" data-arg="${f.id}">${ICON.edit}Edit</button><button class="sbtn" data-act="tlsup" data-arg="${f.id}">${f.suppressed ? 'Unsuppress' : 'Suppress'}</button><button class="sbtn" data-act="tlroll" data-arg="${i + 1}">Roll back here</button><button class="sbtn" data-act="tldel" data-arg="${f.id}">Delete</button></div>${m < fs.length ? '<button class="chipbtn" data-act="rollend">Roll marker to end</button>' : ''}`;
    } else det = `<p class="hint">${fs.length ? 'Tap a step to edit, suppress or roll back to it. Tap <b>Next step</b> to keep building.' : 'Every part starts as a sequence of steps. Tap <b>Next step</b>.'}</p>`;
    return `<div class="sq"><div class="sq-view"><div class="vp" id="vp"></div><header class="sq-top"><div class="grp">${undoRedoHTML()}</div>${selChip()}<button class="ibtn" data-act="sqexp" aria-label="Export">${ICON.exportI}</button></header></div>
    <section class="sq-band">${inputs}${strip}<div class="sq-detail" data-keep="sqdet">${det}</div></section><div id="toast" class="toast" role="status"></div></div>`;
  },
  steps(names, cur) { return `<ol class="sq-steps">${names.map((n, i) => `<li class="${i < cur ? 'done' : i === cur ? 'cur' : ''}"><i>${i < cur ? ICON.check : i + 1}</i>${n}</li>`).join('')}</ol>`; },
  chooser() {
    const open = lastOpenSketch(), body = firstBody(); const s = [];
    if (open) s.push(['op:extrude', 'extrude', 'Extrude ' + open.id, 'Turn the profile into a solid']);
    if (!body && !open) s.push(['sk:XY', 'sketch', 'Sketch on XY', 'Draw a profile on the ground plane']);
    if (body) { s.push(['round', 'fillet', 'Round vertical edges', 'Fillet all four vertical edges']); s.push(['op:hole', 'hole', 'Hole in top face', 'Drill a hole, centred by default']); s.push(['sk:face', 'face', 'Sketch on top face', 'Add a boss or a cut']); }
    const more = [['sk:XY', 'plane', 'Sketch on XY'], ['op:extrude', 'extrude', 'Extrude'], ['op:fillet', 'fillet', 'Fillet'], ['op:chamfer', 'chamfer', 'Chamfer'], ['op:hole', 'hole', 'Hole']].filter(x => !s.some(y => y[0] === x[0]));
    return `<div class="sq-ophead"><b>Next step</b><span class="sub">suggested for this part</span></div><div class="sq-sugg">${s.map(([a, i, l, d], k) => `<button class="sugg ${k === 0 ? 'first' : ''}" data-act="sqdo" data-arg="${a}">${ICON[i]}<span><b>${l}</b><small>${d}</small></span></button>`).join('')}</div><div class="sq-more">${more.map(([a, i, l]) => `<button class="chipbtn" data-act="sqdo" data-arg="${a}">${ICON[i]}${l}</button>`).join('')}</div>`;
  },
  act: {
    sqpick: a => { const u = S.ui.seq; u.next = false; u.exp = false; u.pick = u.pick === a ? null : a; render(); },
    sqnext: () => { const u = S.ui.seq; u.next = !u.next; u.pick = null; u.exp = false; if (S.mode === 'op') cancelOp(); else render(); },
    sqexp: () => { const u = S.ui.seq; u.exp = !u.exp; u.next = false; u.pick = null; render(); },
    sqplaneoff: () => { S.mode = 'idle'; render(); },
    sqdo: a => { const u = S.ui.seq; u.next = false; const [k, v] = a.split(':'); if (k === 'sk') return newSketch(v); if (k === 'op') return startOp(v); if (a === 'round') { if (startOp('fillet')) selectAllVertical(); } }
  },
  after(root) { const st = root.querySelector('.sq-strip'); if (st && S.ui.seq._scroll) { st.scrollLeft = st.scrollWidth; S.ui.seq._scroll = false; } }
};

/* ===== 4 · Bare: gesture-first, command search, context lens, scrub ===== */
DESIGNS.bare = {
  name: 'Bare', vpBias: 0.5, noGizmo: true,
  cmds() {
    const open = lastOpenSketch(), body = firstBody();
    return [['sk:XY', 'sketch', 'Sketch on XY plane', 'new sketch draw'], ['sk:face', 'face', 'Sketch on a face', 'new sketch face'], ['op:extrude', 'extrude', 'Extrude' + (open ? ' ' + open.id : ''), 'pull pad boss', !open],
      ['op:fillet', 'fillet', 'Fillet edges', 'round radius', !body], ['op:chamfer', 'chamfer', 'Chamfer edges', 'bevel', !body], ['op:hole', 'hole', 'Hole', 'drill bore', !body],
      ['panel:params', 'params', 'Parameters', 'variables table W'], ['panel:history', 'history', 'Timeline', 'history features suppress rollback'], ['ex:stl', 'exportI', 'Export STL', 'save mesh print', !body], ['ex:step', 'exportI', 'Export STEP', 'save cad', !body], ['fit', 'fit', 'Fit view', 'zoom all']];
  },
  html() {
    const u = S.ui.bare || (S.ui.bare = { pal: false, q: '', drawer: false, panel: null, lens: null });
    let lens = '';
    if (u.lens && S.mode === 'idle' && !S.edit && !u.pal) {
      const L = u.lens; lens = `<div class="br-lens" style="left:${Math.max(16, Math.min(VW - 236, L.x - 110))}px;top:${Math.max(64, Math.min(VH - 150, L.y + 24))}px" role="toolbar" aria-label="Suggested actions">${L.items.map(([a, i, l]) => `<button data-act="brdo" data-arg="${a}">${ICON[i]}<span>${l}</span></button>`).join('')}</div>`;
    }
    let hud = '', bottom = '';
    if (S.edit) bottom = `<div class="br-sheet kp">${keypadHTML(true)}</div>`;
    else if (S.mode === 'op') {
      const o = S.op, f = OPS[o.type].fields.find(x => !x.seg), segs = OPS[o.type].fields.filter(x => x.seg);
      const v = paramValues(S.doc.params, { [o.pmap[f.key]]: o.vals[f.key] }).val[o.pmap[f.key]];
      hud = `<div class="br-hud"><span class="lbl">${OPS[o.type].label} · ${f.label} <i>${o.pmap[f.key]}</i></span><button class="br-big" id="scrub" data-act="opedit" data-arg="${f.key}" aria-label="${f.label}: drag sideways to scrub, tap to type"><span data-val="${f.key}">${esc(/^[0-9.]+$/.test(o.vals[f.key]) ? fmt(v || 0) : o.vals[f.key])}</span><small>mm</small></button><span class="lbl dim">drag the number sideways · tap to type</span>
      ${segs.map(sf => `<div class="seg mini" role="group" aria-label="${sf.label}">${sf.seg.map(([k, l]) => `<button class="${o.vals[sf.key] === k ? 'on' : ''}" data-act="opseg" data-arg="${sf.key}:${k}">${l}</button>`).join('')}</div>`).join('')}
      ${o.type === 'fillet' || o.type === 'chamfer' ? `<span class="lbl">${o.sel.length} edges · tap more <button class="chipbtn" data-act="allv">All 4</button></span>` : o.type === 'hole' ? `<span class="lbl">${o.u === 0 && o.v === 0 ? 'centred' : 'offset ' + fmt(o.u) + ', ' + fmt(o.v)} · tap the face to move</span>` : ''}
      <span class="operr" id="opErr">${esc(opError() || '')}</span></div>`;
      bottom = `<button class="br-corner no" data-act="cancel" aria-label="Cancel">${ICON.x}</button><button class="br-corner yes" data-act="apply" ${opError() ? 'disabled' : ''} aria-label="Apply">${ICON.check}</button>`;
    } else if (S.mode === 'sketch') {
      bottom = `<div class="br-pill sk" role="toolbar" aria-label="Sketch tools">${sketchToolsHTML('br-t')}</div>`;
      hud = `<div class="br-hud low"><span class="lbl">${S.sk.fid} · draw with one finger, pinch to zoom</span>${sketchDimsHTML()}</div>`;
    } else if (S.mode === 'plane') bottom = `<div class="br-pill"><span class="lbl">Tap a flat top face</span><button class="sbtn" data-act="brplaneoff">Cancel</button></div>`;
    else bottom = `<button class="br-pill cmd" data-act="brpal">${ICON.search}<span>Search commands</span></button>`;
    let pal = '';
    if (u.pal) {
      const q = u.q.toLowerCase(), list = this.cmds().filter(c => !q || (c[2] + ' ' + c[3]).toLowerCase().includes(q));
      pal = `<div class="br-scrim" data-act="brpal"></div><section class="br-sheet pal" aria-label="Commands"><label class="br-search">${ICON.search}<input id="brq" type="search" placeholder="Extrude, fillet, W…" value="${esc(u.q)}" autocomplete="off" aria-label="Search commands"></label><ul class="br-list" id="brlist">${this.listHTML(list)}</ul></section>`;
    }
    const drawer = u.drawer ? `<div class="br-scrim" data-act="brdrawer"></div><aside class="br-drawer"><div class="br-dh"><b>Timeline</b><button class="ibtn" data-act="brdrawer" aria-label="Close">${ICON.x}</button></div><div data-keep="brdr">${timelineHTML()}</div></aside>` : '';
    const panel = u.panel && !S.edit ? `<div class="br-scrim" data-act="brpanel"></div><section class="br-sheet"><div class="br-dh"><b>${u.panel === 'params' ? 'Parameters' : 'Export'}</b><button class="ibtn" data-act="brpanel" aria-label="Close">${ICON.x}</button></div>${u.panel === 'params' ? paramsHTML() : exportHTML()}</section>` : '';
    return `<div class="br"><div class="vp" id="vp"></div><header class="br-top">${selChip()}<div class="grp">${undoRedoHTML('ghost')}</div></header>
    ${S.mode === 'idle' && !u.drawer ? `<button class="br-edge" data-act="brdrawer" aria-label="Open timeline">${ICON.history}</button>` : ''}
    ${S.mode === 'idle' && !S.sel.length && !u.lens && !u.pal && !u.panel ? '<p class="br-help">Tap to select · drag to orbit · pinch to zoom<br>two-finger tap undo · three-finger tap redo</p>' : ''}
    ${hud}${lens}${bottom}${pal}${drawer}${panel}<div id="toast" class="toast" role="status"></div></div>`;
  },
  listHTML(list) { return list.map(c => `<li><button data-act="brdo" data-arg="${c[0]}" ${c[4] ? 'aria-disabled="true" class="off"' : ''}>${ICON[c[1]]}<span>${esc(c[2])}</span></button></li>`).join('') || '<li class="empty">No command matches</li>'; },
  after(root) {
    const q = root.querySelector('#brq'); if (q) { q.oninput = () => { S.ui.bare.q = q.value; const l = $('#brlist'); const s = q.value.toLowerCase(); l.innerHTML = this.listHTML(this.cmds().filter(c => !s || (c[2] + ' ' + c[3]).toLowerCase().includes(s))); }; }
    const sc = root.querySelector('#scrub'); if (sc) {
      let x0 = null, v0 = 0, moved = 0; const o = S.op, f = OPS[o.type].fields.find(x => !x.seg);
      sc.onpointerdown = e => { x0 = e.clientX; moved = 0; v0 = paramValues(S.doc.params, { [o.pmap[f.key]]: o.vals[f.key] }).val[o.pmap[f.key]] || f.min; sc.setPointerCapture(e.pointerId); };
      sc.onpointermove = e => { if (x0 == null) return; const dx = e.clientX - x0; moved = Math.max(moved, Math.abs(dx)); if (moved < 6) return; const st = f.step || 1; let v = Math.round((v0 + dx / 8 * st) / st) * st; v = Math.max(f.min, Math.min(f.max, v)); setOpVal(f.key, fmt(v)); };
      sc.onpointerup = e => { const was = moved; x0 = null; if (was >= 6) { e.preventDefault(); sc.dataset.skip = '1'; setTimeout(() => { delete sc.dataset.skip; render(); }, 0); } };
      sc.addEventListener('click', e => { if (sc.dataset.skip) { e.stopPropagation(); e.preventDefault(); } }, true);
    }
  },
  onTap(hit, X, Y) {
    if (S.mode !== 'idle') return false; const u = S.ui.bare;
    defaultTap(hit, X, Y);
    const s = S.sel[S.sel.length - 1]; u.lens = null;
    if (s) { const items = s.t === 'edge' ? [['op:fillet', 'fillet', 'Fillet'], ['op:chamfer', 'chamfer', 'Chamfer']] : s.fid === 'top' ? [['op:hole', 'hole', 'Hole'], ['sk:face', 'sketch', 'Sketch']] : [['measure', 'ruler', 'Measure']]; u.lens = { x: X, y: Y, items }; }
    render(); return true;
  },
  onMultiTap(n) { if (n === 2) undo(); else if (n >= 3) redo(); },
  act: {
    brpal: () => { const u = S.ui.bare; u.pal = !u.pal; u.q = ''; u.lens = null; render(); if (u.pal) setTimeout(() => { const q = $('#brq'); if (q && matchMedia('(pointer:fine)').matches) q.focus(); }, 30); },
    brdrawer: () => { S.ui.bare.drawer = !S.ui.bare.drawer; render(); },
    brpanel: () => { S.ui.bare.panel = null; render(); }, brplaneoff: () => { S.mode = 'idle'; render(); },
    brdo: (a, el) => {
      if (el && el.getAttribute('aria-disabled')) { toast(a === 'op:extrude' ? 'Draw a sketch first' : 'Make a solid first'); return; }
      const u = S.ui.bare; u.pal = false; u.lens = null; const [k, v] = a.split(':');
      if (k === 'sk') return newSketch(v); if (k === 'op') return startOp(v); if (k === 'panel') { if (v === 'history') u.drawer = true; else u.panel = v; return render(); }
      if (k === 'ex') return doExport(v); if (k === 'fit') { fitView(); return render(); } if (k === 'measure') { toast('Measure: illustrative in this prototype'); render(); }
    }
  }
};
/* after finishing a sketch, Bare suggests Extrude right on the model */
const _finish = finishSketch;
finishSketch = function () {
  const was = S.mode === 'sketch' && S.design === 'bare'; const fid = S.sk && S.sk.fid; _finish();
  if (was && lastOpenSketch() && lastOpenSketch().id === fid) { const sk = E().sketches[fid]; setTimeout(() => { const s0 = sk.shapes[0]; const p = proj([s0.cx, s0.cy, sk.z]); S.ui.bare.lens = { x: p[0], y: p[1], items: [['op:extrude', 'extrude', 'Extrude'], ['sk:XY', 'sketch', 'New sketch']] }; render(); }, 340); }
  if (S.design === 'atlas' && S.ui.atlas) { S.ui.atlas.tab = 'solid'; render(); }
};
ACT.skfinish = () => finishSketch();

/* ===== 5 · Atlas Pocket: discipline tabs + labelled ribbon, Document over Operation ===== */
DESIGNS.atlas = {
  name: 'Atlas Pocket', vpBias: 0.5,
  html() {
    const u = S.ui.atlas || (S.ui.atlas = { tab: 'sketch', drawer: false, panel: null });
    if (S.mode === 'sketch') u.tab = 'sketch';
    const sk = S.mode === 'sketch', t = S.sk ? S.sk.tool : '';
    const btn = (act, arg, i, l, on, off) => `<button class="rb ${on ? 'on' : ''}" data-act="${act}" data-arg="${arg}" ${off ? 'disabled' : ''} aria-pressed="${!!on}">${ICON[i]}<span>${l}</span></button>`;
    const groups = {
      sketch: [['Start', [['sketch', 'XY', 'plane', 'XY plane', 0, sk], ['sketch', 'XZ', 'plane', 'XZ', 0, sk], ['sketch', 'YZ', 'plane', 'YZ', 0, sk], ['sketch', 'face', 'face', 'On face', 0, sk]]],
        ['Draw', [['sktool', 'rect', 'rect', 'Rectangle', t === 'rect', !sk], ['sktool', 'circle', 'circle', 'Circle', t === 'circle', !sk], ['sktool', 'select', 'select', 'Select', t === 'select', !sk]]],
        ['Finish', [['skfinish', '', 'check', 'Finish sketch', 0, !sk]]]].sort((a, b) => sk ? (a[0] === 'Start') - (b[0] === 'Start') : 0),
      solid: [['Create', [['op', 'extrude', 'extrude', 'Extrude'], ['op', 'hole', 'hole', 'Hole']]], ['Modify', [['op', 'fillet', 'fillet', 'Fillet'], ['op', 'chamfer', 'chamfer', 'Chamfer']]]],
      inspect: [['Document', [['atdoc', '', 'params', 'Parameters'], ['atdoc', 'tl', 'history', 'Timeline']]], ['Output', [['atexport', '', 'exportI', 'Export'], ['fit', '', 'fit', 'Fit view'], ['atmeasure', '', 'ruler', 'Measure']]]]
    }[u.tab];
    const ribbon = `<div class="at-ribbon" data-keep="atrib">${groups.map(([g, bs]) => `<div class="rg-g"><div class="rg-bs">${bs.map(b => btn(...b)).join('')}</div><span class="rg-gl">${g}</span></div>`).join('')}</div>`;
    let insp = ''; const kpInDrawer = S.edit && u.drawer && !matchMedia('(min-width:900px) and (orientation:landscape)').matches;
    if (S.edit && !kpInDrawer) insp = keypadHTML(true);
    else if (S.edit) insp = '<p class="hint">Editing in Document…</p>';
    else if (S.mode === 'op') insp = `<div class="at-ih">${opHeader()}<span class="tag">Preview</span></div>${opFieldsHTML()}<div class="at-if">${applyBtns()}</div>`;
    else if (sk) insp = `<div class="at-ih">${ICON.sketch}<b>${S.sk.fid}</b><span class="tag">Sketch</span></div>${sketchDimsHTML()}<div class="at-if"><button class="pbtn" data-act="skfinish">${ICON.check}Finish sketch</button></div>`;
    else if (S.mode === 'plane') insp = `<div class="at-ih"><b>Pick a face</b></div><p class="hint">Tap a flat top face on the model.</p><button class="sbtn" data-act="atplaneoff">Cancel</button>`;
    else if (u.panel === 'export') insp = `<div class="at-ih">${ICON.exportI}<b>Export</b><button class="ibtn" data-act="atexport" aria-label="Close">${ICON.x}</button></div>${exportHTML()}`;
    else {
      const s = S.sel[0]; const ctxA = !s ? '' : s.t === 'edge' ? btn('op', 'fillet', 'fillet', 'Fillet') + btn('op', 'chamfer', 'chamfer', 'Chamfer') : s.fid === 'top' ? btn('sketch', 'face', 'sketch', 'Sketch here') + btn('op', 'hole', 'hole', 'Hole') : '';
      const b = firstBody();
      insp = `<div class="at-ih">${ICON.select}<b>${esc(selLabel())}</b></div><p class="hint">${s ? (s.t === 'edge' ? 'Tap more edges to add them.' : 'Actions for this face:') : b ? `${b.name}: ${fmt(b.prof.w || b.prof.r * 2)} × ${fmt(b.prof.h || b.prof.r * 2)} × ${fmt(b.z1 - b.z0)} mm. Tap a face or edge.` : 'Start in Sketch: pick a plane.'}</p>${ctxA ? `<div class="at-ctx">${ctxA}</div>` : ''}`;
    }
    const doc = `<div class="at-dh"><b>Document</b><button class="ibtn at-close" data-act="atdoc" aria-label="Close document">${ICON.x}</button></div><div class="at-dbody" data-keep="atdoc"><h3>Parameters</h3>${paramsHTML()}<h3 id="atTl">Timeline</h3>${timelineHTML()}</div>${kpInDrawer ? `<div class="at-dkp">${keypadHTML(true)}</div>` : ''}`;
    return `<div class="at ${u.drawer ? 'drawer' : ''}"><header class="at-bar"><button class="ibtn" data-act="atdoc" aria-label="Document">${ICON.menu}</button><b class="at-title">Part 1</b><span class="sp"></span>${undoRedoHTML()}<button class="ibtn" data-act="atexport" aria-label="Export">${ICON.exportI}</button></header>
    <nav class="at-tabs" role="tablist">${[['sketch', 'Sketch'], ['solid', 'Solid'], ['inspect', 'Inspect']].map(([k, l]) => `<button role="tab" aria-selected="${u.tab === k}" class="${u.tab === k ? 'on' : ''}" data-act="attab" data-arg="${k}">${l}</button>`).join('')}</nav>
    ${ribbon}<aside class="at-doc" aria-label="Document">${doc}</aside><button class="at-scrim" data-act="atdoc" aria-label="Close document"></button>
    <div class="at-vpw"><div class="vp" id="vp"></div>${selChip()}</div><section class="at-insp" aria-label="Operation">${insp}</section><div id="toast" class="toast" role="status"></div></div>`;
  },
  act: {
    attab: a => { S.ui.atlas.tab = a; render(); },
    atdoc: a => { const u = S.ui.atlas; u.drawer = !u.drawer; render(); if (u.drawer && a === 'tl') { const t = $('#atTl'); if (t) t.scrollIntoView(); } },
    atexport: () => { const u = S.ui.atlas; u.panel = u.panel === 'export' ? null : 'export'; render(); },
    atmeasure: () => toast('Measure: illustrative in this prototype'), atplaneoff: () => { S.mode = 'idle'; render(); }
  }
};
