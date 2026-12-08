// Spec checkers for the Forma agent bench. Every length is in millimetres.
import { FormaEngine } from '../../learn/src/forma/index.js';
import { clearance, diagnose } from '../../learn/src/forma-agent/index.js';

const MM = 1000;

function within(measured, expected, tol) {
  if (expected === null || expected === undefined) return true;
  if (Array.isArray(expected)) return measured >= expected[0] - tol && measured <= expected[1] + tol;
  return Math.abs(measured - expected) <= tol;
}

const show = value => Number.isFinite(value) ? +value.toFixed(3) : value;

/** Check a saved design against a task. Returns { pass, failures, measured }. */
export function checkDesign(task, designText) {
  const engine = new FormaEngine();
  engine.loadDesign(designText);
  const names = new Set(engine.snapshot().objects.map(({ name }) => name));
  const meshes = new Map(), reports = new Map();
  const mesh = name => {
    if (!meshes.has(name)) meshes.set(name, engine.evaluatedMesh(name));
    return meshes.get(name);
  };
  const report = name => {
    if (!reports.has(name)) reports.set(name, diagnose(mesh(name)));
    return reports.get(name);
  };

  const failures = [], measured = {};
  const fail = (check, message) => failures.push(`${check.object ?? `${check.a} ${check.b}`}: ${message}`);
  for (const check of task.checks) {
    const missing = [check.object, check.a, check.b].filter(name => name && !names.has(name));
    if (missing.length) {
      fail(check, `missing object ${missing.join(', ')}`);
      continue;
    }
    if (check.object) {
      const d = report(check.object);
      const size = d.size.map(length => length * MM);
      const min = d.bbox ? d.bbox.min.map(value => value * MM) : [NaN, NaN, NaN];
      const volume = d.volume * MM ** 3;
      measured[check.object] = { solid: d.solid, shells: d.shells, genus: d.genus,
        size: size.map(show), min: min.map(show), volume: show(volume) };
      if (check.solid && !d.solid) {
        fail(check, `not solid (boundary=${d.boundaryEdges} nonManifold=${d.nonManifoldEdges} ` +
          `flipped=${d.flippedEdges} degenerate=${d.degenerateFaces})`);
      }
      if (check.shells !== undefined && d.shells !== check.shells) fail(check, `shells=${d.shells}, expected ${check.shells}`);
      if (check.genus !== undefined && d.genus !== check.genus) fail(check, `genus=${d.genus}, expected ${check.genus}`);
      const tol = check.tol ?? 0.1;
      if (check.size && !check.size.every((expected, axis) => within(size[axis], expected, tol))) {
        fail(check, `size=[${size.map(show)}], expected [${check.size.map(v => JSON.stringify(v))}] ±${tol}`);
      }
      if (check.bboxMin && !check.bboxMin.every((expected, axis) => within(min[axis], expected, tol))) {
        fail(check, `bbox min=[${min.map(show)}], expected [${check.bboxMin}] ±${tol}`);
      }
      if (check.volume !== undefined && Math.abs(volume - check.volume) > check.volume * (check.tol ?? 0.02)) {
        fail(check, `volume=${show(volume)}, expected ${check.volume} ±${(check.tol ?? 0.02) * 100}%`);
      }
      if (check.above !== undefined && !(min[2] >= check.above)) fail(check, `bottom at z=${show(min[2])}, expected >= ${check.above}`);
    }
    if (check.clearance !== undefined) {
      const distance = clearance(mesh(check.a), mesh(check.b)).distance * MM;
      measured[`${check.a}|${check.b}`] = { clearance: show(distance) };
      if (!(distance >= check.clearance)) fail(check, `clearance=${show(distance)}, expected >= ${check.clearance}`);
    }
  }
  return { pass: failures.length === 0, failures, measured };
}
