import { launch, sleep } from './cdp.mjs';
const P = await launch(); const FILE = 'file://' + encodeURI(process.argv[2]);
const pre = { dock: ['[data-act=sketch][data-arg=XY]'], ring: ['EMPTY', '[data-act=rgdo][data-arg="sk:XY"]'], sequence: ['[data-act=sqnext]', '[data-act=sqdo][data-arg="sk:XY"]'], bare: ['[data-act=brpal]', '[data-act=brdo][data-arg="sk:XY"]'], atlas: ['[data-act=sketch][data-arg=XY]'] };
try { await P.size(390, 844); await P.go(FILE + '#dock'); await sleep(400);
for (const d of Object.keys(pre)) {
  await P.ev(`location.hash='${d}'`); await sleep(300); await P.ev(`document.querySelector('[data-act=hzflow]').click()`); await P.ev(`document.querySelector('[data-act=flowstart]').click()`); await sleep(300);
  for (const s of pre[d]) { if (s === 'EMPTY') { const b = await P.ev('(()=>{const r=__T.vp();return [r.left+r.width*0.86,r.top+r.height*0.2]})()'); await P.touch(b[0], b[1]); } else await P.tap(s); }
  await sleep(450); await P.shot(`k-${d}-a.png`);
  const a = await P.world([-27, -17, 0]), b = await P.world([28, 18, 0]); await P.drag(a[0], a[1], b[0], b[1]); await sleep(200); await P.shot(`k-${d}-b.png`);
  for (const ch of '60') await P.tap(`[data-act=kp][data-arg="${ch}"]`); await P.tap('[data-act=kp][data-arg="ok"]'); await P.tap('[data-act=kp][data-arg="cancel"]'); await sleep(150); await P.shot(`k-${d}-c.png`);
}
console.log(P.logs);
} finally { P.close(); }
