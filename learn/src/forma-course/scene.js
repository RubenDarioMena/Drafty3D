// The scene a lesson starts from, as a Forma document (see learn/src/forma/engine.js normalizeDocument).
//
// Scene lessons (Levels 1, 2 and 5) record the Outliner state: names, collections, transforms and
// visibility. Each object's mesh comes from the first Edit Mode cage Blender recorded for it, which
// keeps Blender's exact topology and element order, when that cage is still the starting mesh;
// otherwise from the polygons rebuilt out of the starting glb. Modifier lessons start from the
// seeds in seeds.js; Sculpt lessons from their glb.

import { fromEdit, toEdit } from '../mesh.js';
import { FormaEngine } from '../forma/index.js';
import { polygonsFromTriangles } from './rebuild.js';
import { modifierSeeds } from './seeds.js';

const RAD = Math.PI / 180;

/** Blender's object matrix pieces: rotation R = Rz·Ry·Rx (Euler XYZ, degrees). */
function rotationMatrix([x, y, z]) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * RAD), Math.sin(x * RAD), Math.cos(y * RAD), Math.sin(y * RAD), Math.cos(z * RAD), Math.sin(z * RAD)];
  return [
    [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz],
    [cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz],
    [-sy, sx * cy, cx * cy],
  ];
}

/** World point of a local one for an object { location, rotation (degrees), scale }. */
export function toWorld(point, { location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] }) {
  const r = rotationMatrix(rotation);
  const s = point.map((v, i) => v * scale[i]);
  return r.map((row, i) => row[0] * s[0] + row[1] * s[1] + row[2] * s[2] + location[i]);
}

/** Local point of a world one (the inverse of toWorld). */
export function toLocal(point, { location = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] }) {
  const r = rotationMatrix(rotation);
  const d = point.map((v, i) => v - location[i]);
  return [0, 1, 2].map(i => (r[0][i] * d[0] + r[1][i] * d[1] + r[2][i] * d[2]) / (scale[i] || 1));
}

/** Every recorded Edit Mode cage in lesson order: { index (-1 = initial), edit, state }. */
export function editSnapshots(timeline) {
  const list = [];
  if (timeline.initial?.edit) list.push({ index: -1, edit: timeline.initial.edit, state: timeline.initial });
  timeline.steps.forEach((step, index) => { if (step.edit) list.push({ index, edit: step.edit, state: step.after }); });
  return list;
}

const nearest = (point, points) => {
  let best = null, distance = Infinity;
  for (const candidate of points) {
    const d = Math.hypot(point[0] - candidate[0], point[1] - candidate[1], point[2] - candidate[2]);
    if (d < distance) { distance = d; best = candidate; }
  }
  return { point: best, distance };
};

/**
 * The starting mesh of a scene object as { verts, edges, faces } in local coordinates, and where it
 * came from ('edit' or 'glb').
 */
export function startingMesh(timeline, object, triangles) {
  const rebuilt = triangles?.length ? polygonsFromTriangles(triangles) : null;
  const first = editSnapshots(timeline).find(({ edit }) => edit?.object === object.name);
  if (first) {
    const at = first.state?.scene?.objects?.find(candidate => candidate.name === object.name) ?? object;
    const local = first.edit.verts.map(point => toLocal(point, at));
    const tolerance = 2e-4 / Math.min(...(at.scale ?? [1, 1, 1]).map(Math.abs).filter(Boolean), 1);
    // The cage is the starting mesh only if nothing reshaped it before Edit Mode opened.
    const same = !rebuilt || (rebuilt.verts.length === local.length
      && local.every(point => nearest(point, rebuilt.verts).distance < tolerance));
    if (same) {
      const verts = rebuilt ? local.map(point => [...nearest(point, rebuilt.verts).point]) : local;
      // Blender keeps a mesh's selection while in Object Mode and shows it again on entering
      // Edit Mode; the selection recorded when the cage first appears is that stored one.
      const opening = first.index < 0 ? timeline.initial : timeline.steps[first.index];
      const selection = first.index < 0 ? timeline.initial?.selection
        : opening?.action === 'set_mode' && opening.value === 'EDIT' ? opening.after?.selection : null;
      return { verts, edges: first.edit.edges, faces: first.edit.faces, source: 'edit', selection: selection ?? null };
    }
  }
  if (!rebuilt) return null;
  return { ...rebuilt, edges: [], source: 'glb' };
}

