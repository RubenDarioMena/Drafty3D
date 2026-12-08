// Timeline: header with playback controls and frame range, a ruler and Blender 5's playhead.
// Forma has no animation data, so the playhead only moves the current frame number.
import { el, button, menuBar, setTip } from './ui.js';
import { numField } from './widgets.js';

const OFF = { title: 'Not available in Forma', description: 'Forma has no animation system yet.' };

export class Timeline {
  constructor(header, body) {
    this.header = header;
    this.body = body;
    this.frame = 1;
    this.start = 1;
    this.end = 250;
    this.playing = 0;
    this.ruler = el('canvas', { className: 'bl-tl-ruler' });
    this.playhead = el('div', { className: 'bl-playhead' }, [el('span', { className: 'bl-playhead-label' }), el('span', { className: 'bl-playhead-line' })]);
    body.append(this.ruler, this.playhead);
    this.buildHeader();
    new ResizeObserver(() => this.draw()).observe(body);
    const scrub = event => {
      const rect = this.ruler.getBoundingClientRect();
      this.setFrame(Math.round(this.frameAt(event.clientX - rect.left)));
    };
    let dragging = false;
    body.addEventListener('pointerdown', event => { if (event.button !== 0) return; dragging = true; body.setPointerCapture(event.pointerId); scrub(event); });
    body.addEventListener('pointermove', event => { if (dragging) scrub(event); });
    body.addEventListener('pointerup', () => { dragging = false; });
  }

  buildHeader() {
    const menus = el('div', { className: 'bl-menubar bl-menubar-sm' });
    menuBar(menus, [
      { label: 'Playback', items: () => [{ label: 'Sync', disabled: true, tip: OFF }, { label: 'Audio Scrubbing', checked: false, disabled: true }, { separator: true }, { label: 'Play In', disabled: true }] },
      { label: 'View', items: () => [{ label: 'Frame All', shortcut: 'Home', action: () => this.draw() }] },
      { label: 'Marker', items: () => [{ label: 'Add Marker', shortcut: 'M', disabled: true, tip: OFF }] },
    ]);
    const transport = el('div', { className: 'bl-hgroup bl-transport' }, [
      button({ icon: 'record', title: 'Auto Keying (not in Forma)', className: 'bl-hbtn', disabled: true }),
      button({ icon: 'keyframe', title: 'Keying Set', className: 'bl-hbtn', disabled: true, caret: true }),
      el('span', { className: 'bl-hsep' }),
      button({ icon: 'jumpStart', title: 'Jump to Endpoint', className: 'bl-hbtn', onClick: () => this.setFrame(this.start) }),
      button({ icon: 'keyPrev', title: 'Jump to Keyframe', className: 'bl-hbtn', disabled: true }),
      button({ icon: 'playReverse', title: 'Play Animation in Reverse', className: 'bl-hbtn', onClick: () => this.play(-1) }),
      (this.playButton = button({ icon: 'play', title: 'Play Animation (Space)', className: 'bl-hbtn', onClick: () => this.play(1) })),
      button({ icon: 'keyNext', title: 'Jump to Keyframe', className: 'bl-hbtn', disabled: true }),
      button({ icon: 'jumpEnd', title: 'Jump to Endpoint', className: 'bl-hbtn', onClick: () => this.setFrame(this.end) }),
      el('span', { className: 'bl-hsep' }),
      button({ icon: 'snapPlay', title: 'Snapping (not in Forma)', className: 'bl-hbtn', disabled: true, caret: true }),
    ]);
    this.frameField = numField({ value: this.frame, unit: 'INT', min: -1048574, max: 1048574, label: 'Current Frame', onChange: v => this.setFrame(v) });
    const startField = numField({ value: this.start, unit: 'INT', min: 0, label: 'Start', onChange: v => { this.start = v; this.draw(); } });
    const endField = numField({ value: this.end, unit: 'INT', min: 1, label: 'End', onChange: v => { this.end = v; this.draw(); } });
    const range = el('div', { className: 'bl-hgroup bl-range' }, [
      el('div', { className: 'bl-frame-field' }, this.frameField),
      button({ icon: 'stopwatch', title: 'Use Preview Range (not in Forma)', className: 'bl-hbtn', disabled: true }),
      el('div', { className: 'bl-labeled' }, [el('span', { textContent: 'Start' }), startField]),
      el('div', { className: 'bl-labeled' }, [el('span', { textContent: 'End' }), endField]),
    ]);
    const editor = button({ icon: 'timeline', title: 'Editor Type: Timeline', className: 'bl-editor-type', caret: true });
    setTip(editor, { title: 'Editor Type', description: 'Timeline' });
    this.header.replaceChildren(el('div', { className: 'bl-hgroup' }, [editor, menus]), el('div', { className: 'bl-hgroup bl-hcenter' }, transport), el('div', { className: 'bl-hgroup bl-hright' }, range));
  }

  play(direction) {
    if (this.playing) {
      cancelAnimationFrame(this.playing);
      this.playing = 0;
      this.playButton.setAttribute('aria-pressed', 'false');
      return;
    }
    this.playButton.setAttribute('aria-pressed', 'true');
    let last = performance.now();
    const tick = now => {
      if (now - last >= 1000 / 24) {
        last = now;
        let next = this.frame + direction;
        if (next > this.end) next = this.start;
        if (next < this.start) next = this.end;
        this.setFrame(next);
      }
      this.playing = requestAnimationFrame(tick);
    };
    this.playing = requestAnimationFrame(tick);
  }

  setFrame(frame) {
    this.frame = frame;
    this.frameField.update(frame);
    this.draw();
  }

  layout() {
    const width = this.body.clientWidth;
    const pad = 14;
    const span = Math.max(1, this.end - this.start + 4);
    return { pad, scale: (width - pad * 2) / span, origin: this.start - 0 };
  }
  frameAt(x) { const { pad, scale, origin } = this.layout(); return origin + (x - pad) / scale; }
  xAt(frame) { const { pad, scale, origin } = this.layout(); return pad + (frame - origin) * scale; }

  draw() {
    const width = this.body.clientWidth, height = this.body.clientHeight;
    if (!width || !height) return;
    const ratio = devicePixelRatio || 1;
    this.ruler.width = Math.round(width * ratio);
    this.ruler.height = Math.round(height * ratio);
    const ctx = this.ruler.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    // Scrubbing strip on top, darker body below (Blender 5 timeline).
    ctx.fillStyle = '#1d1d1d';
    ctx.fillRect(0, 0, width, 22);
    // Out-of-range shading.
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0, 22, Math.max(0, this.xAt(this.start)), height);
    ctx.fillRect(this.xAt(this.end), 22, width, height);
    const { scale } = this.layout();
    const steps = [1, 2, 3, 6, 12, 24, 48, 96, 192, 384, 768];
    const step = steps.find(value => value * scale >= 44) ?? 1000;
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const first = Math.ceil(this.frameAt(0) / step) * step;
    for (let frame = first; this.xAt(frame) < width; frame += step) {
      const x = Math.round(this.xAt(frame)) + 0.5;
      ctx.strokeStyle = '#161616';
      ctx.beginPath(); ctx.moveTo(x, 22); ctx.lineTo(x, height); ctx.stroke();
      ctx.fillStyle = '#a6a6a6';
      ctx.fillText(String(frame), x, 11);
    }
    const x = this.xAt(this.frame);
    this.playhead.style.transform = `translateX(${Math.round(x)}px)`;
    this.playhead.firstChild.textContent = String(this.frame);
  }
}
