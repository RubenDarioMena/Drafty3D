// How far the engine is from a state: what Blender recorded after a lesson step, or another
// engine (the reference replay a Your turn lesson is checked against).
//
// Every function returns a list of readable differences; an empty list means "the same".

import { toWorld } from './scene.js';

const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const vecClose = (a = [], b = [], tolerance) => a.length === b.length && a.every((v, i) => close(v, b[i], tolerance));
/** Rotations in degrees, compared on the circle. */
const angleClose = (a = [], b = [], tolerance) => a.every((v, i) => {
  const d = ((v - b[i]) % 360 + 540) % 360 - 180;
  return Math.abs(d) <= tolerance;
});
const sameSet = (a = [], b = []) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/** World-space vertices of one engine object's evaluated mesh (modifiers included). */
export function evaluatedWorld(engine, name) {
  if (!engine.document.objects.some(o => o.name === name)) return [];
  const { positions } = engine.evaluatedMesh(name);
  const points = [];
  for (let i = 0; i < positions.length; i += 3) points.push([positions[i], positions[i + 1], positions[i + 2]]);
  return points;
}

/** Grid hash for nearest-point queries on a few thousand points. */
function grid(points, cell) {
  const map = new Map();
  const at = p => p.map(v => Math.floor(v / cell));
  for (const p of points) {
    const k = at(p).join(',');
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(p);
  }
  return {
    nearest(p) {
      const [x, y, z] = at(p);
      let best = Infinity;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const q of map.get(`${x + dx},${y + dy},${z + dz}`) ?? []) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
      }
      return best;
    },
  };
}

/**
 * The largest distance from any point of either set to the other set (vertex Hausdorff
 * distance), capped at `cell` (Infinity when a point has no neighbour that close).
 */
export function pointSetDistance(a, b, cell = 0.05) {
  if (!a.length || !b.length) return a.length === b.length ? 0 : Infinity;
  const ga = grid(a, cell), gb = grid(b, cell);
  let worst = 0;
  for (const p of a) worst = Math.max(worst, gb.nearest(p));
  for (const p of b) worst = Math.max(worst, ga.nearest(p));
  return worst;
}

/** Differences between the engine and the Object Mode state Blender recorded. */
export function sceneDifferences(engine, state, { tolerance = 1e-3, angle = 0.05 } = {}) {
  const out = [];
  if (!state?.scene) return out;
  const snap = engine.snapshot();
  const objects = engine.document.objects;
  const names = objects.map(o => o.name);
  const recorded = state.scene.objects ?? [];
  if (!sameSet(names, recorded.map(o => o.name))) out.push(`objects ${JSON.stringify(names)} ≠ ${JSON.stringify(recorded.map(o => o.name))}`);
  for (const want of recorded) {
    const have = objects.find(o => o.name === want.name);
    if (!have) continue;
    if (!vecClose(have.location, want.location, tolerance)) out.push(`${want.name}.location ${JSON.stringify(have.location)} ≠ ${JSON.stringify(want.location)}`);
    if (!angleClose(have.rotation, want.rotation, angle)) out.push(`${want.name}.rotation ${JSON.stringify(have.rotation)} ≠ ${JSON.stringify(want.rotation)}`);
    if (!vecClose(have.scale, want.scale, tolerance)) out.push(`${want.name}.scale ${JSON.stringify(have.scale)} ≠ ${JSON.stringify(want.scale)}`);
    if (Boolean(have.hidden) !== Boolean(want.hidden)) out.push(`${want.name}.hidden ${Boolean(have.hidden)} ≠ ${Boolean(want.hidden)}`);
    const collection = have.collections?.find(Boolean) ?? null;
    if ((collection ?? null) !== (want.collection ?? null)) out.push(`${want.name}.collection ${collection} ≠ ${want.collection}`);
  }
  for (const want of state.scene.collections ?? []) {
    const have = engine.document.collections?.find(c => c.name === want.name);
    if (!have) out.push(`collection ${want.name} missing`);
    else if (Boolean(have.hidden) !== Boolean(want.hidden)) out.push(`collection ${want.name}.hidden ${Boolean(have.hidden)} ≠ ${Boolean(want.hidden)}`);
  }
  if ((snap.active ?? null) !== (state.scene.active ?? null)) out.push(`active ${snap.active} ≠ ${state.scene.active}`);
  if (!sameSet(snap.selected ?? [], state.scene.selected ?? [])) out.push(`selected ${JSON.stringify(snap.selected)} ≠ ${JSON.stringify(state.scene.selected)}`);
  const mode = state.mode === 'SCULPT' ? 'OBJECT' : state.mode;
  if (mode && snap.mode !== mode) out.push(`mode ${snap.mode} ≠ ${mode}`);
  if (state.mode === 'EDIT' && state.selectMode?.[0] && snap.selectMode !== state.selectMode[0]) out.push(`selectMode ${snap.selectMode} ≠ ${state.selectMode[0]}`);
  return out;
}

