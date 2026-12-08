import { launch, sleep } from './cdp.mjs';
const FILE = 'file://' + encodeURI(process.argv[2]);
const P = await launch();
const st = () => P.ev(`(()=>{const S=__T.S,e=__T.E();return JSON.stringify({mode:S.mode,feats:S.doc.features.map(f=>f.id+(f.suppressed?'(off)':'')),marker:S.doc.marker,params:S.doc.params.map(p=>p.name+'='+p.expr),bodies:e.bodies.map(b=>b.prof.w+'x'+b.prof.h+'x'+(b.z1-b.z0)+' h'+b.holes.length+' '+b.prof.corners.map(c=>c.t[0]).join('')),err:e.errors,undo:S.undo.length,redo:S.redo.length})})()`);
async function keys(s) { for (const ch of s) await P.tap(`[data-act=kp][data-arg="${ch}"]`); await P.tap('[data-act=kp][data-arg="ok"]'); }
const tap = s => P.tap(s);
try {
  await P.size(390, 844); await P.go(FILE + '#dock'); await sleep(500);
  const v0 = await P.ev('JSON.stringify(__T.S.view)');
  const r = await P.ev('(()=>{const b=__T.vp();return [b.left+40,b.top+120]})()');
  await P.drag(r[0], r[1], r[0] + 80, r[1] + 30); await P.pinch(195, 300, 40, 90);
  console.log('view changed', v0 !== await P.ev('JSON.stringify(__T.S.view)'));
  await tap('[data-act=dktab][data-arg=history]'); await tap('[data-act=tlopen][data-arg=Extrude1]'); await tap('[data-act=tledit][data-arg=Extrude1]');
  await tap('[data-act=opedit][data-arg=dist]'); await P.tap('[data-act=kp][data-arg="back"]'); await keys('W/4'); await tap('[data-act=apply]');
  console.log('edit T=W/4', await st());
  await tap('[data-act=tlopen][data-arg=Fillet1]'); await tap('[data-act=tlsup][data-arg=Fillet1]'); console.log('suppress', await st());
  await tap('[data-act=tlopen][data-arg=Extrude1]'); await tap('[data-act=tlroll][data-arg="2"]'); console.log('rollback', await st());
  await P.shot('x-dock-tl.png');
  await tap('[data-act=rollend]'); await tap('[data-act=undo]'); await tap('[data-act=undo]'); console.log('undo2', await st()); await tap('[data-act=redo]'); console.log('redo', await st());
  // sketch on face + circle + cut
  await tap('[data-act=dktab][data-arg=sketch]'); await tap('[data-act=sketch][data-arg=face]'); await sleep(200);
  let p = await P.world([15, 8, 10]); await P.touch(p[0], p[1]); await sleep(500);
  console.log('face sketch', await st());
  await tap('[data-act=sktool][data-arg=circle]'); const c = await P.world([15, 8, 10]), c2 = await P.world([18, 8, 10]); await P.drag(c[0], c[1], c2[0], c2[1]);
  await keys('6'); await P.shot('x-dock-sk.png'); await tap('[data-act=skfinish]'); await tap('[data-act=dktab][data-arg=solid]'); await tap('[data-act=op][data-arg=extrude]');
  console.log('cut default', await P.ev('__T.S.op && __T.S.op.vals.opk')); await tap('[data-act=apply]'); console.log('cut', await st());
  // errors
  await tap('[data-act=dktab][data-arg=params]'); await tap('[data-act=pedit][data-arg=R]'); await P.tap('[data-act=kp][data-arg="back"]'); await keys('25');
  console.log('R=25', await st()); await P.shot('x-dock-err.png');
  await tap('[data-act=pedit][data-arg=W]'); await P.tap('[data-act=kp][data-arg="back"]'); await P.tap('[data-act=kp][data-arg="L"]'); await P.tap('[data-act=kp][data-arg="*"]'); await P.tap('[data-act=kp][data-arg="("]'); await P.tap('[data-act=kp][data-arg="ok"]');
  console.log('kp err', await P.ev('document.querySelector("#kpErr").textContent')); await tap('[data-act=kp][data-arg=cancel]');
  // Ring bead ring + Sequence detail
  await P.ev(`location.hash='ring'`); await sleep(300); await tap('.bead'); await sleep(100); console.log('bead ring items', await P.ev('document.querySelectorAll(".ring-i").length')); await P.shot('x-ring-bead.png'); await tap('[data-act=rgclose]');
  await tap('[data-act=rgmenu]'); await P.shot('x-ring-menu.png'); await tap('[data-act=rgclose]');
  await P.ev(`location.hash='sequence'`); await sleep(300); await tap('[data-act=sqpick][data-arg=Hole1]'); await tap('[data-act=tledit][data-arg=Hole1]'); await P.shot('x-seq-edit.png'); await tap('[data-act=cancel]');
  await P.ev(`location.hash='bare'`); await sleep(300); await tap('[data-act=brpal]'); await P.shot('x-bare-pal.png'); await tap('[data-act=brpal]'); await tap('[data-act=brdrawer]'); await P.shot('x-bare-drawer.png'); await tap('.br-drawer [data-act=brdrawer]');
  await P.ev(`location.hash='atlas'`); await sleep(300); await tap('[data-act=attab][data-arg=inspect]'); await tap('[data-act=atdoc][data-arg=tl]'); await P.shot('x-atlas-doc.png');
  console.log('LOGS', JSON.stringify(P.logs));
  // landscape
  await P.size(1024, 768);
  for (const d of ['atlas', 'dock', 'ring', 'sequence', 'bare']) { await P.ev(`location.hash='${d}'`); await sleep(400); await P.ev('__T.S.ui.atlas && (__T.S.ui.atlas.drawer=false); __T.render()'); await sleep(200); console.log('L', d, JSON.stringify(await P.overflow())); await P.shot(`l-${d}.png`); }
  console.log('LOGS2', JSON.stringify(P.logs));
} finally { P.close(); }
