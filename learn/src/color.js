// Blender's color picker: Hue, Saturation and Value are in display space (sRGB); the material stores
// scene-linear RGB. A base color [0, 0.8, 0.9] in HSV is #E52E2E on screen and [0.787, 0.027, 0.027] linear.

export function hsvToRgb([h, s, v]) {
  const hue = ((h % 1) + 1) % 1 * 6;
  const sector = Math.floor(hue);
  const f = hue - sector;
  const p = v * (1 - s);
  const q = v * (1 - s * f);
  const t = v * (1 - s * (1 - f));
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][sector % 6];
}

export const srgbToLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Scene-linear RGB of a color set with Blender's HSV dials. */
export function hsvToLinear(hsv) {
  return hsvToRgb(hsv).map(srgbToLinear);
}

/** The Hex text Blender shows under the dials (gamma corrected). */
export function hsvToHex(hsv) {
  return `#${hsvToRgb(hsv).map(c => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}