/** Differences between the engine's Edit Mode cage and one Blender recorded (world space). */
export function cageDifferences(engine, cage, state, { tolerance = 1e-3 } = {}) {
  const out = [];
  const object = engine.document.objects.find(o => o.name === cage.object);
  if (!object) return [`no object ${cage.object}`];
  const transform = { location: object.location, rotation: object.rotation, scale: object.scale };
  const mesh = object.mesh;
  const world = mesh.verts.map(v => toWorld(v, transform));
  if (mesh.verts.length !== cage.verts.length) out.push(`${cage.object}: ${mesh.verts.length} verts ≠ ${cage.verts.length}`);
  if (mesh.edges.length !== cage.edges.length) out.push(`${cage.object}: ${mesh.edges.length} edges ≠ ${cage.edges.length}`);
  if (mesh.faces.length !== cage.faces.length) out.push(`${cage.object}: ${mesh.faces.length} faces ≠ ${cage.faces.length}`);
  const d = pointSetDistance(world, cage.verts, 0.05);
  if (d > tolerance) out.push(`${cage.object}: vertices differ by ${Number.isFinite(d) ? d.toFixed(4) : '> 0.05'}`);
  const selection = state?.selection;
  if (selection && state.mode === 'EDIT') {
    const want = selection.verts.map(i => cage.verts[i]);
    const have = (mesh.selection?.verts ?? []).map(i => world[i]);
    if (want.length !== have.length) out.push(`${cage.object}: ${have.length} selected verts ≠ ${want.length}`);
    else if (pointSetDistance(have, want, 0.05) > tolerance) out.push(`${cage.object}: selected verts differ`);
  }
  return out;
}

/** Differences between two engines on what a lesson step can change (Your turn vs reference). */
export function engineDifferences(engine, reference, { tolerance = 1e-3, angle = 0.05, mesh = true } = {}) {
  const a = engine.snapshot(), b = reference.snapshot();
  const out = [];
  if (a.mode !== b.mode) out.push(`mode ${a.mode} → ${b.mode}`);
  if (b.mode === 'EDIT' && a.selectMode !== b.selectMode) out.push(`selectMode ${a.selectMode} → ${b.selectMode}`);
  if ((a.active ?? null) !== (b.active ?? null)) out.push(`active ${a.active} → ${b.active}`);
  if (!sameSet(a.selected, b.selected)) out.push(`selected ${a.selected.join(', ')} → ${b.selected.join(', ')}`);
  const mine = engine.document.objects, theirs = reference.document.objects;
  if (!sameSet(mine.map(o => o.name), theirs.map(o => o.name))) out.push(`objects ${mine.map(o => o.name).join(', ')} → ${theirs.map(o => o.name).join(', ')}`);
  for (const want of theirs) {
    const have = mine.find(o => o.name === want.name);
    if (!have) continue;
    if (!vecClose(have.location, want.location, tolerance)) out.push(`${want.name} location`);
    if (!angleClose(have.rotation, want.rotation, angle)) out.push(`${want.name} rotation`);
    if (!vecClose(have.scale, want.scale, tolerance)) out.push(`${want.name} scale`);
    if (Boolean(have.hidden) !== Boolean(want.hidden)) out.push(`${want.name} hidden`);
    const stackA = (have.modifiers ?? []).map(m => m.type).join(','), stackB = (want.modifiers ?? []).map(m => m.type).join(',');
    if (stackA !== stackB) out.push(`${want.name} modifiers ${stackA || '—'} → ${stackB || '—'}`);
    else (want.modifiers ?? []).forEach((m, i) => {
      const n = have.modifiers[i];
      if (Boolean(n.show_viewport ?? true) !== Boolean(m.show_viewport ?? true)) out.push(`${want.name} ${m.type} visibility`);
      for (const [key, value] of Object.entries(m)) {
        if (['name', 'type', 'show_viewport'].includes(key)) continue;
        const other = n[key];
        const same = typeof value === 'number' ? typeof other === 'number' && close(other, value, tolerance)
          : JSON.stringify(other) === JSON.stringify(value);
        if (!same) out.push(`${want.name} ${m.type}.${key} ${JSON.stringify(other)} → ${JSON.stringify(value)}`);
      }
    });
    if (mesh) {
      const wa = have.mesh.verts.map(v => toWorld(v, have)), wb = want.mesh.verts.map(v => toWorld(v, want));
      if (have.mesh.faces.length !== want.mesh.faces.length || have.mesh.verts.length !== want.mesh.verts.length
        || pointSetDistance(wa, wb, 0.05) > tolerance) out.push(`${want.name} mesh`);
      if (b.mode === 'EDIT' && want.name === b.active) {
        const sa = (have.mesh.selection?.verts ?? []).map(i => wa[i]), sb = (want.mesh.selection?.verts ?? []).map(i => wb[i]);
        if (sa.length !== sb.length || pointSetDistance(sa, sb, 0.05) > tolerance) out.push(`${want.name} selection`);
      }
    }
  }
  const ca = engine.document.collections ?? [], cb = reference.document.collections ?? [];
  for (const want of cb) {
    const have = ca.find(c => c.name === want.name);
    if (!have || Boolean(have.hidden) !== Boolean(want.hidden)) out.push(`collection ${want.name}`);
  }
  return out;
}
