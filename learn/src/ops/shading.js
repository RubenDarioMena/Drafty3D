import { Mesh, cornerNormals, setCustomNormals } from '../mesh.js';
import { cornerAngle, faceNormal } from './geometry.js';

const copy = mesh => Object.assign(new Mesh(), structuredClone(mesh));
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const unit = vector => {
  const length = Math.hypot(...vector);
  return length > 1e-20 ? vector.map(value => value / length) : [0, 0, 0];
};

function area(mesh, face) {
  const cycle = mesh.faces.get(face), origin = mesh.verts.get(cycle[0]);
  let sum = [0, 0, 0];
  for (let i = 1; i + 1 < cycle.length; i++) {
    const a = mesh.verts.get(cycle[i]).map((value, axis) => value - origin[axis]);
    const b = mesh.verts.get(cycle[i + 1]).map((value, axis) => value - origin[axis]);
    sum = [sum[0] + a[1] * b[2] - a[2] * b[1], sum[1] + a[2] * b[0] - a[0] * b[2],
      sum[2] + a[0] * b[1] - a[1] * b[0]];
  }
  return Math.hypot(...sum) / 2;
}

function fanFaces(mesh, face, vertex, keepSharp = true) {
  const fan = new Set([face]), pending = [face];
  while (pending.length) {
    const current = pending.pop(), cycle = mesh.faces.get(current);
    for (let i = 0; i < cycle.length; i++) {
      if (cycle[i] !== vertex) continue;
      for (const edge of [mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]),
        mesh.edgeBetween(cycle[(i + cycle.length - 1) % cycle.length], vertex)]) {
        if (edge === undefined || (keepSharp && mesh.sharpEdges?.has(edge))) continue;
        const around = [...(mesh.facesOfEdge(edge) ?? [])];
        if (around.length !== 2) continue;
        for (const other of around) {
          if (other === current || fan.has(other) || !mesh.smoothFaces?.has(other) ||
              !mesh.faces.get(other).includes(vertex)) continue;
          fan.add(other); pending.push(other);
        }
      }
    }
  }
  return fan;
}

export function shadeSmooth(baseMesh) {
  const mesh = copy(baseMesh);
  for (const face of mesh.faces.keys()) mesh.smoothFaces.add(face);
  return mesh;
}

export function shadeFlat(baseMesh) {
  const mesh = copy(baseMesh);
  mesh.smoothFaces.clear();
  return mesh;
}

export function shadeSmoothByAngle(baseMesh, { angle = Math.PI / 6, keep_sharp_edges = true,
  keepSharpEdges = keep_sharp_edges } = {}) {
  if (!Number.isFinite(angle) || angle < 0 || angle > Math.PI || typeof keepSharpEdges !== 'boolean') {
    throw new RangeError('Invalid Shade Smooth by Angle settings');
  }
  const mesh = shadeSmooth(baseMesh);
  const retained = keepSharpEdges ? new Set(mesh.sharpEdges) : new Set();
  mesh.sharpEdges = retained;
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const [a, b] = [...faces];
    if (Math.acos(Math.max(-1, Math.min(1, dot(faceNormal(mesh, a), faceNormal(mesh, b))))) > angle) {
      mesh.sharpEdges.add(edge);
    }
  }
  return mesh;
}

export function shadeSelectedFaces(baseMesh, smooth) {
  const mesh = copy(baseMesh);
  for (const face of mesh.selection.faces) {
    if (!mesh.faces.has(face)) throw new RangeError('Unknown selected face');
    if (smooth) mesh.smoothFaces.add(face);
    else mesh.smoothFaces.delete(face);
  }
  return mesh;
}

export function setNormalsFromFaces(baseMesh) {
  return averageNormals(baseMesh, { average_type: 'CUSTOM_NORMAL' });
}

export function clearCustomSplitNormals(baseMesh) {
  const mesh = copy(baseMesh);
  mesh.customNormals.clear();
  return mesh;
}

