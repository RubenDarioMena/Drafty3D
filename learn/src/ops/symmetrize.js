import { Mesh, copyVertexGroupWeightsTo, interpolateVertexGroupWeightsTo } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

function uvAtEdge(mesh, face, a, b, t, layer) {
  const cycle = mesh.faces.get(face), values = mesh.uvLayers.get(layer)?.get(face);
  if (!values) return null;
  const ai = cycle.indexOf(a), bi = cycle.indexOf(b);
  if (ai < 0 || bi < 0) return null;
  const next = (ai + 1) % cycle.length;
  const from = next === bi ? ai : bi;
  const to = next === bi ? bi : ai;
  const factor = from === ai ? t : 1 - t;
  const start = values[from], end = values[to];
  if (!Array.isArray(start) || !Array.isArray(end) || start.length !== 2 || end.length !== 2 ||
      !start.every(Number.isFinite) || !end.every(Number.isFinite)) return null;
  return start.map((value, i) => value + factor * (end[i] - value));
}

function addOutputFace(output, cycle, source, uv, selected) {
  if (cycle.length < 3 || new Set(cycle).size !== cycle.length) return undefined;
  const face = output.addFace(cycle, source.materialIndices.get(uv.sourceFace) ?? 0);
  for (const [name, values] of uv.layers) {
    if (values?.length === cycle.length && values.every(value => Array.isArray(value) && value.length === 2 &&
        value.every(Number.isFinite))) {
      output.uvLayers.get(name)?.set(face, values.map(value => Array.from(value)));
    }
  }
  if (selected) {
    output.selection.faces.add(face);
    cycle.forEach((vert, i) => output.selection.edges.add(output.edgeBetween(vert, cycle[(i + 1) % cycle.length])));
  }
  return face;
}

export function symmetrize(baseMesh, { direction = 'NEGATIVE_X', threshold = 1e-4 } = {}) {
  const match = /^(NEGATIVE|POSITIVE)_([XYZ])$/.exec(direction);
  if (!match) throw new RangeError('Unknown symmetrize direction');
  if (!Number.isFinite(threshold) || threshold < 0) throw new RangeError('Invalid symmetrize threshold');
  const sign = match[1] === 'POSITIVE' ? 1 : -1;
  const axis = { X: 0, Y: 1, Z: 2 }[match[2]];
  const source = copy(baseMesh), output = new Mesh();
  output.object = source.object; output.transform = source.transform;
  output.materialIndicesExplicit = source.materialIndicesExplicit;
  output.vertexGroups = [...(source.vertexGroups ?? [])];
  output.activeVertexGroupIndex = source.activeVertexGroupIndex ?? 0;
  for (const name of source.uvLayers.keys()) output.uvLayers.set(name, new Map());
  output.activeUVLayer = source.activeUVLayer;
  const sourceVerts = new Map(), mirroredVerts = new Map(), intersections = new Map();

  const ensureSource = vert => {
    if (!sourceVerts.has(vert)) {
      const copy = output.addVert(source.verts.get(vert));
      copyVertexGroupWeightsTo(source, vert, output, copy);
      sourceVerts.set(vert, copy);
    }
    return sourceVerts.get(vert);
  };
  const ensureMirror = vert => {
    const point = source.verts.get(vert);
    if (Math.abs(point[axis]) <= threshold) return ensureSource(vert);
    if (!mirroredVerts.has(vert)) {
      const mirrored = Array.from(point); mirrored[axis] *= -1;
      const copy = output.addVert(mirrored);
      copyVertexGroupWeightsTo(source, vert, output, copy);
      mirroredVerts.set(vert, copy);
    }
    return mirroredVerts.get(vert);
  };
  const edgeToken = (a, b) => {
    const edge = source.edgeBetween(a, b);
    const key = edge ?? `${Math.min(a, b)}:${Math.max(a, b)}`;
    if (intersections.has(key)) return intersections.get(key);
    const pa = source.verts.get(a), pb = source.verts.get(b);
    const t = pa[axis] / (pa[axis] - pb[axis]);
    const point = pa.map((value, i) => value + t * (pb[i] - value));
    point[axis] = 0;
    const outputVert = output.addVert(point);
    interpolateVertexGroupWeightsTo(source, [a, b], [1 - t, t], output, outputVert);
    const token = { kind: 'edge', key, a, b, t, output: outputVert };
    intersections.set(key, token);
    return token;
  };
  const clip = cycle => {
    const result = [];
    for (let i = 0; i < cycle.length; i++) {
      const a = cycle[i], b = cycle[(i + 1) % cycle.length];
      const insideA = sign * source.verts.get(a)[axis] >= -threshold;
      const insideB = sign * source.verts.get(b)[axis] >= -threshold;
      if (insideA) result.push({ kind: 'vert', id: a });
      if (insideA !== insideB) result.push(edgeToken(a, b));
    }
    return result.filter((token, i) => result.findIndex(other => other.kind === token.kind &&
      (token.kind === 'vert' ? other.id === token.id : other.key === token.key)) === i);
  };
  const tokenId = (token, mirrored) => token.kind === 'vert'
    ? (mirrored ? ensureMirror(token.id) : ensureSource(token.id)) : token.output;
  const tokenUV = (face, token, layer) => {
    if (token.kind === 'vert') {
      const cycle = source.faces.get(face), index = cycle.indexOf(token.id);
      return source.uvLayers.get(layer)?.get(face)?.[index] ?? null;
    }
    return uvAtEdge(source, face, token.a, token.b, token.t, layer);
  };

  for (const [face, cycle] of source.faces) {
    const tokens = clip(cycle);
    if (tokens.length < 3) continue;
    const sourceCycle = tokens.map(token => tokenId(token, false));
    const allOnSourceSide = cycle.every(vert => sign * source.verts.get(vert)[axis] >= -threshold);
    const sourceUV = new Map([...source.uvLayers.keys()].map(name => [name,
      tokens.map(token => tokenUV(face, token, name))]));
    addOutputFace(output, sourceCycle, source, { sourceFace: face, layers: sourceUV }, true);

    const mirroredTokens = [...tokens].reverse();
    const mirrorCycle = mirroredTokens.map(token => tokenId(token, true));
    if (mirrorCycle.some((vert, i) => vert !== sourceCycle[sourceCycle.length - i - 1])) {
      const mirrorUV = new Map([...source.uvLayers.keys()].map(name => [name,
        mirroredTokens.map(token => tokenUV(face, token, name))]));
      addOutputFace(output, mirrorCycle, source, { sourceFace: face, layers: mirrorUV }, allOnSourceSide);
    }
  }

  // Symmetrize also carries loose points and edges from the source half.
  for (const vert of source.selection.verts) {
    if (sign * source.verts.get(vert)[axis] >= -threshold) {
      ensureSource(vert); ensureMirror(vert);
    }
  }
  for (const [edge, [a, b]] of source.edges) {
    const keepA = sign * source.verts.get(a)[axis] >= -threshold;
    const keepB = sign * source.verts.get(b)[axis] >= -threshold;
    if (keepA && keepB && source.facesOfEdge(edge).size === 0) {
      const a0 = ensureSource(a), b0 = ensureSource(b), a1 = ensureMirror(a), b1 = ensureMirror(b);
      output.addEdge(a0, b0); output.addEdge(a1, b1);
    }
  }

  output.selection.verts = new Set(output.verts.keys());
  // Match Blender's post-symmetrize selection: source-side faces stay selected;
  // generated clipped halves are selected on the source side only.
  return output;
}
