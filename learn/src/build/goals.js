// Free-build goals are judged on the scene the learner made, not on the clicks that made it:
// any order, any tool, with a tolerance a careful learner can hit by typing numbers.
import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three';

const SIZE = 0.02; // 2 cm on lengths
const HEIGHT = 0.01; // 1 cm on heights: resting on the floor or on a part
const near = (value, wanted, tolerance) => Math.abs(value - wanted) <= tolerance + 1e-9;
const radians = degrees => degrees * Math.PI / 180;

/** World-space parts of a Forma scene: name, location, rotation (degrees, Blender XYZ) and bounds. */
export function partsOf(engine) {
  return engine.meshes().map(mesh => {
    const matrix = new Matrix4().compose(new Vector3(...mesh.location),
      new Quaternion().setFromEuler(new Euler(...mesh.rotation.map(radians), 'ZYX')), new Vector3(...mesh.scale));
    const box = new Box3();
    const point = new Vector3();
    for (let index = 0; index < mesh.positions.length; index += 3) {
      box.expandByPoint(point.fromArray(mesh.positions, index).applyMatrix4(matrix));
    }
    return { name: mesh.name, location: mesh.location, rotation: mesh.rotation, scale: mesh.scale,
      min: box.min.toArray(), max: box.max.toArray(), size: box.getSize(new Vector3()).toArray() };
  });
}

const fmt = value => `${Number(value.toFixed(2))} m`;
const sizeText = part => part.size.map(fmt).join(' × ');
const center = (part, axis) => (part.min[axis] + part.max[axis]) / 2;

/** The bench of the level 1 free build. Each goal says what is missing, in the learner's words. */
export const BENCH = {
  key: 'basics/free-bench',
  file: 'bench',
  title: 'Free build: a park bench',
  intro: 'Build the bench in the blueprint, in any order and with any tool. Type exact numbers with G, R and S, or fix them in Adjust Last Operation.',
  blueprint: [
    ['Seat', '1.6 × 0.4 × 0.06 m, top at 0.45 m'],
    ['Two legs', '0.06 × 0.4 m, floor to seat, under each end'],
    ['Backrest', '1.6 m long, along a long edge of the seat, tilted 10° to 20°'],
    ['Name', 'Call the seat “Seat” (F2)'],
  ],
  hints: {
    seat: ['A cube starts 2 m wide. Scale it, then move it up.', 'Add ▸ Mesh ▸ Cube, then S X 0.8, S Y 0.2, S Z 0.03 and G Z 0.42.'],
    legs: ['Duplicate the seat with Shift D, then scale and move the copy. Do it twice.', 'From a new cube: S X 0.03, S Y 0.2, S Z 0.195, then G Z 0.195 and G X 0.7 (−0.7 for the other leg).'],
    back: ['Copy the seat, make it thin and tall, stand it on the back edge and tilt it with R X.', 'Shift D, S Y 0.1, S Z 5, G Z 0.18, G Y 0.18 and R X 15.'],
    name: ['Select the seat and press F2, or double-click it in the Outliner.', 'F2, type Seat, Enter.'],
  },
};

function findSeat(parts) {
  return parts.find(part => near(part.size[0], 1.6, SIZE) && near(part.size[1], 0.4, SIZE) &&
    near(part.size[2], 0.06, SIZE) && near(part.max[2], 0.45, HEIGHT));
}

/** One result per goal: { id, label, done, detail }. */
export function judgeBench(parts) {
  const seat = findSeat(parts);
  const closest = parts.find(part => near(part.size[0], 1.6, 0.3)) ?? parts[0];
  const seatGoal = { id: 'seat', label: 'Seat', done: Boolean(seat),
    detail: seat ? 'Seat: right size, right height.'
      : closest ? `Closest part is ${sizeText(closest)}, top at ${fmt(closest.max[2])}.` : 'Nothing in the scene yet.' };

  const others = parts.filter(part => part !== seat);
  const legs = seat ? others.filter(part => near(part.min[2], 0, HEIGHT) && near(part.max[2], seat.min[2], HEIGHT) &&
    center(part, 0) > seat.min[0] && center(part, 0) < seat.max[0] &&
    center(part, 1) > seat.min[1] && center(part, 1) < seat.max[1]) : [];
  const sides = new Set(legs.map(leg => Math.sign(center(leg, 0) - center(seat, 0))));
  const legsDone = legs.length >= 2 && sides.has(1) && sides.has(-1);
  const legsGoal = { id: 'legs', label: 'Two legs', done: legsDone,
    detail: !seat ? 'Legs go under the seat: make the seat first.'
      : legsDone ? 'Legs: on the floor, touching the seat, one at each end.'
        : legs.length ? 'One leg is right. Put another under the other end.'
          : `A leg stands on the floor (bottom at 0 m) and reaches the seat (top at ${fmt(seat.min[2])}).` };

  const back = seat ? others.filter(part => !legs.includes(part)).find(part => {
    const tilt = Math.abs(part.rotation[0]);
    return near(part.size[0], 1.6, SIZE) && tilt >= 10 - 0.5 && tilt <= 20 + 0.5 &&
      near(part.min[2], seat.max[2], 0.02) && Math.abs(center(part, 1) - center(seat, 1)) >= 0.1;
  }) : null;
  const leaning = seat ? others.find(part => near(part.size[0], 1.6, SIZE) && part.min[2] > seat.min[2]) : null;
  const backGoal = { id: 'back', label: 'Backrest', done: Boolean(back),
    detail: !seat ? 'The backrest sits on the seat: make the seat first.'
      : back ? 'Backrest: on the edge, tilted.'
        : leaning ? `The backrest is tilted ${Number(Math.abs(leaning.rotation[0]).toFixed(1))}° around X, bottom at ${fmt(leaning.min[2])}, ${fmt(Math.abs(center(leaning, 1) - center(seat, 1)))} from the seat's middle.`
          : 'Make a 1.6 m long part, stand it on a long edge of the seat and tilt it 10° to 20° around X.' };

  const named = parts.find(part => part.name === 'Seat');
  const nameGoal = { id: 'name', label: 'Name', done: Boolean(seat && named === seat),
    detail: seat && named === seat ? 'The seat is called “Seat”.'
      : named ? 'Something is called “Seat”, but it is not the seat.' : 'Rename the seat to “Seat”.' };

  return [seatGoal, legsGoal, backGoal, nameGoal];
}
