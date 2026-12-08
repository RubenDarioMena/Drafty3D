import { launch, sleep } from './cdp.mjs';
const FILE = 'file://' + encodeURI(process.argv[2]);
const only = process.argv[3];
const P = await launch();
const W = process.env.LAND ? [1024, 768] : [390, 844];
async function keys(s) { for (const ch of s) await P.tap(`[data-act=kp][data-arg="${ch}"]`); await P.tap('[data-act=kp][data-arg="ok"]'); }
async function drawRect() { await sleep(450); const a = await P.world([-27, -17, 0]), b = await P.world([28, 18, 0]); await P.drag(a[0], a[1], b[0], b[1]); }
async function empty() { const b = await P.ev('(()=>{const r=__T.vp();return [r.left+r.width*0.86,r.top+r.height*0.2]})()'); await P.touch(b[0], b[1]); }
async function vEdge() { const p = await P.ev(`(()=>{const r=__T.vp();const e=__T.scene().edges.filter(e=>e.kind==='v').sort((a,b)=>Math.abs(a.A[0]-r.width/2)-Math.abs(b.A[0]-r.width/2))[0];return [r.left+(e.A[0]+e.B[0])/2,r.top+(e.A[1]+e.B[1])/2]})()`); await P.touch(p[0], p[1]); }
async function topFace() { const p = await P.world([1.5, 1, 10]); await P.touch(p[0], p[1]); }
const tap = s => P.tap(s);
const FLOWS = {
  dock: [() => tap('[data-act=sketch][data-arg=XY]'), drawRect, () => keys('60'), () => keys('40'), () => tap('[data-act=skfinish]'),
    () => tap('[data-act=dktab][data-arg=solid]'), () => tap('[data-act=op][data-arg=extrude]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=op][data-arg=fillet]'), () => tap('[data-act=allv]'), 'shot', () => tap('[data-act=apply]'),
    () => tap('[data-act=op][data-arg=hole]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=dktab][data-arg=params]'), () => tap('[data-act=pedit][data-arg=W]'), () => keys('80'),
    () => tap('[data-act=dktab][data-arg=export]'), () => tap('[data-act=export][data-arg=stl]')],
  ring: [empty, () => tap('[data-act=rgdo][data-arg="sk:XY"]'), drawRect, () => keys('60'), () => keys('40'), () => tap('[data-act=skfinish]'),
    empty, () => tap('[data-act=rgdo][data-arg="op:extrude"]'), () => tap('[data-act=apply]'),
    vEdge, 'shot', () => tap('[data-act=rgdo][data-arg="op:fillet"]'), () => tap('[data-act=allv]'), () => tap('[data-act=apply]'),
    topFace, () => tap('[data-act=rgdo][data-arg="op:hole"]'), () => tap('[data-act=apply]'),
    empty, () => tap('[data-act=rgdo][data-arg="panel:params"]'), () => tap('[data-act=pedit][data-arg=W]'), () => keys('80'),
    empty, () => tap('[data-act=rgdo][data-arg="panel:export"]'), () => tap('[data-act=export][data-arg=stl]')],
  sequence: [() => tap('[data-act=sqnext]'), () => tap('[data-act=sqdo][data-arg="sk:XY"]'), drawRect, () => keys('60'), () => keys('40'), () => tap('[data-act=skfinish]'),
    () => tap('[data-act=sqnext]'), () => tap('[data-act=sqdo][data-arg="op:extrude"]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=sqnext]'), () => tap('[data-act=sqdo][data-arg="round"]'), 'shot', () => tap('[data-act=apply]'),
    () => tap('[data-act=sqnext]'), () => tap('[data-act=sqdo][data-arg="op:hole"]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=pedit][data-arg=W]'), () => keys('80'), () => tap('[data-act=sqexp]'), () => tap('[data-act=export][data-arg=stl]')],
  bare: [() => tap('[data-act=brpal]'), () => tap('[data-act=brdo][data-arg="sk:XY"]'), drawRect, () => keys('60'), () => keys('40'), () => tap('[data-act=skfinish]'),
    () => sleep(500), () => tap('[data-act=brdo][data-arg="op:extrude"]'), () => tap('[data-act=apply]'),
    vEdge, () => tap('[data-act=brdo][data-arg="op:fillet"]'), () => tap('[data-act=allv]'), 'shot', () => tap('[data-act=apply]'),
    topFace, () => tap('[data-act=brdo][data-arg="op:hole"]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=brpal]'), () => tap('[data-act=brdo][data-arg="panel:params"]'), () => tap('[data-act=pedit][data-arg=W]'), () => keys('80'),
    () => tap('.br-sheet [data-act=brpanel]'), () => tap('[data-act=brpal]'), () => tap('[data-act=brdo][data-arg="ex:stl"]')],
  atlas: [() => tap('[data-act=sketch][data-arg=XY]'), drawRect, () => keys('60'), () => keys('40'), () => tap('[data-act=skfinish]'),
    () => tap('[data-act=op][data-arg=extrude]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=op][data-arg=fillet]'), () => tap('[data-act=allv]'), 'shot', () => tap('[data-act=apply]'),
    () => tap('[data-act=op][data-arg=hole]'), () => tap('[data-act=apply]'),
    () => tap('.at-bar [data-act=atdoc]'), () => tap('[data-act=pedit][data-arg=W]'), () => keys('80'),
    () => tap('.at-close'), () => tap('.at-bar [data-act=atexport]'), () => tap('[data-act=export][data-arg=stl]')]
};
FLOWS.atlasL = [() => tap('[data-act=sketch][data-arg=XY]'), drawRect, () => keys('60'), () => keys('40'), () => tap('[data-act=skfinish]'),
    () => tap('[data-act=op][data-arg=extrude]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=op][data-arg=fillet]'), () => tap('[data-act=allv]'), 'shot', () => tap('[data-act=apply]'),
    () => tap('[data-act=op][data-arg=hole]'), () => tap('[data-act=apply]'),
    () => tap('[data-act=pedit][data-arg=W]'), () => keys('80'), () => tap('.at-bar [data-act=atexport]'), () => tap('[data-act=export][data-arg=stl]')];
const res = {};
try {
  await P.size(...W);
  await P.go(FILE + '#dock');
  for (const d of Object.keys(FLOWS)) {
    if (only ? only !== d : d === 'atlasL') continue;
    await P.ev(`location.hash='${d.replace('atlasL','atlas')}'`); await sleep(300);
    await P.ev(`document.querySelector('[data-act=hzflow]').click()`); await sleep(100);
    await P.ev(`document.querySelector('[data-act=flowstart]').click()`); await sleep(300);
    let i = 0;
    for (const st of FLOWS[d]) { i++; if (st === 'shot') { await P.shot(`f-${d}-op.png`); continue; } try { await st(); } catch (e) { console.log(d, 'step', i, 'FAILED', e.message); break; } await sleep(80); }
    await sleep(300);
    const F = await P.ev('({taps:__T.S.flow.taps,done:__T.S.flow.done.map(Boolean),at:__T.S.flow.at, W:__T.E().bodies.map(b=>b.prof.w+"x"+b.prof.h+"x"+(b.z1-b.z0)+" holes "+b.holes.length+" corners "+b.prof.corners.map(c=>c.t[0]+c.r).join(","))})');
    res[d] = F; console.log(d, JSON.stringify(F), JSON.stringify(await P.overflow()));
    await P.shot(`f-${d}-end.png`);
  }
  console.log('LOGS', JSON.stringify(P.logs));
} finally { P.close(); }
