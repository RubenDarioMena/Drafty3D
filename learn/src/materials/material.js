const DEFAULTS = {
  name: 'Material',
  baseColor: [0.8, 0.8, 0.8, 1],
  metallic: 0,
  roughness: 0.5,
  emissionColor: [1, 1, 1],
  emissionStrength: 0,
  alpha: 1,
  blendMode: 'OPAQUE',
};

/** Blender Principled BSDF values used by FlashCraft's scene and GLTF IO. */
export class PrincipledMaterial {
  constructor(values = {}) {
    Object.assign(this, DEFAULTS, values);
    this.baseColor = Array.from(values.baseColor ?? DEFAULTS.baseColor);
    this.emissionColor = Array.from(values.emissionColor ?? DEFAULTS.emissionColor);
    if (values.baseColorTexture) {
      const image = values.baseColorTexture.image;
      this.baseColorTexture = {
        ...values.baseColorTexture,
        image: image ? {
          ...image,
          bytes: image.bytes instanceof Uint8Array ? image.bytes.slice() : new Uint8Array(image.bytes ?? image.data ?? []),
        } : undefined,
        interpolation: values.baseColorTexture.interpolation ?? 'Linear',
      };
    }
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
