import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { Mesh, cornerNormals, setCustomNormals } from '../mesh.js';
import { PrincipledMaterial } from '../materials/material.js';

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const BASIS = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const BASIS_MATRIX = new Matrix4().makeRotationFromQuaternion(BASIS);
const INVERSE_BASIS_MATRIX = BASIS_MATRIX.clone().invert();

function bytesOf(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('GLB input must be bytes');
}

function parseGLB(input) {
  const bytes = bytesOf(input);
  if (bytes.byteLength < 20) throw new SyntaxError('GLB is too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2) throw new SyntaxError('Invalid GLB header');
  const length = view.getUint32(8, true);
  if (length > bytes.byteLength || length < 20) throw new SyntaxError('Invalid GLB length');
  let offset = 12, document, binary;
  while (offset + 8 <= length) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + 8, end = start + chunkLength;
    if (end > length) throw new SyntaxError('GLB chunk exceeds file length');
    if (chunkType === JSON_CHUNK) document = JSON.parse(new TextDecoder().decode(bytes.subarray(start, end)));
    if (chunkType === BIN_CHUNK) binary = bytes.subarray(start, end);
    offset = end;
  }
  if (!document) throw new SyntaxError('GLB has no JSON chunk');
  return { document, binary: binary ?? new Uint8Array() };
}

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

function componentReader(view, type, offset) {
  switch (type) {
    case 5120: return view.getInt8(offset);
    case 5121: return view.getUint8(offset);
    case 5122: return view.getInt16(offset, true);
    case 5123: return view.getUint16(offset, true);
    case 5125: return view.getUint32(offset, true);
    case 5126: return view.getFloat32(offset, true);
    default: throw new RangeError('Unsupported glTF accessor component type: ' + type);
  }
}

function normalized(value, type) {
  if (type === 5120) return Math.max(value / 127, -1);
  if (type === 5121) return value / 255;
  if (type === 5122) return Math.max(value / 32767, -1);
  if (type === 5123) return value / 65535;
  if (type === 5125) return value / 4294967295;
  return value;
}

function accessorValues(document, binary, accessorIndex) {
  const accessor = document.accessors?.[accessorIndex];
  if (!accessor) throw new RangeError('Missing glTF accessor ' + accessorIndex);
  const components = COMPONENTS[accessor.type];
  const width = COMPONENT_BYTES[accessor.componentType];
  if (!components || !width) throw new RangeError('Unsupported glTF accessor type');
  const output = new Array(accessor.count * components);
  if (accessor.bufferView === undefined) return output.fill(0);
  const bufferView = document.bufferViews?.[accessor.bufferView];
  if (!bufferView || (bufferView.buffer ?? 0) !== 0) throw new RangeError('Unsupported glTF buffer view');
  const stride = bufferView.byteStride ?? components * width;
  const start = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  for (let i = 0; i < accessor.count; i++) for (let c = 0; c < components; c++) {
    const value = componentReader(data, accessor.componentType, start + i * stride + c * width);
    output[i * components + c] = accessor.normalized ? normalized(value, accessor.componentType) : value;
  }
  return output;
}

function vectors(values, size) {
  return Array.from({ length: values.length / size }, (_, i) => values.slice(i * size, (i + 1) * size));
}