export function averageNormals(baseMesh, { average_type = 'CUSTOM_NORMAL', weight = 50, threshold = 0.01,
  keep_sharp = true } = {}) {
  const mesh = copy(baseMesh);
  if (!['CUSTOM_NORMAL', 'FACE_AREA', 'CORNER_ANGLE'].includes(average_type) ||
      !Number.isFinite(weight) || weight < 1 || weight > 100 || !Number.isFinite(threshold) || threshold < 0 || threshold > 10) {
    throw new RangeError('Invalid Average Normals settings');
  }
  const selected = new Set(mesh.selection.faces);
  const mode = average_type === 'FACE_AREA' ? 'FACE_AREA' :
    average_type === 'CORNER_ANGLE' ? 'CORNER_ANGLE' : 'CUSTOM_NORMAL';
  const areas = new Map([...selected].map(face => [face, area(mesh, face)]));
  const exponent = weight / 50;
  const custom = new Map();
  for (const face of selected) {
    const cycle = mesh.faces.get(face);
    custom.set(face, cycle.map(vertex => {
      const sum = [0, 0, 0];
      const influences = [];
      for (const adjacent of selected) {
        const adjacentCycle = mesh.faces.get(adjacent);
        if (!adjacentCycle.includes(vertex)) continue;
        const angle = cornerAngle(mesh, adjacent, vertex);
        const contribution = mode === 'FACE_AREA' ? areas.get(adjacent) :
          mode === 'CORNER_ANGLE' ? angle : 1;
        influences.push([adjacent, contribution]);
      }
      for (const [adjacent, rawWeight] of influences) {
        const contribution = Math.max(rawWeight, 1e-30) ** exponent;
        faceNormal(mesh, adjacent).forEach((value, axis) => { sum[axis] += value * contribution; });
      }
      return unit(sum);
    }));
  }
  setCustomNormals(mesh, custom);
  return mesh;
}

export function evaluateWeightedNormals(baseMesh, { mode = 'FACE_AREA', weight = 50, thresh = 0.01,
  keep_sharp = false, use_face_influence = false } = {}, _frame, context = {}) {
  if (!['FACE_AREA', 'CORNER_ANGLE', 'FACE_AREA_WITH_ANGLE'].includes(mode) ||
      !Number.isFinite(weight) || weight < 1 || weight > 100 || !Number.isFinite(thresh) || thresh < 0 ||
      thresh > 10 ||
      typeof keep_sharp !== 'boolean' || typeof use_face_influence !== 'boolean') {
    throw new RangeError('Invalid Weighted Normal settings');
  }
  if (!baseMesh.smoothFaces.size) return context.consumeBase ? baseMesh : copy(baseMesh);
  const mesh = copy(baseMesh);
  const exponent = weight / 50;
  const areas = new Map([...mesh.faces.keys()].map(face => [face, area(mesh, face)]));
  const custom = new Map();
  for (const face of mesh.faces.keys()) {
    const cycle = mesh.faces.get(face);
    if (!mesh.smoothFaces.has(face)) continue;
    custom.set(face, cycle.map((vertex, corner) => {
      const fan = fanFaces(mesh, face, vertex, keep_sharp);
      const sum = [0, 0, 0];
      const influences = [];
      for (const adjacent of fan) {
        const adjacentCycle = mesh.faces.get(adjacent);
        const angle = cornerAngle(mesh, adjacent, vertex);
        const faceArea = areas.get(adjacent);
        const basis = mode === 'CORNER_ANGLE' ? angle : mode === 'FACE_AREA_WITH_ANGLE' ? faceArea * angle : faceArea;
        influences.push([adjacent, basis]);
      }
      for (const [adjacent, basis] of influences) {
        const influence = Math.max(basis, 1e-30) ** exponent;
        faceNormal(mesh, adjacent).forEach((value, axis) => { sum[axis] += value * influence; });
      }
      return unit(sum);
    }));
  }
  setCustomNormals(mesh, custom);
  return mesh;
}

export function objectShadeAutoSmooth(stack, settings = {}) {
  return stack.add('SMOOTH_BY_ANGLE', { angle: settings.angle ?? Math.PI / 6,
    keep_sharp_edges: settings.keep_sharp_edges ?? true });
}

// Blender operator-ID dispatch. object.shade_auto_smooth receives a modifier
// stack because Blender 5.3 implements it by adding Smooth by Angle.
export function shadingOperator(target, operator, settings = {}) {
  switch (operator) {
    case 'object.shade_smooth': return shadeSmooth(target);
    case 'object.shade_flat': return shadeFlat(target);
    case 'object.shade_smooth_by_angle': return shadeSmoothByAngle(target, settings);
    case 'object.shade_auto_smooth': return objectShadeAutoSmooth(target, settings);
    case 'mesh.faces_shade_smooth': return shadeSelectedFaces(target, true);
    case 'mesh.faces_shade_flat': return shadeSelectedFaces(target, false);
    case 'mesh.set_normals_from_faces': return setNormalsFromFaces(target);
    case 'mesh.average_normals': return averageNormals(target, settings);
    case 'mesh.customdata_custom_splitnormals_clear': return clearCustomSplitNormals(target);
    default: throw new RangeError('Unknown shading operator: ' + operator);
  }
}

export { cornerNormals };
