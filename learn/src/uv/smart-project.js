import { packIslands } from './pack.js';

const MARGIN_METHODS = new Set(['SCALED', 'ADD', 'FRACTION']);

function activeLayer(mesh) {
  const name = mesh.activeUVLayer;
  let layer = name ? mesh.uvLayers?.get(name) : null;
  if (!layer) {
    if (!mesh.uvLayers) mesh.uvLayers = new Map();
    mesh.activeUVLayer = name ?? 'UVMap';
    layer = mesh.uvLayers.get(mesh.activeUVLayer);
    if (!layer) mesh.uvLayers.set(mesh.activeUVLayer, layer = new Map());
  }
  return layer;
}

function faceNormal(mesh, face) {
  const sum = [0, 0, 0];
  for (let i = 0; i < face.length; i++) {
    const a = mesh.verts.get(face[i]), b = mesh.verts.get(face[(i + 1) % face.length]);
    sum[0] += (a[1] - b[1]) * (a[2] + b[2]);
    sum[1] += (a[2] - b[2]) * (a[0] + b[0]);
    sum[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const length = Math.hypot(...sum);
  return { normal: length > 1e-20 ? sum.map(value => value / length) : [0, 0, 1], area: length / 2 };
}

function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

function normalized(vector) {
  const length = Math.hypot(...vector);
  return length > 1e-20 ? vector.map(value => value / length) : [0, 0, 1];
}

function axisFor(faces, normals, weight) {
  const sum = [0, 0, 0];
  for (const id of faces) {
    const { normal, area } = normals.get(id);
    const influence = 1 + weight * (area - 1);
    sum[0] += normal[0] * influence;
    sum[1] += normal[1] * influence;
    sum[2] += normal[2] * influence;
  }
  return normalized(sum);
}

function faceGroups(mesh, normals, angleLimit, areaWeight) {
  const faces = [...mesh.faces.keys()];
  const remaining = new Set(faces);
  const axes = [];
  const coneCosine = Math.cos(angleLimit / 2);
  const coverageCosine = Math.cos(angleLimit);

  while (remaining.size) {
    let seed;
    if (!axes.length) {
      // Blender starts with the largest face, then uses farthest-point sampling.
      seed = [...remaining].sort((a, b) => normals.get(b).area - normals.get(a).area || a - b)[0];
    } else {
      let leastCovered = null;
      for (const id of remaining) {
        let similarity = -Infinity;
        for (const axis of axes) similarity = Math.max(similarity, dot(normals.get(id).normal, axis));
        const area = normals.get(id).area;
        if (!leastCovered || similarity < leastCovered.similarity - 1e-12 ||
            Math.abs(similarity - leastCovered.similarity) <= 1e-12 &&
              (area > leastCovered.area + 1e-12 ||
                Math.abs(area - leastCovered.area) <= 1e-12 && id < leastCovered.id)) {
          leastCovered = { id, similarity, area };
        }
      }
      if (!leastCovered || leastCovered.similarity >= coverageCosine - 1e-12) break;
      seed = leastCovered.id;
    }

    // Build a projection vector from the seed's half-angle normal cone. This
    // may include faces already covered by another cone; final assignment is
    // made against all of the resulting vectors below.
    const seedNormal = normals.get(seed).normal;
    const cone = faces.filter(id => dot(seedNormal, normals.get(id).normal) >= coneCosine - 1e-12);
    axes.push(axisFor(cone, normals, areaWeight));
    for (const id of cone) remaining.delete(id);
  }

  const groups = axes.map(() => []);
  for (const id of faces) {
    const normal = normals.get(id).normal;
    let bestAxis = 0, bestSimilarity = -Infinity;
    for (let index = 0; index < axes.length; index++) {
      const similarity = dot(normal, axes[index]);
      if (similarity > bestSimilarity + 1e-12) {
        bestAxis = index;
        bestSimilarity = similarity;
      }
    }
    groups[bestAxis].push(id);
  }
  return groups.flatMap((faces, index) => faces.length ? [{ faces, axis: axes[index] }] : []);
}

function projectionBasis(axis) {
  const reference = Math.abs(axis[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
  const u = normalized([
    reference[1] * axis[2] - reference[2] * axis[1],
    reference[2] * axis[0] - reference[0] * axis[2],
    reference[0] * axis[1] - reference[1] * axis[0],
  ]);
  const v = [
    axis[1] * u[2] - axis[2] * u[1],
    axis[2] * u[0] - axis[0] * u[2],
    axis[0] * u[1] - axis[1] * u[0],
  ];
  return [u, v];
}

function normalizeOptions(options) {
  const angleLimit = Number(options.angle_limit ?? options.angleLimit ?? (66 * Math.PI / 180));
  if (!Number.isFinite(angleLimit) || angleLimit < 0 || angleLimit > Math.PI / 2) {
    throw new RangeError('Smart Project angle_limit must be between 0 and pi/2 radians');
  }
  const margin = Number(options.island_margin ?? options.islandMargin ?? 0);
  if (!Number.isFinite(margin) || margin < 0) throw new RangeError('Smart Project island_margin must be non-negative');
  const marginMethod = String(options.margin_method ?? options.marginMethod ?? 'SCALED').toUpperCase();
  if (!MARGIN_METHODS.has(marginMethod)) throw new RangeError(`Unknown Smart Project margin method: ${marginMethod}`);
  const areaWeight = Number(options.area_weight ?? options.areaWeight ?? 0);
  if (!Number.isFinite(areaWeight) || areaWeight < 0 || areaWeight > 1) {
    throw new RangeError('Smart Project area_weight must be between 0 and 1');
  }
  return { angleLimit, margin, marginMethod, areaWeight,
    correctAspect: options.correct_aspect ?? options.correctAspect ?? true,
    scaleToBounds: options.scale_to_bounds ?? options.scaleToBounds ?? false };
}

/** Cluster faces by their normal cones and project each chart onto its axis. */
export function smartProjectProjection(mesh, options = {}) {
  const normalizedOptions = normalizeOptions(options);
  const normals = new Map([...mesh.faces].map(([id, face]) => [id, faceNormal(mesh, face)]));
  const groups = faceGroups(mesh, normals, normalizedOptions.angleLimit, normalizedOptions.areaWeight);
  const layer = activeLayer(mesh);
  for (const { faces: group, axis } of groups) {
    const [u, v] = projectionBasis(axis);
    for (const faceId of group) {
      const face = mesh.faces.get(faceId);
      layer.set(faceId, face.map(id => {
        const point = mesh.verts.get(id);
        return [dot(point, u), dot(point, v)];
      }));
    }
  }
  return mesh;
}

/** Project face charts, then pack them into the active UDIM tile. */
export function smartProject(mesh, options = {}) {
  const normalizedOptions = normalizeOptions(options);
  smartProjectProjection(mesh, normalizedOptions);
  packIslands(mesh, {
    margin: normalizedOptions.margin,
    margin_method: normalizedOptions.marginMethod,
    rotate: true,
    rotate_method: 'ANY',
    scale: true,
    shape_method: 'CONCAVE',
  });
  if (normalizedOptions.scaleToBounds) {
    const layer = activeLayer(mesh);
    const points = [...layer.values()].flat();
    for (let axis = 0; axis < 2; axis++) {
      const min = Math.min(...points.map(point => point[axis]));
      const max = Math.max(...points.map(point => point[axis]));
      const span = max - min;
      for (const point of points) point[axis] = span > 1e-20 ? (point[axis] - min) / span : 0.5;
    }
  }
  return mesh;
}

export const smart_project = smartProject;
