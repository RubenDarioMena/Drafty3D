// 2D overlays drawn over the WebGL canvas: 3D cursor, object origins and the navigation gizmo
// (the X/Y/Z bubbles in the top-right corner). All positions come from the engine's FormaView.

const AXES = [
  { axis: [1, 0, 0], label: 'X', color: '#ff3352', dark: '#9c2a3b', view: 'RIGHT' },
  { axis: [0, 1, 0], label: 'Y', color: '#8bdc00', dark: '#5a8a12', view: 'BACK' },
  { axis: [0, 0, 1], label: 'Z', color: '#2890ff', dark: '#2a5fa0', view: 'TOP' },
];
const NEGATIVE = { RIGHT: 'LEFT', BACK: 'FRONT', TOP: 'BOTTOM' };
const dot = (a, b) => a[0] * b.x + a[1] * b.y + a[2] * b.z;

export class Hud {
  constructor(canvas, view) {
    this.canvas = canvas;
    this.view = view;
    this.ctx = canvas.getContext('2d');
  }

  resize(width, height, ratio) {
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.ratio = ratio;
  }

  draw({ cursor, origins, showCursor, showOrigins }) {
    const { ctx, ratio } = this;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (showOrigins) for (const origin of origins) {
      if (!origin.selected || !origin.location) continue;
      const p = this.view.worldToScreen(origin.location);
      if (!p.visible) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = origin.active ? '#ffaa40' : '#f15800';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#000';
      ctx.stroke();
    }
    if (showCursor && cursor) this.drawCursor(cursor);
  }

  drawCursor(cursor) {
    const p = this.view.worldToScreen(cursor);
    if (!p.visible) return;
    const { ctx } = this;
    const r = 10;
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, i * Math.PI / 4, (i + 1) * Math.PI / 4);
      ctx.strokeStyle = i % 2 ? '#ffffff' : '#e02020';
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#000';
    ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(p.x + dx * (r - 5), p.y + dy * (r - 5));
      ctx.lineTo(p.x + dx * (r + 6), p.y + dy * (r + 6));
    }
    ctx.stroke();
  }
}

/** Navigation gizmo: draws the axis bubbles, snaps to axis views on click and orbits on drag. */
export class NavGizmo {
  constructor(canvas, view, { onView, onOrbit }) {
    this.canvas = canvas;
    this.view = view;
    this.ctx = canvas.getContext('2d');
    this.size = 92;
    this.hover = null;
    this.hoverArea = false;
    this.items = [];
    this.onView = onView;
    canvas.width = canvas.height = Math.round(this.size * (devicePixelRatio || 1));
    canvas.style.width = canvas.style.height = `${this.size}px`;

    let drag = null;
    canvas.addEventListener('pointerdown', event => {
      canvas.setPointerCapture(event.pointerId);
      drag = { x: event.clientX, y: event.clientY, moved: false, hit: this.hitTest(event) };
      event.preventDefault();
    });
    canvas.addEventListener('pointermove', event => {
      if (drag) {
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        drag.moved = true;
        onOrbit(dx, dy);
        drag.x = event.clientX; drag.y = event.clientY;
        return;
      }
      const hit = this.hitTest(event);
      if (hit?.view !== this.hover?.view || !this.hoverArea) { this.hover = hit; this.hoverArea = true; this.draw(); }
    });
    const end = () => {
      if (drag && !drag.moved && drag.hit) {
        // Clicking the axis you are already looking down flips to the opposite side (Blender).
        const current = this.currentAxisView();
        onView(current === drag.hit.view ? (NEGATIVE[drag.hit.view] ?? Object.keys(NEGATIVE).find(key => NEGATIVE[key] === drag.hit.view)) : drag.hit.view);
      }
      drag = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', () => { drag = null; });
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.hoverArea = false; this.draw(); });
  }

  currentAxisView() {
    const f = this.view.forward;
    const all = [['RIGHT', [-1, 0, 0]], ['LEFT', [1, 0, 0]], ['BACK', [0, -1, 0]], ['FRONT', [0, 1, 0]], ['TOP', [0, 0, -1]], ['BOTTOM', [0, 0, 1]]];
    const match = all.find(([, d]) => dot(d, f) > 0.9999);
    return match?.[0] ?? null;
  }

  hitTest(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    let best = null;
    for (const item of this.items) {
      const d = Math.hypot(item.x - x, item.y - y);
      if (d <= item.r + 2 && (!best || item.depth < best.depth)) best = item;
    }
    return best;
  }

  draw() {
    const { ctx, size, view } = this;
    const ratio = this.canvas.width / size;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const c = size / 2, len = size / 2 - 12, r = 8.5;
    if (this.hoverArea) {
      ctx.beginPath();
      ctx.arc(c, c, size / 2 - 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fill();
    }
    const items = [];
    for (const axis of AXES) {
      for (const sign of [1, -1]) {
        const dir = axis.axis.map(v => v * sign);
        items.push({
          ...axis, sign, view: sign > 0 ? axis.view : NEGATIVE[axis.view],
          x: c + dot(dir, view.right) * len, y: c - dot(dir, view.up) * len, depth: dot(dir, view.forward), r,
        });
      }
    }
    items.sort((a, b) => b.depth - a.depth); // far first
    for (const item of items) {
      if (item.sign > 0) {
        ctx.beginPath();
        ctx.moveTo(c, c);
        ctx.lineTo(item.x, item.y);
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    for (const item of items) {
      const hovered = this.hover && this.hover.view === item.view;
      ctx.beginPath();
      ctx.arc(item.x, item.y, item.r, 0, Math.PI * 2);
      if (item.sign > 0) {
        ctx.fillStyle = item.color;
        ctx.fill();
        if (hovered) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
        ctx.fillStyle = '#000';
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.label, item.x, item.y + 0.5);
      } else {
        ctx.fillStyle = hovered ? item.color : `${item.dark}99`;
        ctx.fill();
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        if (hovered) {
          ctx.fillStyle = '#000';
          ctx.font = 'bold 10px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`-${item.label}`, item.x, item.y + 0.5);
        }
      }
    }
    this.items = items;
  }
}
