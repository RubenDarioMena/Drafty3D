// The reference replay of a lesson: its starting document, the Forma plan of every step and the
// saved design after every step. Watch jumps between saved states and replays plans on the live
// engine; Your turn compares the learner's engine with the state after the current step.
import { FormaEngine } from '../forma/index.js';
import { lessonDocument } from './scene.js';
import { applyPlan, stepPlan } from './steps.js';

/**
 * @param {object} timeline - a lesson timeline.json
 * @param {Map<string, number[][][]>} triangles - the step-00.glb triangles per object (Blender space)
 * @param {object} menus - menuIndex(blender-ui.json)
 * @returns {{ states: string[], plans: object[], reference: FormaEngine }} states[i] is the design
 *   before step i (states[steps.length] after the last one).
 */
export function replayLesson(timeline, triangles, menus) {
  const { document } = lessonDocument(timeline, triangles);
  const reference = new FormaEngine(document);
  const states = [reference.saveDesign()];
  const plans = [];
  timeline.steps.forEach((step, index) => {
    const plan = stepPlan(reference, timeline, index, { menus });
    applyPlan(reference, plan);
    plans.push(plan);
    states.push(reference.saveDesign());
  });
  return { states, plans, reference };
}

/** A design's engine, kept for comparisons (one engine, reloaded on demand). */
export class ReferenceStates {
  constructor(states) {
    this.states = states;
    this.engine = new FormaEngine();
    this.loaded = -1;
  }

  at(index) {
    const clamped = Math.max(0, Math.min(this.states.length - 1, index));
    if (this.loaded !== clamped) { this.engine.loadDesign(this.states[clamped]); this.loaded = clamped; }
    return this.engine;
  }
}

/**
 * Brings an engine to the state before step `index` with the history its plan needs: loading a
 * design clears the history, so a step that adjusts the last operation (redo) replays from the
 * step that ran that operation.
 */
export function seekStep(engine, states, plans, index) {
  let start = index;
  while (start > 0 && plans[start]?.redo && !plans[start].commands.length) start -= 1;
  engine.loadDesign(states[start]);
  for (let step = start; step < index; step++) applyPlan(engine, plans[step]);
}