/** A Forma edit mesh from { verts, edges, faces } (edges listed first keep Blender's edge order). */
export function editMesh({ verts, edges = [], faces }, selection = null) {
  const mesh = fromEdit({ verts, edges, faces });
  const edit = toEdit(mesh);
  if (selection) {
    edit.selection = {
      verts: [...(selection.verts ?? [])],
      edges: [...(selection.edges ?? [])],
      faces: [...(selection.faces ?? [])],
    };
  }
  return edit;
}

const sceneObject = (object, mesh, extra = {}) => ({
  name: object.name,
  collections: [object.collection ?? null],
  location: [...(object.location ?? [0, 0, 0])],
  rotation: [...(object.rotation ?? [0, 0, 0])],
  scale: [...(object.scale ?? [1, 1, 1])],
  hidden: Boolean(object.hidden),
  mesh,
  ...extra,
});

/** Blender's "Shade Auto Smooth" look on seeds that have it, applied by the engine itself. */
function smoothByAngle(document, angles) {
  if (!angles.size) return document;
  const engine = new FormaEngine(document, { historyLimit: 0 });
  for (const [name, degrees] of angles) {
    engine.execute('object.select_set', { name });
    engine.execute('object.shade_smooth_by_angle', { angle: degrees * RAD });
  }
  const smoothed = structuredClone(engine.document);
  return { ...document, objects: document.objects.map(object => ({ ...object, mesh: smoothed.objects.find(o => o.name === object.name).mesh })) };
}

/**
 * The lesson's starting scene as a Forma document.
 * @param {object} timeline - a lesson timeline.json
 * @param {Map<string, number[][][]>} triangles - object name → local triangles from the lesson's starting glb
 * @returns {{ document: object, sources: Record<string, string>, missing: string[] }}
 */
export function lessonDocument(timeline, triangles = new Map()) {
  const initial = timeline.initial ?? {};
  const sources = {};
  const missing = [];
  if (timeline.module === 'modifiers') {
    const seeds = modifierSeeds(timeline) ?? [];
    const angles = new Map();
    const objects = seeds.map(seed => {
      sources[seed.name] = 'seed';
      if (seed.smoothAngle) angles.set(seed.name, seed.smoothAngle);
      const extra = {};
      if (seed.display) extra.display = seed.display;
      if (seed.spline) extra.spline = seed.spline;
      return sceneObject({ name: seed.name, location: seed.location, rotation: seed.rotation }, editMesh(seed.mesh), extra);
    });
    const document = { objects, collections: [], active: timeline.object, selected: [timeline.object], mode: 'OBJECT', selectMode: 'VERT' };
    return { document: smoothByAngle(document, angles), sources, missing };
  }
  if (initial.scene) {
    const { scene } = initial;
    const active = scene.active;
    const objects = [];
    for (const object of scene.objects) {
      const mesh = startingMesh(timeline, object, triangles.get(object.name));
      if (!mesh) { missing.push(object.name); continue; }
      sources[object.name] = mesh.source;
      objects.push(sceneObject(object, editMesh(mesh, mesh.selection)));
    }
    return {
      document: {
        objects,
        collections: scene.collections.map(({ name, parent, hidden }) => ({ name, parent: parent ?? null, hidden: Boolean(hidden) })),
        active: active ?? null,
        selected: [...(scene.selected ?? [])],
        mode: initial.mode === 'EDIT' ? 'EDIT' : 'OBJECT',
        selectMode: (Array.isArray(initial.selectMode) ? initial.selectMode[0] : initial.selectMode) ?? 'VERT',
      },
      sources,
      missing,
    };
  }
  // Sculpt lessons: one object, its starting surface from the glb.
  const name = timeline.object;
  const found = triangles.get(name) ?? [...triangles.values()][0];
  if (!found) return { document: { objects: [], collections: [] }, sources, missing: [name] };
  sources[name] = 'glb';
  const rebuilt = polygonsFromTriangles(found);
  return {
    document: { objects: [sceneObject({ name }, editMesh({ ...rebuilt, edges: [] }))], collections: [], active: name, selected: [name], mode: 'OBJECT', selectMode: 'VERT' },
    sources,
    missing,
  };
}
