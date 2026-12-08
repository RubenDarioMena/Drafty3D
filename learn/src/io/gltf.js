import { Euler, Quaternion, Vector3 } from 'three';
import { Mesh, cornerNormals, fromEdit } from '../mesh.js';
import { absoluteShapeWeights } from '../shape-keys.js';

const basis = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const aligned = value => (value + 3) & ~3;

function meshArrays(mesh = {}, preserveUVIndices = false) {
  if (mesh.verts instanceof Map) {
    const ids = [...mesh.verts.keys()];
    const index = new Map(ids.map((id, i) => [id, i]));
    const faceIds = [...mesh.faces.keys()];
    const names = [...(mesh.uvLayers?.keys() ?? [])];
    const orderedNames = (preserveUVIndices ? names : [mesh.activeUVLayer, ...names])
      .filter((name, i, all) => name && names.includes(name) && all.indexOf(name) === i);
    const colorEntries = mesh.colorAttributes instanceof Map ? [...mesh.colorAttributes] : Object.entries(mesh.colorAttributes ?? {});
    const colorName = mesh.renderColorAttribute ?? mesh.defaultColorAttribute ?? mesh.activeColorAttribute;
    const colorLayer = colorEntries.find(([name]) => name === colorName)?.[1];
    const normalsByFace = cornerNormals(mesh);
    const colors = colorLayer ? faceIds.map((id, faceIndex) => mesh.faces.get(id).map((vertex, corner) => {
      const value = colorLayer.domain === 'POINT' ? colorLayer.data?.get(vertex) : colorLayer.data?.get(id)?.[corner];
      return value ? Array.from(value) : [1, 1, 1, 1];
    })) : undefined;
    return {
      verts: [...mesh.verts.values()].map(point => Array.from(point)),
      faces: faceIds.map(id => mesh.faces.get(id).map(vertex => index.get(vertex))),
      shapeKeys: (mesh.shapeKeys ?? []).map(key => ({ ...key,
        coordinates: ids.map(id => Array.from(key.coordinates.get(id) ?? mesh.verts.get(id))) })),
      use_relative: mesh.useRelative ?? true,
      active_shape_key_index: mesh.activeShapeKeyIndex ?? 0,
      eval_time: mesh.shapeEvalTime ?? 0,
      uvLayers: orderedNames.map(name => ({ name, uv: faceIds.map(id => mesh.uvLayers.get(name)?.get(id)) })),
      colors,
      materialIndices: faceIds.map(id => mesh.materialIndices?.get(id) ?? 0),
      cornerNormals: faceIds.map(id => normalsByFace.get(id)),
    };
  }
  const layerEntries = mesh.uvLayers instanceof Map ? [...mesh.uvLayers] : Object.entries(mesh.uvLayers ?? {});
  const names = layerEntries.map(([name]) => name);
  const orderedNames = (preserveUVIndices ? names : [mesh.activeUVLayer, ...names])
    .filter((name, i, all) => name && names.includes(name) && all.indexOf(name) === i);
  const uvLayers = orderedNames.map(name => {
    const source = layerEntries.find(([layerName]) => layerName === name)?.[1];
    return { name, uv: Array.isArray(source) ? source : mesh.faces.map((_, i) => source?.[i]) };
  });
  if (!uvLayers.length && mesh.uv) uvLayers.push({ name: 'UVMap', uv: mesh.uv });
  const colorEntries = mesh.colorAttributes instanceof Map ? [...mesh.colorAttributes] : Object.entries(mesh.colorAttributes ?? {});
  const colorName = mesh.renderColorAttribute ?? mesh.defaultColorAttribute ?? mesh.activeColorAttribute;
  const colorLayer = colorEntries.find(([name]) => name === colorName)?.[1];
  const values = colorLayer?.data ?? colorLayer?.values ?? [];
  const colors = colorLayer ? (mesh.faces ?? []).map((face, faceIndex) => face.map((vertex, corner) => {
    const source = values instanceof Map
      ? (colorLayer.domain === 'POINT' ? values.get(vertex) : values.get(faceIndex)?.[corner])
      : colorLayer.domain === 'POINT' ? values[vertex] : values[faceIndex]?.[corner];
    return source ? Array.from(source) : [1, 1, 1, 1];
  })) : undefined;
  const verts = mesh.verts ?? [], faces = mesh.faces ?? [];
  const normalMesh = fromEdit({ verts, edges: [], faces,
    smoothFaces: mesh.smoothFaces,
    sharpEdges: mesh.sharpEdges,
    customNormals: mesh.customNormals ?? mesh.cornerNormals });
  const normalsByFace = cornerNormals(normalMesh);
  return { verts, faces, shapeKeys: mesh.shapeKeys ?? mesh.shape_keys ?? [],
    use_relative: mesh.use_relative ?? mesh.useRelative ?? true,
    active_shape_key_index: mesh.active_shape_key_index ?? mesh.activeShapeKeyIndex ?? 0,
    eval_time: mesh.eval_time ?? mesh.shapeEvalTime ?? 0,
    uvLayers, colors, materialIndices: mesh.materialIndices ?? [],
    cornerNormals: [...normalsByFace.values()] };
}

