import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FormaEngine } from '../learn/src/forma/index.js';

// The per-modifier evaluation cache must give the same display output as a fresh engine
// after any sequence of property edits and visibility toggles (including in-place SMOOTH).
function grid(n) {
  const verts = [], faces = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) verts.push([x / n, y / n, Math.sin(x * 0.7) * Math.cos(y * 0.4) * 0.1]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; faces.push([a, a + 1, a + n + 2, a + n + 1]); }
  return { verts, faces, selection: { verts: [], edges: [], faces: [] } };
}
const modifiers = () => [
  { type: 'WAVE', name: 'Wave', height: 0.05, show_viewport: true },
  { type: 'SMOOTH', name: 'Sm', factor: 0.3, iterations: 2, show_viewport: true },
  { type: 'TRIANGULATE', name: 'Tri', quad_method: 'BEAUTY', ngon_method: 'BEAUTY', show_viewport: true },
  { type: 'SMOOTH', name: 'Sm2', factor: 0.2, iterations: 1, show_viewport: true },
  { type: 'SOLIDIFY', name: 'Shell', thickness: 0.02, offset: -1, show_viewport: true },
];
const engine = () => new FormaEngine({ objects: [{ name: 'G', mesh: grid(12), modifiers: modifiers(),
  collections: ['Main'], location: [0, 0, 0] }], collections: [{ name: 'Main' }], active: 'G', selected: ['G'] });
const digest = e => createHash('sha256').update(JSON.stringify(e.meshes(),
  (key, value) => ArrayBuffer.isView(value) ? Array.from(value) : key === 'material' ? undefined : value)).digest('hex');
const set = (e, [modifier, property, value]) => e.execute('object.modifier_set_property', { modifier, property, value });

test('modifier evaluation cache matches a fresh engine after edits and toggles', () => {
  const steps = [['Sm', 'factor', 0.6], ['Sm2', 'iterations', 3], ['Wave', 'height', 0.2],
    ['Sm', 'factor', 0.3], ['Sm2', 'iterations', 1], ['Wave', 'height', 0.05]];
  const cached = engine();
  const initial = digest(cached);
  steps.forEach((step, index) => {
    set(cached, step);
    const fresh = engine();
    for (const previous of steps.slice(0, index + 1)) set(fresh, previous);
    assert.equal(digest(cached), digest(fresh), `after step ${index}`);
  });
  cached.execute('object.modifier_toggle', { modifier: 'Sm', show_viewport: false });
  cached.meshes();
  cached.execute('object.modifier_toggle', { modifier: 'Sm', show_viewport: true });
  assert.equal(digest(cached), initial);
});
