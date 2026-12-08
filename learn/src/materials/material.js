const DEFAULTS = {
  name: 'Material',
  baseColor: [0.8, 0.8, 0.8, 1],
  metallic: 0,
  roughness: 0.5,
  emissionColor: [1, 1, 1],
  emissionStrength: 0,
  alpha: 1,
  blendMode: 'OPAQUE',
  baseColorTexture: undefined,
  metallicRoughnessTexture: undefined,
  normalTexture: undefined,
  occlusionTexture: undefined,
  emissiveTexture: undefined,
};

const textureSlots = {
  baseColorTexture: {},
  metallicRoughnessTexture: {},
  normalTexture: { scale: 1 },
  occlusionTexture: { strength: 1 },
  emissiveTexture: {},
};

function copyTexture(value, defaults) {
  if (!value) return undefined;
  const texture = { ...defaults, ...value };
  if (value.image) {
    const image = value.image;
    texture.image = {
      ...image,
      bytes: image.bytes instanceof Uint8Array ? image.bytes.slice() : new Uint8Array(image.bytes ?? image.data ?? []),
    };
  }
  if (value.transform) {
    texture.transform = {
      ...value.transform,
      ...(value.transform.offset ? { offset: Array.from(value.transform.offset) } : {}),
      ...(value.transform.scale ? { scale: Array.from(value.transform.scale) } : {}),
    };
  }
  texture.interpolation = value.interpolation ?? 'Linear';
  return texture;
}

/** Blender Principled BSDF values used by FlashCraft's scene and GLTF IO. */
export class PrincipledMaterial {
  constructor(values = {}) {
    Object.assign(this, DEFAULTS, values);
    this.baseColor = Array.from(values.baseColor ?? DEFAULTS.baseColor);
    this.emissionColor = Array.from(values.emissionColor ?? DEFAULTS.emissionColor);
    for (const [slot, defaults] of Object.entries(textureSlots)) this[slot] = copyTexture(values[slot], defaults);
  }
}

export function createMaterial(values = {}) {
  return new PrincipledMaterial(values);
}

export const MATERIAL_DEFAULTS = Object.freeze({
  ...DEFAULTS,
  baseColor: Object.freeze([...DEFAULTS.baseColor]),
  emissionColor: Object.freeze([...DEFAULTS.emissionColor]),
});