function convertedPoint(point) {
  return new Vector3(...point).applyQuaternion(basis).toArray();
}

function faceNormal(points) {
  const normal = new Vector3();
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    normal.x += (a.y - b.y) * (a.z + b.z);
    normal.y += (a.z - b.z) * (a.x + b.x);
    normal.z += (a.x - b.x) * (a.y + b.y);
  }
  if (normal.lengthSq() < 1e-24) return new Vector3(0, 0, 1);
  return normal.normalize();
}

function cross2(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function triangulate(points) {
  if (points.length === 3) return [[0, 1, 2]];
  const normal = faceNormal(points);
  const drop = ['x', 'y', 'z'].reduce((best, axis) =>
    Math.abs(normal[axis]) > Math.abs(normal[best]) ? axis : best, 'x');
  const axes = drop === 'x' ? ['y', 'z'] : drop === 'y' ? ['x', 'z'] : ['x', 'y'];
  const projected = points.map(point => [point[axes[0]], point[axes[1]]]);
  let area = 0;
  for (let i = 0; i < projected.length; i++) {
    const a = projected[i], b = projected[(i + 1) % projected.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const direction = area >= 0 ? 1 : -1;
  const remaining = points.map((_, i) => i);
  const result = [];
  const inside = (p, a, b, c) => {
    const eps = 1e-12;
    const ab = cross2(a, b, p) * direction;
    const bc = cross2(b, c, p) * direction;
    const ca = cross2(c, a, p) * direction;
    return ab >= -eps && bc >= -eps && ca >= -eps;
  };
  while (remaining.length > 3) {
    let clipped = false;
    for (let i = 0; i < remaining.length; i++) {
      const prev = remaining[(i + remaining.length - 1) % remaining.length];
      const curr = remaining[i];
      const next = remaining[(i + 1) % remaining.length];
      const a = projected[prev], b = projected[curr], c = projected[next];
      if (cross2(a, b, c) * direction <= 1e-12) continue;
      if (remaining.some(index => index !== prev && index !== curr && index !== next &&
        inside(projected[index], a, b, c))) continue;
      result.push([prev, curr, next]);
      remaining.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // Degenerate or self-intersecting input still gets a valid triangle list.
      for (let i = 1; i + 1 < remaining.length; i++) result.push([remaining[0], remaining[i], remaining[i + 1]]);
      return result;
    }
  }
  result.push(remaining);
  return result;
}

function quaternionFor(object) {
  const rotation = object.rotation ?? [0, 0, 0];
  const local = new Quaternion().setFromEuler(new Euler(...rotation.map(v => v * Math.PI / 180), 'XYZ'));
  return basis.clone().multiply(local).multiply(basis.clone().invert()).normalize();
}

function addBytes(bytes, target, chunks, views, cursor) {
  const offset = aligned(cursor.value);
  if (offset !== cursor.value) chunks.push(new Uint8Array(offset - cursor.value));
  views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
  chunks.push(bytes);
  cursor.value = offset + bytes.byteLength;
  return views.length - 1;
}

function floatBytes(values) {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((value, i) => view.setFloat32(i * 4, value, true));
  return bytes;
}

function indexBytes(values, wide) {
  const bytes = new Uint8Array(values.length * (wide ? 4 : 2));
  const view = new DataView(bytes.buffer);
  values.forEach((value, i) => wide ? view.setUint32(i * 4, value, true) : view.setUint16(i * 2, value, true));
  return bytes;
}

function bounds(points) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const point of points) for (let axis = 0; axis < 3; axis++) {
    min[axis] = Math.min(min[axis], point[axis]);
    max[axis] = Math.max(max[axis], point[axis]);
  }
  return points.length ? { min, max } : {};
}

export function exportGLB(scene) {
  const chunks = [], bufferViews = [], accessors = [], nodes = [], meshes = [];
  const materials = [], textures = [], images = [], samplers = [];
  const extensionsUsed = new Set();
  const cursor = { value: 0 };
  const sourceMaterials = scene.materials ?? [];

  function addMaterial(source = {}, index) {
    const baseColor = source.baseColor ?? [0.8, 0.8, 0.8, 1];
    const alpha = source.alpha ?? 1;
    const pbrMetallicRoughness = {
      metallicFactor: source.metallic ?? 0,
      roughnessFactor: source.roughness ?? 0.5,
    };
    const material = { name: source.name ?? `Material${index}`, doubleSided: true, pbrMetallicRoughness };
    function addTexture(texture, label) {
      if (!texture?.image) return undefined;
      const raw = texture.image.bytes ?? texture.image.data ?? texture.image;
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const imageView = addBytes(bytes, undefined, chunks, bufferViews, cursor);
      const closest = texture.interpolation === 'Closest';
      const samplerIndex = samplers.length;
      samplers.push(closest ? { magFilter: 9728, minFilter: 9984 } : { magFilter: 9729, minFilter: 9987 });
      const imageIndex = images.length;
      images.push({ bufferView: imageView, mimeType: 'image/png', name: texture.image.name ?? `${material.name} ${label}` });
      const textureIndex = textures.length;
      textures.push({ sampler: samplerIndex, source: imageIndex });
      const info = { index: textureIndex };
      const texCoord = texture.texCoord ?? 0;
      if (!Number.isInteger(texCoord) || texCoord < 0) throw new RangeError(`Invalid ${label} texCoord: ${texCoord}`);
      if (texCoord !== 0) info.texCoord = texCoord;
      const transform = texture.transform;
      if (transform && ((transform.offset && (transform.offset[0] !== 0 || transform.offset[1] !== 0)) ||
        (transform.rotation ?? 0) !== 0 || (transform.scale && (transform.scale[0] !== 1 || transform.scale[1] !== 1)))) {
        info.extensions = { KHR_texture_transform: {
          ...(transform.offset ? { offset: Array.from(transform.offset) } : {}),
          ...((transform.rotation ?? 0) !== 0 ? { rotation: transform.rotation } : {}),
          ...(transform.scale ? { scale: Array.from(transform.scale) } : {}),
        } };
        extensionsUsed.add('KHR_texture_transform');
      }
      return info;
    }
    const baseColorTexture = addTexture(source.baseColorTexture, 'base color texture');
    if (baseColorTexture) {
      pbrMetallicRoughness.baseColorTexture = baseColorTexture;
      if (alpha !== 1) pbrMetallicRoughness.baseColorFactor = [1, 1, 1, alpha];
    } else {
      pbrMetallicRoughness.baseColorFactor = [baseColor[0], baseColor[1], baseColor[2], alpha];
    }
    const metallicRoughnessTexture = addTexture(source.metallicRoughnessTexture, 'metallic roughness texture');
    if (metallicRoughnessTexture) pbrMetallicRoughness.metallicRoughnessTexture = metallicRoughnessTexture;
    const normalTexture = addTexture(source.normalTexture, 'normal texture');
    if (normalTexture) {
      normalTexture.scale = source.normalTexture.scale ?? 1;
      material.normalTexture = normalTexture;
    }
    const occlusionTexture = addTexture(source.occlusionTexture, 'occlusion texture');
    if (occlusionTexture) {
      occlusionTexture.strength = source.occlusionTexture.strength ?? 1;
      material.occlusionTexture = occlusionTexture;
    }
    const emissiveTexture = addTexture(source.emissiveTexture, 'emissive texture');
    if (emissiveTexture) material.emissiveTexture = emissiveTexture;

    const strength = source.emissionStrength ?? 0;
    const emission = source.emissionColor ?? [1, 1, 1];
    if (strength > 0) {
      material.emissiveFactor = emission.slice(0, 3);
      if (strength !== 1) {
        material.extensions = { KHR_materials_emissive_strength: { emissiveStrength: strength } };
        extensionsUsed.add('KHR_materials_emissive_strength');
      }
    }
    if (source.blendMode === 'BLEND') material.alphaMode = 'BLEND';
    return material;
  }

  for (const [index, material] of sourceMaterials.entries()) materials.push(addMaterial(material, index));

  const textureSlots = ['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture'];
  const preserveUVIndices = sourceMaterials.some(material => textureSlots.some(slot =>
    material[slot] && Object.hasOwn(material[slot], 'texCoord')));

  for (const object of scene.objects ?? []) {
    const { verts, faces, shapeKeys = [], use_relative = true, eval_time = 0,
      uvLayers = [], colors, materialIndices = [], cornerNormals: faceNormals = [] } = meshArrays(object.mesh, preserveUVIndices);
    const exportVerts = !use_relative && shapeKeys[0]?.coordinates ? shapeKeys[0].coordinates : verts;
    const exportKeys = shapeKeys.slice(1);
    const defaultWeights = use_relative ? exportKeys.map(key =>
      Math.max(key.slider_min ?? 0, Math.min(key.value ?? 0, key.slider_max ?? 1)))
      : absoluteShapeWeights(object.mesh instanceof Mesh ? object.mesh : fromEdit({
        verts, edges: [], faces: [], shapeKeys, use_relative, eval_time,
      }), eval_time);
    const shapeKeyIndex = new Map(shapeKeys.map((key, index) => [key.name, index]));
    const validUVLayers = uvLayers.map((layer, index) => ({ ...layer, index }))
      .filter(layer => faces.length > 0 && faces.every((face, i) => layer.uv[i]?.length === face.length));
    const materialSlots = object.materialSlots ?? [];
    const slots = materialSlots.length ? materialSlots.map((slot, i) => {
      if (Number.isInteger(slot)) return slot;
      const found = sourceMaterials.indexOf(slot);
      return found >= 0 ? found : sourceMaterials.findIndex(material => material.name === slot?.name);
    }) : [null];
    const groups = [], groupByMaterial = new Map();
    const groupFor = slot => {
      const key = slot == null || slot < 0 ? null : slot;
      if (!groupByMaterial.has(key)) {
        const group = { slot: key, positions: [], normals: [], colors: [], texcoords: new Map(), indices: [], vertexMap: new Map(), sourceVertices: [] };
        groupByMaterial.set(key, group);
        groups.push(group);
      }
      return groupByMaterial.get(key);
    };
    for (const slot of slots) groupFor(slot);
    if (!groups.length) groupFor(null);
    for (const [faceIndex, face] of faces.entries()) {
      if (face.length < 3) continue;
      const materialSlot = materialSlots.length ? (materialIndices[faceIndex] ?? 0) : 0;
      if (!slots[materialSlot] && slots[materialSlot] !== 0 && materialSlots.length) {
        throw new RangeError(`Face ${faceIndex} uses missing material slot ${materialSlot} on ${object.name ?? 'object'}`);
      }
      const group = groupFor(slots[materialSlot]);
      const points = face.map(index => convertedPoint(exportVerts[index]));
      const emittedCorners = [];
      for (const [corner, point] of points.entries()) {
        const rawNormal = faceNormals[faceIndex]?.[corner] ?? faceNormal(points).toArray();
        const normal = new Vector3(...rawNormal).applyQuaternion(basis).normalize().toArray();
        const color = colors ? (colors[faceIndex]?.[corner] ?? [1, 1, 1, 1]) : null;
        if (color && (![3, 4].includes(color.length) || !color.every(Number.isFinite))) throw new RangeError('Invalid RGBA color attribute value');
        const uvs = validUVLayers.map(layer => layer.uv[faceIndex][corner]);
        const key = JSON.stringify([face[corner], normal, color, uvs]);
        let output = group.vertexMap.get(key);
        if (output === undefined) {
          output = group.positions.length / 3;
          group.vertexMap.set(key, output);
          group.positions.push(...point);
          group.normals.push(...normal);
          group.sourceVertices.push(face[corner]);
        if (colors) {
          group.colors.push(...(color.length === 3 ? [...color, 1] : color));
        }
        for (const layer of validUVLayers) {
          const uvIndex = layer.index;
          if (!group.texcoords.has(uvIndex)) group.texcoords.set(uvIndex, []);
          const uv = layer.uv[faceIndex][corner];
          group.texcoords.get(uvIndex).push(uv[0], 1 - uv[1]);
        }
        }
        emittedCorners.push(output);
      }
      for (const triangle of triangulate(points)) for (const index of triangle) group.indices.push(emittedCorners[index]);
    }

    const primitives = [];
    for (const group of groups.filter(item => item.indices.length || faces.length === 0)) {
      const { positions, normals, colors, texcoords, indices } = group;
      const wide = positions.length / 3 > 65535;
      const positionView = addBytes(floatBytes(positions), 34962, chunks, bufferViews, cursor);
      const normalView = addBytes(floatBytes(normals), 34962, chunks, bufferViews, cursor);
      const indexView = addBytes(indexBytes(indices, wide), 34963, chunks, bufferViews, cursor);
      const positionAccessor = accessors.length;
      const pointBounds = Array.from({ length: positions.length / 3 }, (_, i) => positions.slice(i * 3, i * 3 + 3));
      accessors.push({ bufferView: positionView, componentType: 5126, count: positions.length / 3,
        type: 'VEC3', ...bounds(pointBounds) });
      const normalAccessor = accessors.length;
      accessors.push({ bufferView: normalView, componentType: 5126, count: normals.length / 3, type: 'VEC3' });
      const attributes = { POSITION: positionAccessor, NORMAL: normalAccessor };
      for (const [uvIndex, coordinates] of texcoords) {
        const texcoordView = addBytes(floatBytes(coordinates), 34962, chunks, bufferViews, cursor);
        attributes[`TEXCOORD_${uvIndex}`] = accessors.length;
        accessors.push({ bufferView: texcoordView, componentType: 5126, count: coordinates.length / 2, type: 'VEC2' });
      }
      if (colors.length) {
        const colorView = addBytes(floatBytes(colors), 34962, chunks, bufferViews, cursor);
        attributes.COLOR_0 = accessors.length;
        accessors.push({ bufferView: colorView, componentType: 5126, count: colors.length / 4, type: 'VEC4' });
      }
      const indexAccessor = accessors.length;
      accessors.push({ bufferView: indexView, componentType: wide ? 5125 : 5123, count: indices.length, type: 'SCALAR' });
      const primitive = { attributes, indices: indexAccessor, mode: 4 };
      if (exportKeys.length) {
        primitive.targets = exportKeys.map(shapeKey => {
          const relative = use_relative
            ? (shapeKeys[shapeKeyIndex.get(shapeKey.relative_key)] ?? shapeKeys[0])
            : shapeKeys[0];
          const deltas = group.sourceVertices.flatMap(vertex => {
            const point = shapeKey.coordinates[vertex] ?? verts[vertex];
            const reference = relative?.coordinates?.[vertex] ?? verts[vertex];
            return convertedPoint(point.map((value, axis) => value - reference[axis]));
          });
          const view = addBytes(floatBytes(deltas), 34962, chunks, bufferViews, cursor);
          const accessor = accessors.length;
          accessors.push({ bufferView: view, componentType: 5126, count: group.sourceVertices.length, type: 'VEC3' });
          return { POSITION: accessor };
        });
      }
      if (Number.isInteger(group.slot) && group.slot >= 0 && group.slot < materials.length) primitive.material = group.slot;
      primitives.push(primitive);
    }
    if (!primitives.length) {
      const group = groups[0];
      const positionView = addBytes(new Uint8Array(), 34962, chunks, bufferViews, cursor);
      const normalView = addBytes(new Uint8Array(), 34962, chunks, bufferViews, cursor);
      const indexView = addBytes(new Uint8Array(), 34963, chunks, bufferViews, cursor);
      const positionAccessor = accessors.length;
      accessors.push({ bufferView: positionView, componentType: 5126, count: 0, type: 'VEC3' });
      const normalAccessor = accessors.length;
      accessors.push({ bufferView: normalView, componentType: 5126, count: 0, type: 'VEC3' });
      const indexAccessor = accessors.length;
      accessors.push({ bufferView: indexView, componentType: 5123, count: 0, type: 'SCALAR' });
      const primitive = { attributes: { POSITION: positionAccessor, NORMAL: normalAccessor }, indices: indexAccessor, mode: 4 };
      if (Number.isInteger(group.slot) && group.slot >= 0 && group.slot < materials.length) primitive.material = group.slot;
      primitives.push(primitive);
    }
    const meshIndex = meshes.length;
    meshes.push({ name: object.name, primitives,
      ...(exportKeys.length ? { weights: defaultWeights,
        extras: { targetNames: exportKeys.map(key => key.name) } } : {}) });

    const location = object.location ?? [0, 0, 0];
    const scale = object.scale ?? [1, 1, 1];
    const translation = convertedPoint(location);
    nodes.push({ name: object.name, mesh: meshIndex, translation, rotation: quaternionFor(object).toArray(),
      scale: [scale[0], scale[2], scale[1]] });
  }

  const binaryLength = cursor.value;
  const binary = new Uint8Array(binaryLength);
  let binaryOffset = 0;
  for (const chunk of chunks) { binary.set(chunk, binaryOffset); binaryOffset += chunk.length; }
  const document = {
    asset: { version: '2.0', generator: 'FlashCraft' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    ...(materials.length ? { materials } : {}),
    ...(textures.length ? { textures, images, samplers } : {}),
    ...(extensionsUsed.size ? { extensionsUsed: [...extensionsUsed] } : {}),
    accessors,
    bufferViews,
    buffers: [{ byteLength: binary.byteLength }],
  };
  const encoder = new TextEncoder();
  const json = encoder.encode(JSON.stringify(document));
  const jsonLength = aligned(json.byteLength);
  const binLength = aligned(binary.byteLength);
  const totalLength = 12 + 8 + jsonLength + 8 + binLength;
  const output = new Uint8Array(totalLength);
  const header = new DataView(output.buffer);
  header.setUint32(0, 0x46546c67, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, totalLength, true);
  header.setUint32(12, jsonLength, true);
  header.setUint32(16, 0x4e4f534a, true);
  output.set(json, 20);
  output.fill(0x20, 20 + json.byteLength, 20 + jsonLength);
  const binHeader = 20 + jsonLength;
  header.setUint32(binHeader, binLength, true);
  header.setUint32(binHeader + 4, 0x004e4942, true);
  output.set(binary, binHeader + 8);
  return output;
}
