// Desktop (mouse and keyboard) or touch. The course is built for a desktop with a mouse first;
// phones keep the touch wording and gestures they had.

/** A mouse or trackpad drives the page (CSS `pointer: fine`). */
export function isDesktop() {
  return typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
}

const HINTS = {
  orbit: {
    touch: 'Drag to orbit · two fingers to pan · pinch to zoom',
    desktop: 'Middle-drag to orbit · Shift + middle-drag to pan · scroll to zoom (left-drag orbits too)',
  },
  trace: {
    touch: 'Trace the dotted line with one finger, starting at the dot',
    desktop: 'Drag along the dotted line with the mouse, starting at the dot',
  },
  knife: {
    touch: 'Tap the numbered dots in order, then press ⏎ Enter',
    desktop: 'Click the numbered dots in order, then press Enter',
  },
  'nav.orbit': { touch: 'Drag further to turn the view', desktop: 'Drag further with the middle mouse button to turn the view' },
  'nav.zoom': { touch: 'Pinch or scroll a bit more', desktop: 'Scroll a few more clicks' },
  'nav.pan': {
    touch: 'Two fingers (or right-drag) slide the view without turning it',
    desktop: 'Hold Shift and drag with the middle mouse button (or right-drag): the view slides without turning',
  },
};

/** A message in the words of the device in use. */
export function hint(key) {
  const entry = HINTS[key];
  return entry ? entry[isDesktop() ? 'desktop' : 'touch'] : key;
}

// Recorded lesson texts speak to a phone ("Tap the cube"). On a desktop the same sentence says click.
const DESKTOP_WORDS = [
  [/Pinch outward with two fingers, or roll the mouse wheel\./g, 'Roll the mouse wheel forward.'],
  [/Drag with two fingers, or Shift and the middle mouse button\./g, 'Hold Shift and drag with the middle mouse button.'],
  [/Drag with one finger \(or the middle mouse button\) across the view\./g, 'Drag across the view with the middle mouse button.'],
  [/Turn on the ⇧ Shift key, then tap/g, 'Hold Shift and click'],
  [/Double-tap/g, 'Double-click'],
  [/double-tap/g, 'double-click'],
  [/\bTap\b/g, 'Click'],
  [/\btap\b/g, 'click'],
  [/\bTaps\b/g, 'Clicks'],
];

export function forDevice(text) {
  if (!text || !isDesktop()) return text;
  return DESKTOP_WORDS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}