function pngSize(bytes) {
  if (bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  return { width: 0, height: 0 };
}

function imageBytes(document, binary, imageIndex) {
  const image = document.images?.[imageIndex];
  if (image?.bufferView === undefined || image.mimeType !== 'image/png') throw new RangeError('Only embedded PNG images are supported');
  const source = document.bufferViews[image.bufferView];
  if ((source.buffer ?? 0) !== 0) throw new RangeError('Image must be embedded in the GLB buffer');
  const bytes = binary.slice(source.byteOffset ?? 0, (source.byteOffset ?? 0) + source.byteLength);
  return { ...pngSize(bytes), bytes, name: image.name };
}

function interpolation(document, texture) {
  const sampler = document.samplers?.[texture.sampler] ?? {};
  return [9728, 9984, 9986].includes(sampler.magFilter) || [9728, 9984, 9986].includes(sampler.minFilter)
    ? 'Closest' : 'Linear';
}

function readTextureSlot(document, binary, info, extra = {}) {
  if (!info) return undefined;
  const texture = document.textures?.[info.index];
  if (!texture) throw new RangeError('Missing glTF texture ' + info.index);
  const extension = info.extensions?.KHR_texture_transform;
  const slot = {
    image: imageBytes(document, binary, texture.source),
    interpolation: interpolation(document, texture),
    texCoord: extension?.texCoord ?? info.texCoord ?? 0,
    ...extra,
  };
  if (extension) slot.transform = {
    offset: Array.from(extension.offset ?? [0, 0]),
    rotation: extension.rotation ?? 0,
    scale: Array.from(extension.scale ?? [1, 1]),
  };
  return slot;
}

function readMaterials(document, binary) {
  return (document.materials ?? []).map((source, index) => {
    const pbr = source.pbrMetallicRoughness ?? {};
    const factor = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const emissiveFactor = source.emissiveFactor ?? [0, 0, 0];
    const extensionStrength = source.extensions?.KHR_materials_emissive_strength?.emissiveStrength;
    const emits = emissiveFactor.some(value => value !== 0);
    const material = new PrincipledMaterial({
      name: source.name ?? `Material${index}`,
      baseColor: [factor[0], factor[1], factor[2], 1],
      metallic: pbr.metallicFactor ?? 1,
      roughness: pbr.roughnessFactor ?? 1,
      emissionColor: emits ? emissiveFactor.slice(0, 3) : [1, 1, 1],
      emissionStrength: emits ? (extensionStrength ?? 1) : 0,
      alpha: factor[3] ?? 1,
      blendMode: source.alphaMode === 'BLEND' ? 'BLEND' : 'OPAQUE',
    });
    material.baseColorTexture = readTextureSlot(document, binary, pbr.baseColorTexture);
    material.metallicRoughnessTexture = readTextureSlot(document, binary, pbr.metallicRoughnessTexture);
    material.normalTexture = readTextureSlot(document, binary, source.normalTexture,
      source.normalTexture ? { scale: source.normalTexture.scale ?? 1 } : {});
    material.occlusionTexture = readTextureSlot(document, binary, source.occlusionTexture,
      source.occlusionTexture ? { strength: source.occlusionTexture.strength ?? 1 } : {});
    material.emissiveTexture = readTextureSlot(document, binary, source.emissiveTexture);
    return material;
  });
}

function nodeMatrix(node) {
  if (node.matrix) return new Matrix4().fromArray(node.matrix);
  const translation = new Vector3(...(node.translation ?? [0, 0, 0]));
  const rotation = new Quaternion(...(node.rotation ?? [0, 0, 0, 1]));
  const scale = new Vector3(...(node.scale ?? [1, 1, 1]));
  return new Matrix4().compose(translation, rotation, scale);
}

function objectTransform(matrix) {
  const blender = INVERSE_BASIS_MATRIX.clone().multiply(matrix).multiply(BASIS_MATRIX);
  const translation = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
  blender.decompose(translation, rotation, scale);
  const euler = new Euler().setFromQuaternion(rotation, 'XYZ');
  return {
    location: translation.toArray(),
    rotation: [euler.x, euler.y, euler.z].map(value => value * 180 / Math.PI),
    scale: scale.toArray(),
  };
}

function localPoint(point) {
  return new Vector3(...point).applyQuaternion(BASIS.clone().invert()).toArray();
}

function localNormal(normal) {
  return new Vector3(...normal).applyQuaternion(BASIS.clone().invert()).normalize().toArray();
}

function reachableNodes(document) {
  const roots = document.scenes?.[document.scene ?? 0]?.nodes ?? (document.nodes ?? []).map((_, i) => i);
  const found = [];
  function visit(index, parent = new Matrix4()) {
    const node = document.nodes?.[index];
    if (!node) return;
    const world = parent.clone().multiply(nodeMatrix(node));
    found.push({ index, node, world });
    for (const child of node.children ?? []) visit(child, world);
  }
  for (const index of roots) visit(index);
  return found;
}

export function importGLB(input) {
  const { document, binary } = parseGLB(input);
  const materials = readMaterials(document, binary);
  const objects = [];
  for (const { node, world } of reachableNodes(document)) {
    if (node.mesh === undefined) continue;
    const sourceMesh = document.meshes?.[node.mesh];
    if (!sourceMesh) throw new RangeError('Missing glTF mesh ' + node.mesh);
    const mesh = new Mesh();
    mesh.object = node.name ?? sourceMesh.name ?? `Object${objects.length + 1}`;
    const targetCount = Math.max(sourceMesh.weights?.length ?? 0,
      sourceMesh.extras?.targetNames?.length ?? 0,
      ...(sourceMesh.primitives ?? []).map(primitive => primitive.targets?.length ?? 0));
    const morphCoordinates = Array.from({ length: targetCount }, () => new Map());
    const slots = [];
    const vertexByPosition = new Map();
    const hasUVLayers = new Set();
    const hasColorLayers = new Set();
    const importedCornerNormals = new Map();
    for (const primitive of sourceMesh.primitives ?? []) {
      if ((primitive.mode ?? 4) !== 4) throw new RangeError('Only triangle glTF primitives are supported');
      const positionIndex = primitive.attributes?.POSITION;
      if (positionIndex === undefined) throw new RangeError('glTF primitive has no POSITION attribute');
      const rawPositions = vectors(accessorValues(document, binary, positionIndex), 3);
      const positions = rawPositions.map(localPoint);
      const morphTargets = primitive.targets ?? [];
      if (morphTargets.length !== targetCount) throw new RangeError('Morph target count does not match glTF mesh weights');
      const morphDeltas = morphTargets.map((target, targetIndex) => {
        if (target.POSITION === undefined) return Array.from({ length: positions.length }, () => [0, 0, 0]);
        const values = vectors(accessorValues(document, binary, target.POSITION), 3);
        if (values.length !== positions.length) throw new RangeError(`Morph target ${targetIndex} count does not match POSITION`);
        return values;
      });
      const vertexIds = positions.map(point => {
        const key = point.map(value => Object.is(value, -0) ? 0 : value).join(',');
        if (vertexByPosition.has(key)) return vertexByPosition.get(key);
        const id = mesh.addVert(point);
        vertexByPosition.set(key, id);
        return id;
      });
      for (let targetIndex = 0; targetIndex < morphDeltas.length; targetIndex++) {
        morphDeltas[targetIndex].forEach((delta, sourceIndex) => {
          const absolute = rawPositions[sourceIndex].map((value, axis) => value + delta[axis]);
          morphCoordinates[targetIndex].set(vertexIds[sourceIndex], localPoint(absolute));
        });
      }
      const normals = primitive.attributes.NORMAL === undefined ? null
        : vectors(accessorValues(document, binary, primitive.attributes.NORMAL), 3).map(localNormal);
      if (normals && normals.length !== positions.length) throw new RangeError('NORMAL count does not match POSITION');
      const uvAttributes = Object.entries(primitive.attributes ?? [])
        .map(([semantic, accessor]) => [Number(/^TEXCOORD_(\d+)$/.exec(semantic)?.[1]), accessor])
        .filter(([index]) => Number.isInteger(index) && index >= 0)
        .sort(([a], [b]) => a - b)
        .map(([index, accessor]) => [index, vectors(accessorValues(document, binary, accessor), 2)]);
      const colorAttributes = Object.entries(primitive.attributes ?? [])
        .map(([semantic, accessor]) => [Number(/^COLOR_(\d+)$/.exec(semantic)?.[1]), accessor])
        .filter(([index]) => Number.isInteger(index) && index >= 0)
        .sort(([a], [b]) => a - b)
        .map(([index, accessor]) => {
          const source = document.accessors?.[accessor];
          if (!['VEC3', 'VEC4'].includes(source?.type)) throw new RangeError(`COLOR_${index} must use VEC3 or VEC4`);
          const size = COMPONENTS[source.type];
          const colors = vectors(accessorValues(document, binary, accessor), size)
            .map(color => size === 3 ? [...color, 1] : color);
          return [index, colors];
        });
      for (const [uvIndex, uvs] of uvAttributes) {
        if (uvs.length !== vertexIds.length) throw new RangeError(`TEXCOORD_${uvIndex} count does not match POSITION`);
        hasUVLayers.add(uvIndex);
      }
      for (const [colorIndex, colors] of colorAttributes) {
        if (colors.length !== vertexIds.length) throw new RangeError(`COLOR_${colorIndex} count does not match POSITION`);
        hasColorLayers.add(colorIndex);
      }
      const indices = primitive.indices === undefined
        ? Array.from({ length: positions.length }, (_, i) => i)
        : accessorValues(document, binary, primitive.indices);
      const materialIndex = primitive.material;
      let slotIndex;
      if (materialIndex !== undefined) {
        if (!materials[materialIndex]) throw new RangeError('Missing glTF material ' + materialIndex);
        mesh.materialIndicesExplicit = true;
        slotIndex = slots.indexOf(materialIndex);
        if (slotIndex < 0) { slotIndex = slots.length; slots.push(materialIndex); }
      }
      for (let start = 0; start + 2 < indices.length; start += 3) {
        const faceIndices = indices.slice(start, start + 3);
        if (faceIndices.some(index => !Number.isInteger(index) || index < 0 || index >= vertexIds.length)) {
          throw new RangeError('glTF triangle index is out of range');
        }
        const faceId = mesh.addFace(faceIndices.map(index => vertexIds[index]), slotIndex ?? 0);
        if (normals) importedCornerNormals.set(faceId, faceIndices.map(index => normals[index].slice()));
        for (const [uvIndex, uvs] of uvAttributes) {
          const name = uvIndex === 0 ? 'UVMap' : `UVMap.${String(uvIndex).padStart(3, '0')}`;
          if (!mesh.uvLayers.has(name)) mesh.uvLayers.set(name, new Map());
          mesh.uvLayers.get(name).set(faceId, faceIndices.map(index => [uvs[index][0], 1 - uvs[index][1]]));
        }
        for (const [colorIndex, colors] of colorAttributes) {
          const name = colorIndex === 0 ? 'Color' : `Color.${String(colorIndex).padStart(3, '0')}`;
          if (!mesh.colorAttributes.has(name)) {
            mesh.colorAttributes.set(name, { domain: 'CORNER', dataType: 'FLOAT_COLOR', data: new Map() });
          }
          mesh.colorAttributes.get(name).data.set(faceId, faceIndices.map(index => colors[index].slice()));
        }
      }
    }
    if (hasUVLayers.size) mesh.activeUVLayer = mesh.uvLayers.has('UVMap') ? 'UVMap' : mesh.uvLayers.keys().next().value;
    if (hasColorLayers.size) {
      const nameFor = index => index === 0 ? 'Color' : `Color.${String(index).padStart(3, '0')}`;
      mesh.activeColorAttribute = nameFor(Math.min(...hasColorLayers));
      mesh.renderColorAttribute = mesh.activeColorAttribute;
    }
    if (importedCornerNormals.size) {
      const computed = cornerNormals(mesh);
      const custom = new Map();
      for (const [face, values] of importedCornerNormals) {
        const expected = computed.get(face);
        if (values.some((normal, corner) => normal.some((value, axis) => Math.abs(value - expected[corner][axis]) > 1e-6))) {
          custom.set(face, values);
          mesh.smoothFaces.add(face);
        }
      }
      if (custom.size) setCustomNormals(mesh, custom);
    }
    if (targetCount) {
      const basis = new Map([...mesh.verts].map(([id, point]) => [id, new Float64Array(point)]));
      const basisName = 'Basis';
      mesh.shapeKeys.push({ name: basisName, coordinates: basis, value: 0, slider_min: 0,
        slider_max: 1, relative_key: basisName, vertex_group: '', mute: false,
        interpolation: 'KEY_LINEAR', frame: 0 });
      for (let targetIndex = 0; targetIndex < targetCount; targetIndex++) {
        const name = sourceMesh.extras?.targetNames?.[targetIndex] ?? `${mesh.object}Key ${targetIndex + 1}`;
        const coordinates = new Map([...mesh.verts].map(([id, point]) => [id,
          new Float64Array(morphCoordinates[targetIndex].get(id) ?? point)]));
        mesh.shapeKeys.push({ name, coordinates, value: sourceMesh.weights?.[targetIndex] ?? 0,
          slider_min: 0, slider_max: 1, relative_key: basisName, vertex_group: '', mute: false,
          interpolation: 'KEY_LINEAR', frame: (targetIndex + 1) * 10 });
      }
      mesh.activeShapeKeyIndex = 0;
      mesh.useRelative = true;
    }
    const transform = objectTransform(world);
    objects.push({ name: node.name ?? sourceMesh.name ?? `Object${objects.length + 1}`,
      collection: null, ...transform, hidden: false, mesh,
      ...(slots.length ? { materialSlots: slots } : {}) });
  }
  return { objects, materials, collections: [], active: null, selected: [] };
}
