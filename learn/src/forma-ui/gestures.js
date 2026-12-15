// Touch and mouse on the viewport. Everything goes through the engine contract:
// view.orbit/pan/dolly, engine.pick/selectBox and TransformSession (PLAN_TECNICO_FORMA §3.2–3.5).
//
// Touch (and a mouse on the phone layout):
//   1 finger tap ........ select (pick), empty space deselects
//   1 finger drag ....... orbit; with Move/Rotate/Scale active and a selection, transforms it
//   2 fingers ........... pan + pinch zoom
//   mouse: wheel zooms, right/middle drag (or Shift+drag) pans
//
// Mouse on the desktop layout, as Blender's defaults:
//   left click .......... select; Shift toggles; empty space deselects
//   left drag ........... box select (Shift adds, Ctrl removes); with Move/Rotate/Scale, transforms
//   middle drag ......... orbit; Shift pans; Ctrl zooms. Alt + left drag does the same (no middle button)
//   wheel ............... zoom
//   right click ......... context menu

const TAP_SLOP = 8;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function attachGestures(canvas, { engine, view, transformKind, hasSelection, onError,
  desktop = false, onContextMenu = () => {}, boxOverlay = null, busy = () => false }) {
  const pointers = new Map();
  let state = null; // { kind: 'pending'|'orbit'|'pan'|'zoom'|'transform'|'box'|'menu'|'two'|'idle', ... }
  let session = null;
  let last = null;
  let pinch = null;

  const position = event => {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };
  const metrics = () => {
    const [a, b] = [...pointers.values()];
    return { center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], span: Math.max(1, distance(a, b)) };
  };
  const cancelSession = () => { if (session) { session.cancel(); session = null; } };
  const showBox = (from, to) => {
    if (!boxOverlay) return;
    if (!to) { boxOverlay.hidden = true; return; }
    Object.assign(boxOverlay.style, { left: `${Math.min(from[0], to[0])}px`, top: `${Math.min(from[1], to[1])}px`,
      width: `${Math.abs(to[0] - from[0])}px`, height: `${Math.abs(to[1] - from[1])}px` });
    boxOverlay.hidden = false;
  };

  /** Desktop mouse: what a press does, by button and modifier keys. */
  const mouseState = (event, point) => {
    const navigate = event.button === 1 || (event.button === 0 && event.altKey);
    if (navigate) return { kind: event.ctrlKey ? 'zoom' : event.shiftKey ? 'pan' : 'orbit', start: point };
    if (event.button === 2) return { kind: 'menu', start: point };
    if (event.button === 0) return { kind: 'pending', start: point, shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey };
    return null;
  };

  canvas.addEventListener('pointerdown', event => {
    if (busy()) return;
    const desktopMouse = desktop && event.pointerType === 'mouse';
    if (desktopMouse && event.button === 1) event.preventDefault(); // no autoscroll
    canvas.setPointerCapture(event.pointerId);
    const point = position(event);
    pointers.set(event.pointerId, point);
    last = point;
    if (desktopMouse) {
      state = mouseState(event, point);
      return;
    }
    if (pointers.size === 1) {
      const panButton = event.pointerType === 'mouse' && (event.button === 1 || event.button === 2 || event.shiftKey);
      state = { kind: 'pending', start: point, pan: panButton };
    } else if (pointers.size === 2) {
      cancelSession();
      state = { kind: 'two' };
      pinch = metrics();
    }
  });

  canvas.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const point = position(event);
    pointers.set(event.pointerId, point);
    if (!state) return;

    if (state.kind === 'pending' && distance(point, state.start) > TAP_SLOP) {
      const kind = transformKind();
      if (state.pan) state.kind = 'pan';
      else if (kind && hasSelection()) {
        try {
          session = engine.beginTransform(kind, state.start, { view });
          state.kind = 'transform';
        } catch (error) { onError(error); state.kind = desktop ? 'box' : 'orbit'; }
      } else state.kind = desktop && event.pointerType === 'mouse' ? 'box' : 'orbit';
    }
    if (state.kind === 'menu' && distance(point, state.start) > TAP_SLOP) state.kind = 'pan';

    const dx = point[0] - last[0], dy = point[1] - last[1];
    if (state.kind === 'orbit') view.orbit(-dx, dy);
    else if (state.kind === 'pan') view.pan(dx, dy);
    else if (state.kind === 'zoom') view.dolly(dy * 0.01);
    else if (state.kind === 'box') showBox(state.start, point);
    else if (state.kind === 'transform') session.update(point, {});
    else if (state.kind === 'two' && pointers.size === 2) {
      const next = metrics();
      view.pan(next.center[0] - pinch.center[0], next.center[1] - pinch.center[1]);
      view.dolly(Math.log(next.span / pinch.span));
      pinch = next;
    }
    last = point;
  });

  const release = event => {
    if (!pointers.has(event.pointerId)) return;
    const cancelled = event.type === 'pointercancel';
    const point = position(event);
    pointers.delete(event.pointerId);
    if (!state) return;
    try {
      if (state.kind === 'pending' && !cancelled && pointers.size === 0 && !state.pan) {
        const hit = engine.pick(view, state.start, { radius: 18, toggle: Boolean(state.shift) });
        if (!hit && !state.shift) engine.selectAll('DESELECT');
      }
      if (state.kind === 'box') {
        showBox();
        if (!cancelled) engine.selectBox(view, [...state.start, ...point], { extend: state.shift, subtract: state.ctrl });
      }
      if (state.kind === 'menu' && !cancelled) onContextMenu(state.start, event);
      if (state.kind === 'transform') {
        if (cancelled) session.cancel(); else session.confirm();
        session = null;
      }
    } catch (error) { onError(error); session = null; }
    if (pointers.size === 0) state = null;
    else state = { kind: 'idle' }; // second finger lifted: wait until the last one is up
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('auxclick', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    if (busy()) return;
    view.dolly(-event.deltaY * 0.0015);
  }, { passive: false });
}
