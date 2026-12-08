import { Matrix4, Vector3 } from 'three';
import { mapPositions } from './simple-deform.js';

export const curveDefaults = Object.freeze({ object: null, deform_axis: 'POS_X' });

const tau = 2 * Math.PI;
const wrapAngle = angle => angle - tau * Math.round(angle / tau);

// Sample the flat, untilted, unit-radius Bezier paths used in the lessons.
// The cyclic Blender bevel path begins with the span from the last knot to the first.
function pathSamples({ points, cyclic, resolution }) {
  const samples = [];
  for (let span = cyclic ? -1 : 0; span < points.length - 1; span++) {
    const a = points.at(span), b = points[span + 1];
    for (let i = 0; i < resolution; i++) {
      const t = i / resolution, u = 1 - t;
      samples.push(a.co.map((x, j) => u ** 3 * x + 3 * u * u * t * a.right[j]
        + 3 * u * t * t * b.left[j] + t ** 3 * b.co[j]));
    }
  }
  samples.push(cyclic ? samples[0] : points.at(-1).co);
  const lengths = [0], directions = [];
  for (let i = 1; i < samples.length; i++) {
    const dx = samples[i][0] - samples[i - 1][0], dy = samples[i][1] - samples[i - 1][1];
    lengths.push(lengths.at(-1) + Math.hypot(dx, dy));
    directions.push(Math.atan2(dy, dx));
  }
  const tangent = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const angles = samples.map((_, i) => {
    if (!cyclic && i === 0) return tangent(points[0].co, points[0].right);
    if (!cyclic && i === directions.length) return tangent(points.at(-1).left, points.at(-1).co);
    const before = directions.at(i - 1), after = directions[i % directions.length];
    return before + wrapAngle(after - before) / 2;
  });
  return { samples, lengths, angles };
}

export function evaluateCurve(mesh, { object, deform_axis, targets }) {
  if (object == null) return mesh;
  const target = targets?.find(helper => helper.name === object);
  if (!target?.spline) throw new RangeError('Missing Bezier spline for ' + object);
  if (!['POS_X', 'NEG_Y'].includes(deform_axis)) throw new RangeError('Unsupported Curve axis');
  const { samples, lengths, angles } = pathSamples(target.spline);
  const length = lengths.at(-1);
  if (!(length > 0)) throw new RangeError('Empty Curve path');
  // matrix maps mesh-local coordinates into the target's local space (row-major).
  const matrix = new Matrix4().set(...target.spline.meshToCurve.flat());
  const inverse = matrix.clone().invert();
  return mapPositions(mesh, point => {
    const p = new Vector3().fromArray(point).applyMatrix4(matrix);
    const negativeY = deform_axis === 'NEG_Y';
    let distance = negativeY ? -p.y : p.x;
    if (target.spline.cyclic) distance -= length * Math.floor(distance / length);
    let i = 0;
    while (i < samples.length - 2 && lengths[i + 1] < distance) i++;
    const t = (distance - lengths[i]) / (lengths[i + 1] - lengths[i]);
    const a = samples[i], b = samples[i + 1];
    const turn = angles[i] + Math.max(0, Math.min(1, t)) * wrapAngle(angles[i + 1] - angles[i]);
    const lateral = negativeY ? -p.x : p.y;
    p.set(a[0] + (b[0] - a[0]) * t - lateral * Math.sin(turn),
      a[1] + (b[1] - a[1]) * t + lateral * Math.cos(turn),
      a[2] + (negativeY ? -p.z : p.z));
    return p.applyMatrix4(inverse).toArray(point);
  });
}
