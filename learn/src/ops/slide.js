import { Mesh } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

// Resolve the side selected by Blender's slide_origdata setup. The default
// side follows a radial face whose loop traverses the stored edge backwards;
// flipping selects the face on the other side.
function sideTargets(mesh, edgeId, flipped = false) {
  const [a, b] = mesh.edges.get(edgeId);
  for (const face of mesh.facesOfEdge(edgeId) ?? []) {
    const cycle = mesh.faces.get(face);
    const index = cycle.findIndex((v, i) => v === a && cycle[(i + 1) % cycle.length] === b);
    const reverse = index < 0;
    if (reverse !== !flipped) continue;
    let edgeIndex = index;
    if (reverse) edgeIndex = cycle.findIndex((v, i) => v === b && cycle[(i + 1) % cycle.length] === a);
    if (edgeIndex < 0) continue;
    const next = (edgeIndex + 1) % cycle.length;
    const prev = (edgeIndex + cycle.length - 1) % cycle.length;
    if (reverse) {
      // Loop direction is b -> a: the face-side vertices are next(a) and prev(b).
      return new Map([[a, cycle[(edgeIndex + 2) % cycle.length]], [b, cycle[prev]]]);
    }
    // Loop direction is a -> b: invert the chosen side for flipped mode.
    return new Map([[a, cycle[prev]], [b, cycle[(edgeIndex + 2) % cycle.length]]]);
  }
  return null;
}

function moveToward(mesh, start, target, factor) {
  const from = mesh.verts.get(start), to = mesh.verts.get(target);
  if (!to) return;
  mesh.verts.set(start, new Float64Array(from.map((value, axis) => value + (to[axis] - value) * factor)));
}

// Slide a selected edge loop toward one of its adjacent edge loops. Face
// winding supplies Blender's default side, and `flipped` swaps that choice.
export function edgeSlide(baseMesh, { factor, even = false, flipped = false } = {}) {
  if (!Number.isFinite(factor)) throw new RangeError('Invalid slide factor');
  const mesh = copy(baseMesh);
  const targets = new Map();
  for (const edge of mesh.selection.edges) {
    if (!mesh.edges.has(edge)) throw new RangeError('Unknown selected edge');
    const side = sideTargets(mesh, edge, flipped);
    if (!side) continue;
    for (const [vert, target] of side) if (!targets.has(vert)) targets.set(vert, target);
  }
  for (const [vert, target] of targets) moveToward(mesh, vert, target, factor);
  return mesh;
}

// A vertex slide starts from the first edge in the vertex's radial order and
// applies the same side rule used by edge slide. This is the no-mouse default.
export function vertSlide(baseMesh, { factor } = {}) {
  if (!Number.isFinite(factor)) throw new RangeError('Invalid slide factor');
  const mesh = copy(baseMesh);
  for (const vert of mesh.selection.verts) {
    const firstEdge = mesh.vertexEdges.get(vert)?.values().next().value;
    if (firstEdge === undefined) continue;
    const side = sideTargets(mesh, firstEdge, false);
    const target = side?.get(vert);
    if (target !== undefined) moveToward(mesh, vert, target, factor);
  }
  return mesh;
}
