// Recorded Blender views ({ position, target, up?, fov | ortho }, Blender Z-up) as FormaView states.
import { orthoHalfHeight } from '../camera.js';

const DEG = 180 / Math.PI;
const AXIS_VIEWS = [
  ['FRONT', [0, -1, 0]], ['BACK', [0, 1, 0]], ['RIGHT', [1, 0, 0]], ['LEFT', [-1, 0, 0]], ['TOP', [0, 0, 1]], ['BOTTOM', [0, 0, -1]],
];

/** Which axis view a recorded camera looks along, or null for a free (User) view. */
export function axisView(record) {
  const d = record.position.map((value, i) => value - record.target[i]);
  const length = Math.hypot(...d) || 1;
  const found = AXIS_VIEWS.find(([, axis]) => axis.every((value, i) => Math.abs(d[i] / length - value) < 1e-3));
  return found?.[0] ?? null;
}

/**
 * The FormaView state for a recorded camera. FormaView's orbit puts the eye at
 * pivot + distance · (sin az cos el, −cos az cos el, sin el), and its fov follows the same
 * "square render" convention as the recorded fov (learn/src/camera.js).
 */
export function viewState(record, aspect = 1) {
  const d = record.position.map((value, i) => value - record.target[i]);
  const distance = Math.hypot(...d) || 1;
  const [x, y, z] = d.map(value => value / distance);
  const elevation = Math.asin(Math.max(-1, Math.min(1, z))) * DEG;
  // Straight down or up, the turn comes from viewUp (the recorded screen-up) instead.
  const azimuth = Math.hypot(x, y) > 1e-9 ? Math.atan2(x, -y) * DEG : 0;
  const axis = axisView(record);
  const state = { pivot: [...record.target], distance, azimuth, elevation, viewUp: undefined, projection: 'PERSP' };
  if (axis) state.viewUp = ['TOP', 'BOTTOM'].includes(axis) ? [...(record.up ?? (axis === 'TOP' ? [0, 1, 0] : [0, -1, 0]))] : [0, 0, 1];
  if (record.ortho != null) Object.assign(state, { projection: 'ORTHO', orthoScale: 2 * orthoHalfHeight(record.ortho, aspect) });
  if (record.fov != null) state.fov = record.fov;
  return { state, axis };
}

const lerp = (a, b, t) => a + (b - a) * t;
const turn = (a, b, t) => a + ((((b - a) % 360) + 540) % 360 - 180) * t;

/** A state between two FormaView states (t in 0..1), turning the short way round. */
export function blendViews(from, to, t) {
  const state = {
    pivot: from.pivot.map((value, i) => lerp(value, to.pivot[i], t)),
    distance: Math.exp(lerp(Math.log(from.distance), Math.log(to.distance), t)),
    azimuth: turn(from.azimuth, to.azimuth, t),
    elevation: lerp(from.elevation, to.elevation, t),
    fov: lerp(from.fov ?? to.fov ?? 50, to.fov ?? from.fov ?? 50, t),
  };
  if (t >= 1) return { ...state, viewUp: to.viewUp, projection: to.projection, orthoScale: to.orthoScale ?? from.orthoScale };
  return { ...state, viewUp: undefined, projection: from.projection === 'ORTHO' && to.projection === 'ORTHO' ? 'ORTHO' : 'PERSP', orthoScale: lerp(from.orthoScale ?? 10, to.orthoScale ?? from.orthoScale ?? 10, t) };
}

/** Puts a state on a FormaView. */
export function applyViewState(view, state) {
  for (const key of ['pivot', 'distance', 'azimuth', 'elevation', 'fov', 'projection', 'orthoScale']) if (state[key] !== undefined) view.state[key] = state[key];
  view.state.viewUp = state.viewUp;
  view.updateMatrices();
}

/** The current state of a FormaView, in the shape viewState returns. */
export function currentViewState(view) {
  const { pivot, distance, azimuth, elevation, fov, viewUp, projection, orthoScale } = view.state;
  return { pivot: [...pivot], distance, azimuth, elevation, fov, viewUp: viewUp && [...viewUp], projection, orthoScale };
}
