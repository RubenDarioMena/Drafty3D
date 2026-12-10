// Forma's rotate operators took radians in one engine version and degrees in another, under the same
// "ROTATION" unit. Ask the engine once, and convert from degrees, which is what the learner types.
import { FormaEngine } from '../forma/index.js';

let degreesIn = null;

export function anglesInDegrees() {
  if (degreesIn === null) {
    const probe = new FormaEngine();
    probe.execute('mesh.primitive_cube_add', {});
    probe.execute('transform.rotate', { value: 1, orient_axis: 'Z', orient_type: 'GLOBAL' });
    degreesIn = Math.abs(probe.state.objects[0].rotation[2] - 1) < 1e-6;
  }
  return degreesIn;
}

/** An operator's angle parameter for a number of degrees. */
export const angleParam = degrees => anglesInDegrees() ? degrees : degrees * Math.PI / 180;
/** An operator's angle parameter, in degrees. */
export const angleDegrees = value => anglesInDegrees() ? value : value * 180 / Math.PI;
