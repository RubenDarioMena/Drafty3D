// Descriptive icon set: each tool is a tiny illustration of its result.
// 3D tools are drawn in isometric projection (blue = what the tool makes, grey = existing body),
// sketch tools in navy strokes with blue points, constraints add a red glyph.

const K = 0.8660254;
const r2 = n => Math.round(n * 100) / 100;
const pstr = a => a.map(p => r2(p[0]) + ',' + r2(p[1])).join(' ');

export const COL = {
  navy: '#24324A', blue: '#2F6BFF', red: '#E5484D', orange: '#F08C00', green: '#16A34A', yellow: '#FFC83D',
};
const PAL = {
  blue: { t: '#A9CBFF', l: '#5B95FB', r: '#2F66DE', e: '#1C449F' },
  grey: { t: '#F5F7FA', l: '#D9DFE8', r: '#BAC3D1', e: '#7A879B' },
  dark: { t: '#3A4A66', l: '#2B3850', r: '#1E2A3F', e: '#141C2C' },
};

function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function mix(a, b, t) {
  const A = hex(a), B = hex(b);
  return '#' + A.map((v, i) => Math.max(0, Math.min(255, Math.round(v + (B[i] - v) * t))).toString(16).padStart(2, '0')).join('');
}
function iso(ox, oy, s = 1) { return (x, y, z = 0) => [ox + (x - y) * K * s, oy + (x + y) * 0.5 * s - z * s]; }
// Centre a w×d×h block in the 32×32 box.
function fit(w, d, h, s = 1, dx = 0, dy = 0) {
  return iso(16 + (d - w) * K * s / 2 + dx, 16 - ((w + d) / 2 - h) * s / 2 + dy, s);
}
const poly = (pts, fill, stroke, sw = 0.7, extra = '') =>
  `<polygon points="${pstr(pts)}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"` : ''}${extra}/>`;
const line = (a, b, c = COL.navy, w = 1.6, extra = '') =>
  `<line x1="${r2(a[0])}" y1="${r2(a[1])}" x2="${r2(b[0])}" y2="${r2(b[1])}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"${extra}/>`;
const pl = (pts, c = COL.navy, w = 1.6, extra = '') =>
  `<polyline points="${pstr(pts)}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const path = (d, c = COL.navy, w = 1.6, fill = 'none', extra = '') =>
  `<path d="${d}" fill="${fill}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const pt = (x, y, c = COL.blue) => `<circle cx="${x}" cy="${y}" r="2.1" fill="#fff" stroke="${c}" stroke-width="1.4"/>`;
const dotf = (x, y, r = 2.2, c = COL.red) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const dash = ' stroke-dasharray="2 2"';
function arrowHead(a, b, c = COL.navy, s = 3.2) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  const p1 = [b[0] - ux * s - uy * s * 0.6, b[1] - uy * s + ux * s * 0.6], p2 = [b[0] - ux * s + uy * s * 0.6, b[1] - uy * s - ux * s * 0.6];
  return poly([b, p1, p2], c, c, 0.6);
}
const arrow = (a, b, c = COL.navy, w = 1.5) => line(a, b, c, w) + arrowHead(a, b, c);

// A vertical prism from a 2D profile (counter-clockwise, in plan). Walls are shaded by their
// normal so curved profiles read as smooth surfaces. opt.hi(i) paints wall i (and its top edge) blue.
function prism(P, prof, z0, h, pal, opt = {}) {
  const n = prof.length, walls = [];
  for (let i = 0; i < n; i++) {
    const a = prof[i], b = prof[(i + 1) % n];
    const nx = b[1] - a[1], ny = -(b[0] - a[0]);
    if (nx + ny <= 1e-6) continue; // faces away from the viewer at (+x,+y)
    const th = Math.atan2(ny, nx) / (Math.PI / 2);
    const p = opt.hi && opt.hi(i) ? (opt.hiPal || PAL.blue) : pal;
    const col = th <= 1 ? mix(p.r, p.l, Math.max(-0.45, th)) : mix(p.l, p.t, Math.min(0.5, (th - 1) * 0.6));
    walls.push({ i, k: (a[0] + b[0] + a[1] + b[1]) / 2, s: poly([P(a[0], a[1], z0), P(b[0], b[1], z0), P(b[0], b[1], z0 + h), P(a[0], a[1], z0 + h)], col, col, 0.35) });
  }
  walls.sort((u, v) => u.k - v.k);
  let s = walls.map(w => w.s).join('');
  // silhouette and crease lines
  const vis = i => { const a = prof[i], b = prof[(i + 1) % n]; return (b[1] - a[1]) - (b[0] - a[0]) > 1e-6; };
  let edges = '';
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n, a = prof[prev], b = prof[i], c = prof[(i + 1) % n];
    const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]), t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let d = Math.abs(t2 - t1); if (d > Math.PI) d = 2 * Math.PI - d;
    if (vis(prev) !== vis(i) || (d > 0.5 && (vis(prev) || vis(i)))) edges += line(P(b[0], b[1], z0), P(b[0], b[1], z0 + h), pal.e, 0.7);
  }
  // bottom silhouette
  for (let i = 0; i < n; i++) if (vis(i)) { const a = prof[i], b = prof[(i + 1) % n]; edges += line(P(a[0], a[1], z0), P(b[0], b[1], z0), pal.e, 0.7); }
  const holes = opt.holes || [];
  let hs = '';
  for (const H of holes) hs += holeInside(P, H, z0 + h, Math.min(h, H.depth || h), opt.holePal || PAL.blue);
  const top = prof.map(p => P(p[0], p[1], z0 + h));
  let topS;
  if (holes.length) {
    const d = 'M' + pstr(top).replace(/ /g, ' L') + ' Z ' + holes.map(H => 'M' + pstr(circ(H.x, H.y, H.r, 40).map(p => P(p[0], p[1], z0 + h))).replace(/ /g, ' L') + ' Z').join(' ');
    topS = `<path d="${d}" fill="${opt.topFill || pal.t}" fill-rule="evenodd" stroke="${pal.e}" stroke-width="0.7" stroke-linejoin="round"/>`;
  } else topS = poly(top, opt.topFill || pal.t, pal.e, 0.7);
  let hiTop = '';
  if (opt.hi) for (let i = 0; i < n; i++) if (opt.hi(i)) { const a = prof[i], b = prof[(i + 1) % n]; hiTop += line(P(a[0], a[1], z0 + h), P(b[0], b[1], z0 + h), (opt.hiPal || PAL.blue).e, 1.1); }
  return s + edges + hs + topS + hiTop;
}
function circ(cx, cy, r, n = 48, a0 = 0, a1 = Math.PI * 2) {
  const a = [];
  const full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
  const m = full ? n : n + 1;
  for (let i = 0; i < m; i++) { const t = a0 + (a1 - a0) * i / n; a.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
  return a;
}
function holeInside(P, H, ztop, depth, pal) {
  const ring = circ(H.x, H.y, H.r, 40).map(p => P(p[0], p[1], ztop));
  let s = poly(ring, pal.e);
  const n = 40;
  for (let i = 0; i < n; i++) {
    const t0 = i / n * Math.PI * 2, t1 = (i + 1) / n * Math.PI * 2, tm = (t0 + t1) / 2;
    if (-(Math.cos(tm) + Math.sin(tm)) <= 0) continue; // inner wall visible on the far side
    const a = [H.x + H.r * Math.cos(t0), H.y + H.r * Math.sin(t0)], b = [H.x + H.r * Math.cos(t1), H.y + H.r * Math.sin(t1)];
    const th = (tm + Math.PI) % (Math.PI * 2);
    const col = mix(pal.r, pal.l, Math.max(0, Math.min(1, Math.sin(th) * 0.5 + 0.5)));
    s += poly([P(a[0], a[1], ztop), P(b[0], b[1], ztop), P(b[0], b[1], ztop - depth), P(a[0], a[1], ztop - depth)], col, col, 0.3);
  }
  return s;
}
const rectProf = (x, y, w, d) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
function boxWire(P, x, y, z, w, d, h, c = COL.navy, extra = dash) {
  const V = (i, j, k) => P(x + i * w, y + j * d, z + k * h);
  const E = [[[0, 0, 1], [1, 0, 1]], [[1, 0, 1], [1, 1, 1]], [[1, 1, 1], [0, 1, 1]], [[0, 1, 1], [0, 0, 1]],
    [[1, 0, 0], [1, 1, 0]], [[1, 1, 0], [0, 1, 0]], [[1, 0, 0], [1, 0, 1]], [[1, 1, 0], [1, 1, 1]], [[0, 1, 0], [0, 1, 1]]];
  return E.map(([a, b]) => line(V(...a), V(...b), c, 1, extra)).join('');
}

// ---------------------------------------------------------------- 3D tools
const I = {};
I.sketch = () => {
  const P = fit(18, 18, 0, 1, 0, 3);
  const plane = rectProf(0, 0, 18, 18).map(p => P(p[0], p[1], 0));
  const prof = [[4, 4], [14, 4], [14, 11], [4, 11]].map(p => P(p[0], p[1], 0));
  return poly(plane, '#EEF2F8', '#B4BECD', 0.8) + poly(prof, 'rgba(47,107,255,.16)', COL.blue, 1.3)
    + pt(...P(4, 4).map(r2)) + pt(...P(14, 11).map(r2))
    + `<path d="M17.5 13.6 L25.6 5.5 L28.6 8.5 L20.5 16.6 Z" fill="${COL.yellow}" stroke="#B9860B" stroke-width=".8" stroke-linejoin="round"/>`
    + `<path d="M17.5 13.6 L20.5 16.6 L16.2 17.9 Z" fill="${COL.navy}"/>`;
};
I.extrude = () => {
  const P = fit(16, 16, 9, 1, 0, 2);
  return prism(P, rectProf(0, 0, 16, 16), 0, 2, PAL.grey) + prism(P, rectProf(4, 4, 8, 8), 2, 9, PAL.blue)
    + arrow(P(8, 8, 11), P(8, 8, 17.5), COL.navy, 1.5);
};
I.revolve = () => {
  const P = fit(14, 14, 9, 1, 0, 1);
  return line(P(7, 7, -3), P(7, 7, 0), COL.navy, 1, dash) + prism(P, circ(7, 7, 6.2, 48), 0, 9, PAL.blue)
    + line(P(7, 7, 9), P(7, 7, 15), COL.navy, 1, dash)
    + pl(circ(7, 7, 8.6, 30, Math.PI * 0.95, Math.PI * 2.35).map(p => P(p[0], p[1], 11)), COL.orange, 1.5)
    + arrowHead(P(...circ(7, 7, 8.6, 30, Math.PI * 2.25, Math.PI * 2.35)[0], 11), P(...circ(7, 7, 8.6, 30, Math.PI * 2.35, Math.PI * 2.45)[0], 11), COL.orange, 3);
};
I.sweep = () => path('M5 25 C 10 14, 19 23, 26 9', COL.navy, 1, 'none', dash)
  + path('M5 25 C 10 14, 19 23, 26 9', PAL.blue.r, 6.2) + path('M5 25 C 10 14, 19 23, 26 9', PAL.blue.l, 4.4)
  + path('M5.3 23.7 C 10 13, 19 22, 25.7 7.8', PAL.blue.t, 1.4)
  + `<ellipse cx="26" cy="9" rx="3.2" ry="2.1" transform="rotate(-50 26 9)" fill="${PAL.blue.t}" stroke="${PAL.blue.e}" stroke-width=".8"/>`;
I.loft = () => {
  const P = fit(13, 13, 12, 1, 0, 0);
  const sq = rectProf(0, 0, 13, 13).map(p => P(p[0], p[1], 0));
  const top = circ(6.5, 6.5, 4.6, 40).map(p => P(p[0], p[1], 12));
  const xs = top.map(p => p[0]), il = xs.indexOf(Math.min(...xs)), ir = xs.indexOf(Math.max(...xs));
  const body = poly([sq[3], sq[2], sq[1], top[ir], top[il]], 'rgba(91,149,251,.75)', null);
  return poly(sq, '#EEF2F8', COL.navy, 1.1) + body + line(sq[3], top[il], PAL.blue.e, 0.8) + line(sq[1], top[ir], PAL.blue.e, 0.8)
    + line(sq[2], P(6.5, 6.5 + 4.6 * 0.7, 12), PAL.blue.e, 0.5, ' opacity=".5"') + poly(top, PAL.blue.t, COL.navy, 1.1);
};
function cornerProfile(kind, r) {
  const w = 13, d = 13, a = [];
  a.push([0, 0], [w, 0]);
  if (kind === 'round') { const c = circ(w - r, d - r, r, 10, 0, Math.PI / 2); a.push(...c); }
  else { a.push([w, d - r], [w - r, d]); }
  a.push([0, d]);
  return a;
}
I.fillet = () => {
  const P = fit(13, 13, 10, 1, 0, 1), prof = cornerProfile('round', 6.5);
  return prism(P, prof, 0, 10, PAL.grey, { hi: i => i >= 2 && i < 12 });
};
I.chamfer = () => {
  const P = fit(13, 13, 10, 1, 0, 1), prof = cornerProfile('chamfer', 6);
  return prism(P, prof, 0, 10, PAL.grey, { hi: i => i === 2 });
};
I.shell = () => {
  const P = fit(14, 14, 10, 1, 0, 1), t = 2;
  const outer = rectProf(0, 0, 14, 14), inner = rectProf(t, t, 14 - 2 * t, 14 - 2 * t);
  let s = prism(P, outer, 0, 10, PAL.grey, { topFill: 'none' }).replace(/<polygon points="[^"]*" fill="none"[^>]*\/>$/, '');
  // floor and the two inner walls facing the viewer
  s += poly(inner.map(p => P(p[0], p[1], 2)), '#C9D1DD');
  s += poly([P(t, t, 2), P(14 - t, t, 2), P(14 - t, t, 10), P(t, t, 10)], '#A9B3C3');
  s += poly([P(t, t, 2), P(t, 14 - t, 2), P(t, 14 - t, 10), P(t, t, 10)], '#C2CAD6');
  const ring = 'M' + pstr(outer.map(p => P(p[0], p[1], 10))).replace(/ /g, ' L') + ' Z M' + pstr(inner.map(p => P(p[0], p[1], 10))).replace(/ /g, ' L') + ' Z';
  return s + `<path d="${ring}" fill="${PAL.blue.l}" fill-rule="evenodd" stroke="${PAL.blue.e}" stroke-width=".7" stroke-linejoin="round"/>`;
};
I.hole = () => {
  const P = fit(16, 16, 6, 1, 0, 1);
  return prism(P, rectProf(0, 0, 16, 16), 0, 6, PAL.grey, { holes: [{ x: 8, y: 8, r: 4.6 }] })
    + line(P(8, 8, 6), P(8, 8, 13), COL.navy, 1, dash);
};
I.draft = () => {
  const P = fit(13, 13, 11, 1, 0, 1), i = 2.5, h = 11;
  const B = (x, y) => P(x, y, 0), T = (x, y) => P(x, y, h);
  return poly([B(13, 0), B(13, 13), T(13 - i, 13 - i), T(13 - i, i)], PAL.blue.r, PAL.blue.e)
    + poly([B(13, 13), B(0, 13), T(i, 13 - i), T(13 - i, 13 - i)], PAL.blue.l, PAL.blue.e)
    + poly([T(i, i), T(13 - i, i), T(13 - i, 13 - i), T(i, 13 - i)], PAL.blue.t, PAL.blue.e)
    + line(B(13, 13), P(13, 13, h), COL.orange, 1, dash);
};
I.union = () => {
  const P = fit(15, 15, 11, 1, 0, 1);
  const L = [[0, 0], [15, 0], [15, 7], [7, 7], [7, 15], [0, 15]];
  return prism(P, L, 0, 5, PAL.blue) + prism(P, rectProf(0, 0, 7, 7), 5, 6, PAL.blue);
};
I.subtract = () => {
  const P = fit(14, 14, 10, 1, 0, 1);
  const L = [[0, 0], [14, 0], [14, 7], [7, 7], [7, 14], [0, 14]];
  return prism(P, rectProf(0, 0, 14, 14), 0, 4, PAL.grey) + prism(P, L, 4, 6, PAL.grey, { hi: i => i === 2 || i === 3 })
    + boxWire(P, 7, 7, 4, 7, 7, 6, COL.blue);
};
I.intersect = () => {
  const P = fit(15, 15, 9, 1, 0, 1);
  return boxWire(P, 0, 0, 0, 10, 10, 9, COL.navy) + prism(P, rectProf(5, 5, 5, 5), 0, 9, PAL.blue) + boxWire(P, 5, 5, 0, 10, 10, 9, COL.navy);
};
I.split = () => {
  const P = fit(15, 13, 10, 1, 0, 1);
  const plane = [P(7.3, -2, -1.5), P(7.3, 15, -1.5), P(7.3, 15, 11.5), P(7.3, -2, 11.5)];
  return prism(P, rectProf(0, 0, 6.2, 13), 0, 10, PAL.grey, { hi: i => i === 1 })
    + poly(plane, 'rgba(255,170,40,.32)', COL.orange, 0.8)
    + prism(P, rectProf(8.6, 0, 6.2, 13), 0, 10, PAL.grey);
};
I.newBody = () => {
  const P = fit(17, 9, 8, 1, 0, 1);
  return prism(P, rectProf(0, 0, 7, 9), 0, 6, PAL.grey) + prism(P, rectProf(10, 0, 7, 9), 0, 8, PAL.blue) + `<circle cx="25" cy="7" r="4.6" fill="${COL.blue}"/>` + line([25, 4.6], [25, 9.4], '#fff', 1.5) + line([22.6, 7], [27.4, 7], '#fff', 1.5);
};
I.join = () => {
  const P = fit(14, 14, 12, 1, 0, 1);
  return prism(P, rectProf(0, 0, 14, 14), 0, 5, PAL.grey) + prism(P, rectProf(4, 4, 6, 6), 5, 7, PAL.blue);
};
I.cut = () => {
  const P = fit(14, 14, 7, 1, 0, 1);
  return prism(P, rectProf(0, 0, 14, 14), 0, 7, PAL.grey, { holes: [{ x: 7, y: 7, r: 3.8 }], holePal: PAL.blue }) + arrow(P(7, 7, 13), P(7, 7, 7.5), COL.blue, 1.4);
};
I.flip = () => line([16, 4], [16, 28], COL.navy, 1, dash) + arrow([16, 16], [16, 4], COL.blue, 1.6) + arrow([16, 16], [16, 28], COL.navy, 1.6) + dotf(16, 16, 2.2, COL.navy);
I.allVertical = () => {
  const P = fit(14, 14, 10, 1, 0, 1);
  return prism(P, rectProf(0, 0, 14, 14), 0, 10, PAL.grey) + [[14, 0], [14, 14], [0, 14]].map(([x, y]) => line(P(x, y, 0), P(x, y, 10), COL.blue, 2)).join('');
};
I.move = () => {
  const c = [16, 16];
  return arrow(c, [16, 4]) + arrow(c, [16, 28]) + arrow(c, [4, 16]) + arrow(c, [28, 16]) + `<circle cx="16" cy="16" r="3.4" fill="${COL.blue}" stroke="#fff" stroke-width="1.2"/>`;
};
I.rotate = () => {
  const P = fit(10, 10, 8, 1, 0, 2);
  const a = circ(16, 15, 11.5, 30, Math.PI * 0.9, Math.PI * 2.25);
  return prism(P, rectProf(0, 0, 10, 10), 0, 8, PAL.grey) + pl(a, COL.blue, 1.6) + arrowHead(a[a.length - 2], a[a.length - 1], COL.blue, 3.4);
};
I.patternLinear = () => {
  const P = fit(22, 6, 6, 1, 0, -1);
  return [0, 8, 16].map((x, k) => `<g opacity="${[1, 0.72, 0.45][k]}">${prism(P, rectProf(x, 0, 6, 6), 0, 6, PAL.blue)}</g>`).join('')
    + arrow(P(0, 11, 0), P(21, 11, 0), COL.navy, 1.1);
};
I.patternCircular = () => {
  const P = iso(16, 13);
  const ring = circ(0, 0, 9, 40).map(p => P(p[0], p[1], 0));
  const items = [];
  for (let k = 0; k < 6; k++) { const t = k / 6 * Math.PI * 2 + 0.3; items.push({ x: 9 * Math.cos(t), y: 9 * Math.sin(t), k }); }
  items.sort((a, b) => (a.x + a.y) - (b.x + b.y));
  return `<polygon points="${pstr(ring)}" fill="none" stroke="${COL.navy}" stroke-width="1" stroke-dasharray="2 2"/>`
    + items.map(it => prism(P, circ(it.x, it.y, 2.4, 20), 0, 4, PAL.blue)).join('') + dotf(...P(0, 0, 0), 1.4, COL.navy);
};
I.mirror = () => {
  const P = fit(17, 8, 8, 1, 0, 1);
  const plane = [P(8.5, -3, -1), P(8.5, 11, -1), P(8.5, 11, 10.5), P(8.5, -3, 10.5)];
  return prism(P, rectProf(0, 1, 6, 6), 0, 8, PAL.blue) + poly(plane, 'rgba(255,170,40,.28)', COL.orange, 0.9, ' stroke-dasharray="2 1.6"')
    + boxWire(P, 11, 1, 0, 6, 6, 8, PAL.blue.r);
};
I.scale = () => {
  const P = fit(14, 14, 11, 1, 0, 1);
  return prism(P, rectProf(0, 0, 8, 8), 0, 6, PAL.blue) + boxWire(P, 0, 0, 0, 14, 14, 11, COL.navy) + arrow(P(8, 8, 6), P(13, 13, 10.5), COL.navy, 1.2);
};
I.measure = () => `<g transform="rotate(-38 16 16)"><rect x="2.5" y="11" width="27" height="10" rx="1.6" fill="${COL.yellow}" stroke="#B9860B" stroke-width=".9"/>`
  + [5, 8, 11, 14, 17, 20, 23, 26].map((x, i) => line([x, 11], [x, i % 2 ? 14.2 : 16], '#7A5A06', 0.9)).join('') + '</g>';
I.section = () => {
  const P = fit(14, 14, 10, 1, 0, 1);
  const L = [[0, 0], [14, 0], [14, 7], [7, 7], [7, 14], [0, 14]];
  const f1 = [P(14, 7, 0), P(7, 7, 0), P(7, 7, 10), P(14, 7, 10)], f2 = [P(7, 7, 0), P(7, 14, 0), P(7, 14, 10), P(7, 7, 10)];
  let hatch = '';
  for (let k = 1; k < 7; k++) { hatch += line(P(14 - k, 7, 0), P(14, 7, k * 10 / 7 > 10 ? 10 : k * 10 / 7), COL.red, 0.7); }
  for (let k = 1; k < 7; k++) { hatch += line(P(7, 7 + k, 0), P(7, 14, Math.min(10, (7 - k) * 10 / 7)), COL.red, 0.7); }
  return prism(P, L, 0, 10, PAL.grey).replace(/fill="#[0-9a-f]{6}" stroke="#[0-9a-f]{6}" stroke-width="0.35"/g, m => m)
    + poly(f1, '#FFE4E4', COL.red, 0.8) + poly(f2, '#FFD4D4', COL.red, 0.8) + hatch;
};
I.plane = () => {
  const P = fit(18, 18, 6, 1, 0, 4);
  return poly(rectProf(0, 0, 18, 18).map(p => P(p[0], p[1], 0)), 'rgba(255,170,40,.30)', COL.orange, 1) + arrow(P(9, 9, 0), P(9, 9, 12), COL.blue, 1.6) + dotf(...P(9, 9, 0), 1.6, COL.blue);
};
I.appearance = () => `<circle cx="16" cy="16" r="11" fill="${PAL.blue.r}"/><circle cx="16" cy="16" r="11" fill="none" stroke="${PAL.blue.e}" stroke-width=".8"/>`
  + `<ellipse cx="13" cy="12.5" rx="6.5" ry="5.2" fill="${PAL.blue.l}"/><ellipse cx="11.6" cy="10.8" rx="3" ry="2.2" fill="#DCEAFF"/>`;
I.delete = () => `<rect x="5" y="5" width="22" height="22" rx="3" fill="#FFF0F0" stroke="${COL.red}" stroke-width="1.6"/>` + line([10, 10], [22, 22], COL.red, 2.2) + line([22, 10], [10, 22], COL.red, 2.2);
I.select = () => `<rect x="4" y="5" width="19" height="15" rx="1.5" fill="rgba(22,163,74,.08)" stroke="${COL.green}" stroke-width="1.4" stroke-dasharray="2.4 2"/>`
  + `<path d="M17 13 L17 28 L20.6 24.6 L23.4 30 L25.8 28.8 L23 23.6 L28 23.2 Z" fill="#fff" stroke="${COL.navy}" stroke-width="1.3" stroke-linejoin="round"/>`;

// ---------------------------------------------------------------- sketch tools
I.line = () => line([6, 26], [26, 6]) + pt(6, 26) + pt(26, 6);
I.rect = () => `<rect x="5" y="8" width="22" height="16" fill="none" stroke="${COL.navy}" stroke-width="1.6"/>` + pt(5, 8) + pt(27, 8) + pt(27, 24) + pt(5, 24);
I.circle = () => `<circle cx="16" cy="16" r="11" fill="none" stroke="${COL.navy}" stroke-width="1.6"/>` + dotf(16, 16, 1.8, COL.blue) + pt(27, 16);
I.arc = () => path('M5 25 A 15 15 0 0 1 27 11') + pt(5, 25) + pt(27, 11) + dotf(19.5, 25.5, 1.6, COL.blue) + line([19.5, 25.5], [5, 25], COL.navy, 0.8, dash);
I.spline = () => path('M4 23 C 8 8, 14 7, 16.5 16 S 24 27, 28 10') + line([4, 23], [8, 8], COL.blue, 0.8, dash) + line([28, 10], [24, 27], COL.blue, 0.8, dash) + pt(4, 23) + pt(16.5, 16) + pt(28, 10);
I.slot = () => `<rect x="4" y="10" width="24" height="12" rx="6" fill="none" stroke="${COL.navy}" stroke-width="1.6"/>` + line([10, 16], [22, 16], COL.navy, 0.8, dash) + dotf(10, 16, 1.6, COL.blue) + dotf(22, 16, 1.6, COL.blue);
I.polygon = () => { const h = circ(16, 16, 11, 6, -Math.PI / 2, Math.PI * 1.5); return `<polygon points="${pstr(h)}" fill="none" stroke="${COL.navy}" stroke-width="1.6" stroke-linejoin="round"/>` + dotf(16, 16, 1.6, COL.blue) + pt(...h[0].map(r2)); };
I.point = () => line([16, 6], [16, 26], COL.navy, 1, dash) + line([6, 16], [26, 16], COL.navy, 1, dash) + `<circle cx="16" cy="16" r="3.6" fill="${COL.blue}" stroke="#fff" stroke-width="1.2"/>`;
I.trim = () => line([3, 22], [15, 22]) + line([15, 22], [29, 22], COL.red, 1.6, ' stroke-dasharray="2.4 2"')
  + `<g transform="rotate(-20 14 12)"><circle cx="7" cy="8" r="3" fill="none" stroke="${COL.navy}" stroke-width="1.5"/><circle cx="7" cy="16" r="3" fill="none" stroke="${COL.navy}" stroke-width="1.5"/>`
  + `<path d="M9.4 9.6 L22 15 M9.4 14.4 L22 9" stroke="${COL.navy}" stroke-width="1.6" stroke-linecap="round"/></g>`;
I.extend = () => line([4, 21], [16, 21]) + line([16, 21], [25, 21], COL.blue, 1.4, dash) + arrowHead([20, 21], [25.5, 21], COL.blue) + line([28, 8], [28, 27], COL.navy, 1.8) + pt(4, 21);
I.offset = () => path('M5 25 C 9 13, 15 10, 27 9') + path('M10 28 C 13 18, 18 15.5, 28 15', COL.blue, 1.5, 'none', dash) + arrow([14.5, 15], [17.5, 19.5], COL.blue, 1);
I.skFillet = () => pl([[6, 27], [6, 17]]) + pl([[15, 7], [27, 7]]) + path('M6 17 A 10 10 0 0 1 16 7', COL.blue, 2.2) + line([6, 17], [6, 7], COL.navy, 0.8, dash) + line([6, 7], [15, 7], COL.navy, 0.8, dash) + pt(6, 17) + pt(16, 7);
I.skMirror = () => line([16, 3], [16, 29], COL.orange, 1.2, ' stroke-dasharray="3 2"') + `<polygon points="5,24 12,8 13,24" fill="none" stroke="${COL.navy}" stroke-width="1.6" stroke-linejoin="round"/>`
  + `<polygon points="27,24 20,8 19,24" fill="none" stroke="${COL.blue}" stroke-width="1.4" stroke-linejoin="round" stroke-dasharray="2 1.6"/>`;
I.construction = () => line([5, 26], [27, 6], COL.orange, 1.6, ' stroke-dasharray="3.2 2.4"') + pt(5, 26, COL.orange) + pt(27, 6, COL.orange);
I.dimension = () => line([6, 9], [6, 27], COL.navy, 1) + line([26, 9], [26, 27], COL.navy, 1) + line([7, 20], [25, 20], COL.navy, 1.2) + arrowHead([12, 20], [6.6, 20]) + arrowHead([20, 20], [25.4, 20])
  + `<text x="16" y="15.5" font-family="system-ui,sans-serif" font-size="8" font-weight="700" fill="${COL.navy}" text-anchor="middle">25</text>`;

// ---------------------------------------------------------------- constraints (red glyphs)
I.cHorizontal = () => line([5, 21], [27, 21]) + pt(5, 21) + pt(27, 21) + arrow([16, 11], [8, 11], COL.red, 1.4) + arrow([16, 11], [24, 11], COL.red, 1.4);
I.cVertical = () => line([19, 5], [19, 27]) + pt(19, 5) + pt(19, 27) + arrow([9, 16], [9, 8], COL.red, 1.4) + arrow([9, 16], [9, 24], COL.red, 1.4);
I.cCoincident = () => line([4, 25], [16, 15]) + line([28, 23], [16, 15]) + line([16, 15], [16, 4]) + dotf(16, 15, 3.4);
I.cConcentric = () => `<circle cx="16" cy="16" r="11" fill="none" stroke="${COL.navy}" stroke-width="1.6"/><circle cx="16" cy="16" r="5.5" fill="none" stroke="${COL.navy}" stroke-width="1.6"/>` + dotf(16, 16, 2.3);
I.cTangent = () => `<circle cx="14" cy="19" r="8.5" fill="none" stroke="${COL.navy}" stroke-width="1.6"/>` + line([3, 10.5], [29, 10.5]) + dotf(14, 10.5, 2.6);
I.cPerpendicular = () => line([6, 26], [27, 26]) + line([6, 26], [6, 5]) + `<path d="M6 19 L13 19 L13 26" fill="none" stroke="${COL.red}" stroke-width="1.6"/>` + dotf(6, 26, 1.8, COL.navy);
I.cParallel = () => line([4, 21], [19, 6]) + line([13, 27], [28, 12]) + line([13, 19], [17, 15], COL.red, 1.7) + line([16, 22], [20, 18], COL.red, 1.7);
I.cEqual = () => line([4, 9], [20, 9]) + line([12, 23], [28, 23]) + line([22, 14], [28, 14], COL.red, 1.8) + line([22, 18], [28, 18], COL.red, 1.8) + line([4, 14], [10, 14], COL.red, 1.8) + line([4, 18], [10, 18], COL.red, 1.8);
I.cFix = () => line([3, 26], [16, 13]) + pt(3, 26) + pt(16, 13)
  + `<path d="M19.6 15.5 V12.5 A3.4 3.4 0 0 1 26.4 12.5 V15.5" fill="none" stroke="${COL.red}" stroke-width="1.7"/><rect x="17.8" y="15.2" width="10.4" height="9" rx="1.6" fill="${COL.red}"/><circle cx="23" cy="19.6" r="1.3" fill="#fff"/>`;
I.cMidpoint = () => line([4, 25], [28, 9]) + pt(4, 25) + pt(28, 9) + `<polygon points="16,13.2 20.6,21 11.4,21" fill="${COL.red}" stroke="#fff" stroke-width=".8"/>`;
I.cSymmetric = () => line([16, 3], [16, 29], COL.red, 1.3, ' stroke-dasharray="3 2"') + pt(7, 16) + pt(25, 16) + arrowHead([8, 10], [13.6, 10], COL.red) + arrowHead([24, 10], [18.4, 10], COL.red) + line([8, 10], [13, 10], COL.red, 1.3) + line([24, 10], [19, 10], COL.red, 1.3);
I.cCollinear = () => line([3, 26], [29, 6], COL.red, 1.1, ' stroke-dasharray="2 2"') + line([4, 25.2], [12, 19]) + line([19, 13.8], [28, 6.8]) + pt(12, 19) + pt(19, 13.8);
// dimensions
I.dLinear = I.dimension;
I.dAligned = () => `<g transform="rotate(-30 16 16)">${line([6, 12], [6, 26], COL.navy, 1)}${line([26, 12], [26, 26], COL.navy, 1)}${line([7, 21], [25, 21], COL.navy, 1.2)}${arrowHead([12, 21], [6.6, 21])}${arrowHead([20, 21], [25.4, 21])}</g>` + pt(7, 25) + pt(24.8, 14.5);
I.dDiameter = () => `<circle cx="16" cy="16" r="11" fill="none" stroke="${COL.navy}" stroke-width="1.6"/>` + line([9, 23], [23, 9], COL.navy, 1.1) + arrowHead([13, 19], [8.6, 23.4]) + arrowHead([19, 13], [23.4, 8.6])
  + `<text x="11.5" y="14" font-family="system-ui,sans-serif" font-size="8" font-weight="700" fill="${COL.navy}" text-anchor="middle">Ø</text>`;
I.dRadius = () => path('M5 27 A 20 20 0 0 1 27 5') + line([27, 27], [12.5, 12.5], COL.navy, 1.1) + arrowHead([17, 17], [12.3, 12.3]) + dotf(27, 27, 1.7, COL.blue)
  + `<text x="23" y="19" font-family="system-ui,sans-serif" font-size="8.5" font-weight="700" fill="${COL.navy}" text-anchor="middle">R</text>`;
I.dAngle = () => line([5, 26], [28, 26]) + line([5, 26], [22, 7]) + path('M17 26 A 12 12 0 0 0 13.2 17', COL.navy, 1.1) + arrowHead([15.6, 20], [13.4, 17.4]) + arrowHead([17.2, 23], [17.2, 25.6]) + dotf(5, 26, 1.7, COL.blue);

// ---------------------------------------------------------------- files / misc illustrated
const fileBase = (label, c) => `<path d="M8 3.5 H19.5 L25 9 V28.5 H8 Z" fill="#fff" stroke="${COL.navy}" stroke-width="1.3" stroke-linejoin="round"/><path d="M19.5 3.5 V9 H25" fill="none" stroke="${COL.navy}" stroke-width="1.3" stroke-linejoin="round"/>`
  + `<rect x="4" y="16" width="19" height="8.5" rx="2" fill="${c}"/><text x="13.5" y="22.6" font-family="system-ui,sans-serif" font-size="6.4" font-weight="800" fill="#fff" text-anchor="middle">${label}</text>`;
I.fileStl = () => fileBase('STL', COL.blue);
I.fileStep = () => fileBase('STEP', COL.navy);
I.file3mf = () => fileBase('3MF', COL.green);
I.print3d = () => `<rect x="5" y="4" width="22" height="5" rx="1.5" fill="${COL.navy}"/><path d="M14 9 H18 L17 13 H15 Z" fill="${COL.navy}"/>` + prism(fit(14, 14, 6, 1, 0, 6), rectProf(0, 0, 14, 14), 0, 4, PAL.blue)
  + `<path d="M16 13 V16" stroke="${COL.orange}" stroke-width="1.6" stroke-linecap="round"/>`;

// ---------------------------------------------------------------- simple UI glyphs (24 grid, currentColor)
const G = {
  undo: 'M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3', redo: 'M15 7l5 5-5 5M20 12H9a5 5 0 0 0 0 10h3',
  home: 'M4 11 12 4l8 7M6 9.5V20h4.5v-5.5h3V20H18V9.5', fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  layers: 'M12 4 3 9l9 5 9-5-9-5ZM3 14l9 5 9-5', sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  share: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M5 13v6.5h14V13', eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
  eyeOff: 'M4 4l16 16M9.8 6A10 10 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.2 7.6A17 17 0 0 0 2.5 12S6 18.5 12 18.5a9.6 9.6 0 0 0 4-.9M10 10.2a2.8 2.8 0 0 0 3.9 3.9',
  chevL: 'M15 5l-7 7 7 7', chevR: 'M9 5l7 7-7 7', chevD: 'M5 9l7 7 7-7', chevU: 'M5 15l7-7 7 7', check: 'M4.5 12.5l5 5L19.5 7', x: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14', more: 'M5 12h.01M12 12h.01M19 12h.01', search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.5 15.5 20 20',
  tree: 'M4 5h6M7 5v14h4M7 12h4M14 9.5h6v5h-6zM14 16.5h6v5h-6z', cube: 'M12 3 4 7.5v9L12 21l8-4.5v-9L12 3ZM4 7.5l8 4.5 8-4.5M12 12v9',
  pencil: 'M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5 4 20ZM13.5 7l3 3', lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9.5h-13z',
  trash: 'M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13', folder: 'M3.5 6.5h6l2 2h9v10.5h-17z', grid: 'M4 4h16v16H4zM4 12h16M12 4v16',
  box: 'M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z', dot: 'M12 11.9v.2', roll: 'M5 12h14M12 5v14', expand: 'M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4',
  info: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 11v5.5M12 7.6v.2', back: 'M10 5 3 12l7 7M3 12h18',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2', bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3Z',
  backspace: 'M8.5 5H20v14H8.5L3 12l5.5-7ZM11.5 9l5 6M16.5 9l-5 6', minus: 'M5 12h14', flip: 'M12 3v18M8 7 4 12l4 5M16 7l4 5-4 5',
};

export function glyph(name, cls = '') {
  return `<svg class="gl ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${G[name] || G.dot}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
const cache = {};
export function icon(name, cls = '') {
  if (!cache[name]) cache[name] = I[name] ? I[name]() : '';
  return `<svg class="gi ${cls}" viewBox="0 0 32 32" aria-hidden="true">${cache[name]}</svg>`;
}
export const ICON_NAMES = Object.keys(I);
