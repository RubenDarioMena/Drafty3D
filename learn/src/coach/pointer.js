// "Show where": the second rung of the hint ladder. It points at the control the step needs
// (a pulsing outline) or at the spot in the 3D Viewport (a pulsing ring that follows the view).

export const TARGET_CLASS = 'coach-target';

export class Pointer {
  constructor(viewer, marker) {
    this.viewer = viewer;
    this.marker = marker;
    this.point = null;
    this.frame = 0;
  }

  /** Outlines elements until clear(); safe to call again after the editor re-renders. */
  outline(elements) {
    for (const element of elements) element?.classList.add(TARGET_CLASS);
  }

  /** A ring over a Blender-space point in the 3D Viewport, kept in place while the view moves. */
  showPoint(point) {
    this.point = point;
    this.marker.hidden = false;
    cancelAnimationFrame(this.frame);
    const follow = () => {
      if (!this.point) return;
      const pixel = this.viewer.project(this.point);
      this.marker.style.transform = `translate(${pixel.x}px, ${pixel.y}px)`;
      this.frame = requestAnimationFrame(follow);
    };
    follow();
  }

  clear() {
    this.point = null;
    cancelAnimationFrame(this.frame);
    this.marker.hidden = true;
    for (const element of document.querySelectorAll(`.${TARGET_CLASS}`)) element.classList.remove(TARGET_CLASS);
  }
}

/** Counts of how each step was solved: 0 alone, 1 with a hint, 2 shown where, 3 shown by the cursor. */
export function tally(levels) {
  const counts = { alone: 0, hinted: 0, shown: 0 };
  for (const level of levels ?? []) {
    if (level == null) continue;
    if (level === 0) counts.alone += 1;
    else if (level === 3) counts.shown += 1;
    else counts.hinted += 1;
  }
  return counts;
}

/** "6 on your own · 2 with a hint · 1 shown", leaving out the empty parts. */
export function tallyText(levels) {
  const { alone, hinted, shown } = tally(levels);
  return [
    alone && `${alone} on your own`,
    hinted && `${hinted} with a hint`,
    shown && `${shown} shown`,
  ].filter(Boolean).join(' · ');
}
