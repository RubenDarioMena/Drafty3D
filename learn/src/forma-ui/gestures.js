// Touch and mouse on the viewport. Everything goes through the engine contract:
// view.orbit/pan/dolly, engine.pick and TransformSession (PLAN_TECNICO_FORMA §3.2–3.5).
//
//   1 finger tap ........ select (pick), empty space deselects
//   1 finger drag ....... orbit; with Move/Rotate/Scale active and a selection, transforms it
//   2 fingers ........... pan + pinch zoom
//   mouse: wheel zooms, right/middle drag (or Shift+drag) pans

const TAP_SLOP = 8;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function attachGestures(canvas, { engine, view, transformKind, hasSelection, onError }) {
  const pointers = new Map();
  let state = null; // { kind: 'pending'|'orbit'|'pan'|'transform'|'two'|'idle', ... }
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

  canvas.addEventListener('pointerdown', event => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, position(event));
    if (pointers.size === 1) {
      const panButton = event.pointerType === 'mouse' && (event.button === 1 || event.button === 2 || event.shiftKey);
      state = { kind: 'pending', start: position(event), pan: panButton };
      last = position(event);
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
        } catch (error) { onError(error); state.kind = 'orbit'; }
      } else state.kind = 'orbit';
    }

    const dx = point[0] - last[0], dy = point[1] - last[1];
    if (state.kind === 'orbit') view.orbit(-dx, dy);
    else if (state.kind === 'pan') view.pan(dx, dy);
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
    pointers.delete(event.pointerId);
    if (!state) return;
    if (state.kind === 'pending' && !cancelled && pointers.size === 0 && !state.pan) {
      try {
        const hit = engine.pick(view, state.start, { radius: 18 });
        if (!hit) engine.selectAll('DESELECT');
      } catch (error) { onError(error); }
    }
    if (state.kind === 'transform') {
      try { if (cancelled) session.cancel(); else session.confirm(); } catch (error) { onError(error); }
      session = null;
    }
    if (pointers.size === 0) state = null;
    else state = { kind: 'idle' }; // second finger lifted: wait until the last one is up
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    view.dolly(-event.deltaY * 0.0015);
  }, { passive: false });
}
