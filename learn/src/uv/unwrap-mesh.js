import { islands, unwrapIsland } from './unwrap.js';
import { packIslands } from './pack.js';

const METHODS = new Set(['CONFORMAL', 'ANGLE_BASED', 'MINIMUM_STRETCH']);
const MARGIN_METHODS = new Set(['SCALED', 'ADD', 'FRACTION']);

function activeLayer(mesh) {
  if (!(mesh.uvLayers instanceof Map)) mesh.uvLayers = new Map();
  let name = mesh.activeUVLayer;
  if (!name || !mesh.uvLayers.has(name)) {
    name ??= 'UVMap';
    if (!mesh.uvLayers.has(name)) mesh.uvLayers.set(name, new Map());
    mesh.activeUVLayer = name;
  }
  return mesh.uvLayers.get(name);
}

function optionsFrom(options) {
  const method = String(options.method ?? 'CONFORMAL').toUpperCase();
  if (!METHODS.has(method)) throw new RangeError(`Unknown unwrap method: ${method}`);
  const margin = Number(options.margin ?? 0.001);
  if (!Number.isFinite(margin) || margin < 0) throw new RangeError('UV unwrap margin must be non-negative');
  const marginMethod = String(options.marginMethod ?? options.margin_method ?? 'SCALED').toUpperCase();
  if (!MARGIN_METHODS.has(marginMethod)) throw new RangeError(`Unknown UV unwrap margin method: ${marginMethod}`);
  return {
    method,
    fillHoles: Boolean(options.fillHoles ?? options.fill_holes ?? false),
    correctAspect: options.correctAspect ?? options.correct_aspect ?? true,
    margin,
    marginMethod,
    useSubsurfData: Boolean(options.useSubsurfData ?? options.use_subsurf_data ?? false),
  };
}

function selectFaces(mesh) {
  const selected = [...(mesh.selection?.faces ?? [])].filter(faceId => mesh.faces.has(faceId));
  return selected.length ? selected : [...mesh.faces.keys()];
}

function similarityFromPins(points, targets) {
  const first = points[0], target = targets[0];
  let pair = null;
  for (let i = 1; i < points.length; i++) {
    const sourceLength = Math.hypot(points[i][0] - first[0], points[i][1] - first[1]);
    const targetLength = Math.hypot(targets[i][0] - target[0], targets[i][1] - target[1]);
    if (sourceLength > 1e-12 && targetLength > 1e-12) {
      pair = { point: points[i], target: targets[i], sourceLength, targetLength };
      break;
    }
  }
  const scale = pair ? pair.targetLength / pair.sourceLength : 1;
  const angle = pair
    ? Math.atan2(pair.target[1] - target[1], pair.target[0] - target[0]) -
      Math.atan2(pair.point[1] - first[1], pair.point[0] - first[0])
    : 0;
  const c = Math.cos(angle), s = Math.sin(angle);
  return point => {
    const x = point[0] - first[0], y = point[1] - first[1];
    return [target[0] + scale * (c * x - s * y), target[1] + scale * (s * x + c * y)];
  };
}

function chartPins(mesh, layer, faceIds, faces) {
  const refs = [];
  faceIds.forEach((faceId, row) => {
    const flags = mesh.uvPins?.get(faceId) ?? [];
    const uv = layer.get(faceId) ?? [];
    for (let corner = 0; corner < faces[row].length; corner++) {
      if (flags[corner]) refs.push({ row, corner, target: uv[corner]?.slice(0, 2) ?? [0, 0] });
    }
  });
  return refs;
}

function unwrapCharts(mesh, layer, faceIds, options) {
  const vertexIds = [...new Set(faceIds.flatMap(faceId => mesh.faces.get(faceId)))];
  const vertexIndex = new Map(vertexIds.map((id, index) => [id, index]));
  const verts = vertexIds.map(id => Array.from(mesh.verts.get(id)));
  const faces = faceIds.map(faceId => mesh.faces.get(faceId).map(id => vertexIndex.get(id)));
  const seams = [...(mesh.seams ?? [])].flatMap(edgeId => {
    const edge = mesh.edges.get(edgeId);
    return edge && vertexIndex.has(edge[0]) && vertexIndex.has(edge[1])
      ? [[vertexIndex.get(edge[0]), vertexIndex.get(edge[1])]] : [];
  });
  const charts = islands(faces, seams);
  const movableFaces = [];

  for (const chart of charts) {
    const sourceFaceIds = chart.faceIndices.map(index => faceIds[index]);
    const unwrapped = unwrapIsland(verts, chart, options.method);
    const pins = chartPins(mesh, layer, sourceFaceIds, unwrapped);
    if (pins.length) {
      const pinPoints = pins.map(({ row, corner }) => unwrapped[row][corner]);
      const pinTargets = pins.map(({ target }) => target);
      const transform = similarityFromPins(pinPoints, pinTargets);
      const placed = unwrapped.map(face => face.map(transform));
      // Preserve each pinned loop exactly, including charts with more than two pins.
      for (const { row, corner, target } of pins) placed[row][corner] = target.slice();
      sourceFaceIds.forEach((faceId, row) => layer.set(faceId, placed[row]));
    } else {
      sourceFaceIds.forEach((faceId, row) => {
        layer.set(faceId, unwrapped[row]);
        movableFaces.push(faceId);
      });
    }
  }
  return movableFaces;
}

function packSelected(mesh, layer, faceIds, options) {
  if (!faceIds.length) return;
  const included = new Set(faceIds);
  const edgeFaces = new Map();
  for (const [edgeId, incident] of mesh.edgeFaces) {
    const faces = new Set([...incident].filter(faceId => included.has(faceId)));
    if (faces.size) edgeFaces.set(edgeId, faces);
  }
  const layerName = mesh.activeUVLayer;
  const subsetLayer = new Map(faceIds.map(faceId => [faceId, layer.get(faceId)]));
  const subset = {
    faces: new Map(faceIds.map(faceId => [faceId, mesh.faces.get(faceId)])),
    edges: mesh.edges,
    edgeFaces,
    activeUVLayer: layerName,
    uvLayers: new Map([[layerName, subsetLayer]]),
  };
  packIslands(subset, {
    margin: options.margin,
    margin_method: options.marginMethod,
    rotate: true,
    scale: true,
    shape_method: 'CONCAVE',
  });
  for (const faceId of faceIds) layer.set(faceId, subsetLayer.get(faceId));
}

/** Unwrap selected mesh faces, preserve pinned UV corners, and pack free charts. */
export function unwrap(mesh, inputOptions = {}) {
  const options = optionsFrom(inputOptions);
  const faceIds = selectFaces(mesh);
  if (!faceIds.length) return mesh;
  const layer = activeLayer(mesh);
  const movableFaces = unwrapCharts(mesh, layer, faceIds, options);
  packSelected(mesh, layer, movableFaces, options);
  return mesh;
}

export const unwrapMesh = unwrap;
