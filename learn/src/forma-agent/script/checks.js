import { clearance } from '../clearance.js';
import { diagnose, formatNumber } from '../diagnose.js';
import { section } from '../section.js';
import { unitsPerMeter } from '../units.js';
import { evaluateExpression } from './evaluate.js';
import { checkSources } from './parser.js';

export class FormaScriptFailure extends Error {
  constructor(failure) {
    super(failure.message);
    this.name = 'FormaScriptFailure';
    Object.assign(this, failure);
  }
}

const scalePoint = (point, scale) => point?.map(value => value * scale) ?? null;
const coordinates = point => point.map(formatNumber).join(',');
export const compactStatement = text => text.trim().replace(/\s*\n\s*/g, ' ').replace(/,\s+/g, ',');

function scaledDiagnosis(diagnosis, scale) {
  const { bbox, witnesses } = diagnosis;
  return {
    ...diagnosis,
    size: scalePoint(diagnosis.size, scale),
    bbox: bbox && { min: scalePoint(bbox.min, scale), max: scalePoint(bbox.max, scale) },
    area: diagnosis.area * scale ** 2,
    volume: diagnosis.volume * scale ** 3,
    signedVolume: diagnosis.signedVolume * scale ** 3,
    witnesses: Object.fromEntries(Object.entries(witnesses).map(([key, point]) => [key, scalePoint(point, scale)])),
  };
}

function solidIssue(d) {
  const { witnesses } = d;
  const issue = (field, measured, reason) => ({ field, measured, reason, at: witnesses[field] ?? null });
  if (d.nanVerts) return issue('nanVerts', `nan=${d.nanVerts}`, 'non-finite vertices');
  if (d.nonManifoldEdges) return issue('nonManifoldEdges', `WT=no NM=${d.nonManifoldEdges}`, 'non-manifold edges');
  if (d.nonManifoldVerts) return issue('nonManifoldVerts', `NMV=${d.nonManifoldVerts}`, 'non-manifold vertices');
  if (d.boundaryEdges) return issue('boundaryEdges', `WT=no B=${d.boundaryEdges}`, 'open edges');
  if (!d.faces) return issue('faces', 'WT=no F=0', 'no faces');
  if (!d.consistentWinding) return issue('flippedEdges', `CW=no(${d.flippedEdges})`, 'inconsistent winding');
  if (d.degenerateFaces) return issue('degenerateFaces', `deg=${d.degenerateFaces}`, 'degenerate faces');
  if (d.inverted) return issue('inverted', 'inverted', 'inward winding');
  return issue('volume', `vol=${formatNumber(d.volume)}`, 'volume below the solidness threshold');
}

function describeIssue({ measured, reason, at }) {
  return `${measured}: ${reason}${at ? ` near (${coordinates(at)})` : ''}`;
}

function scaledClearance(a, b, scale) {
  const { status, distance, pointA, pointB } = clearance(a, b);
  return {
    status, distance: Number.isFinite(distance) ? distance * scale : null,
    pointA: scalePoint(pointA, scale), pointB: scalePoint(pointB, scale),
  };
}

function nonnegative(value, label) {
  if (!Number.isFinite(value) || value < 0) throw new TypeError(`${label} expects a finite, non-negative number`);
  return value;
}

const roundoff = (a, b) => 16 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
const within = (measured, expected, tolerance) =>
  Math.abs(measured - expected) <= tolerance + roundoff(measured, expected);

function measureCheck(check, env, scene, target) {
  const { type, other, relative } = check;
  const value = evaluateExpression(check.value, env);
  if (other) {
    const expected = type === 'clear' ? nonnegative(value, 'clear') : 'CONTACT';
    const measured = scaledClearance(scene.mesh(target), scene.mesh(other), scene.scale);
    const { status, distance } = measured;
    return {
      expected, measured,
      pass: type === 'touches' ? status === expected
        : distance !== null && distance + roundoff(distance, expected) >= expected,
      measurement: `d=${distance === null ? 'undefined' : formatNumber(distance)} (${status})`,
    };
  }

  const d = scene.diagnosis(target);
  switch (type) {
    case 'solid': {
      const issue = d.solid ? null : solidIssue(d);
      return { expected: true, measured: d.solid, pass: d.solid,
        ...(issue ? { issue, measurement: describeIssue(issue) } : {}) };
    }
    case 'open': {
      const measured = { NM: d.nonManifoldEdges, NMV: d.nonManifoldVerts, nan: d.nanVerts };
      return { measured, pass: Object.values(measured).every(count => count === 0),
        measurement: `NM=${measured.NM} NMV=${measured.NMV} nan=${measured.nan}` };
    }
    case 'g':
    case 'shells':
    case 'faces': {
      const expected = nonnegative(value, type);
      if (!Number.isInteger(expected)) throw new TypeError(`${type} expects an integer`);
      const measured = type === 'g' ? d.genus : d[type];
      return {
        expected, measured, pass: type === 'faces' ? measured <= expected : measured === expected,
        measurement: `${type === 'faces' ? 'F' : type}=${measured ?? '?'}`,
      };
    }
    case 'size': {
      if (!Array.isArray(value) || value.length !== 3) throw new TypeError('size expects three dimensions');
      const expected = value.map(length => nonnegative(length, 'size'));
      const specified = evaluateExpression(check.tolerance, env);
      const tolerance = specified === undefined ? 1e-3 * Math.max(...expected) : nonnegative(specified, 'tol');
      const measured = d.size;
      return { expected, tolerance, measured,
        pass: measured.every((length, axis) => within(length, expected[axis], tolerance)),
        measurement: `size=[${coordinates(measured)}]` };
    }
    case 'vol': {
      const expected = nonnegative(value, 'vol');
      const specified = nonnegative(evaluateExpression(check.tolerance, env) ?? 0, 'tol');
      const tolerance = relative ? expected * (specified / 100) : specified;
      const measured = d.volume;
      return { expected, tolerance, measured, pass: within(measured, expected, tolerance),
        measurement: `vol=${formatNumber(measured)}` };
    }
  }
}

/** Measurements cached within one statement or the final scene inspection. */
export class ScriptMeasurements {
  constructor(engine, unit) {
    this.engine = engine;
    this.scale = unitsPerMeter[unit];
    this.meshes = new Map();
    this.diagnoses = new Map();
  }

  mesh(name) {
    if (!this.meshes.has(name)) this.meshes.set(name, this.engine.evaluatedMesh(name));
    return this.meshes.get(name);
  }

  diagnosis(name) {
    if (!this.diagnoses.has(name)) {
      const report = diagnose(this.mesh(name), { issueWitnesses: true });
      this.diagnoses.set(name, scaledDiagnosis(report, this.scale));
    }
    return this.diagnoses.get(name);
  }

  expect(statement, label, env, unit, results) {
    const { line, target, checks } = statement;
    const result = { line, target, statement: label, unit, status: 'PASS', checks: [] };
    for (const check of checks) {
      const measurement = measureCheck(check, env, this, target);
      const { pass, ...details } = measurement;
      const text = `expect ${target} ${compactStatement(checkSources.get(check))}`;
      const record = { type: check.type, statement: text, status: pass ? 'PASS' : 'FAIL', ...details };
      result.checks.push(record);
      if (pass) continue;

      result.status = 'FAIL';
      results.push(result);
      throw new FormaScriptFailure({
        line, object: target, check: record, message: `FAIL line ${line} ${text}: measured ${record.measurement}.`,
      });
    }
    results.push(result);
  }

  query({ line, query, target, other, args }, statement, env, unit) {
    const result = { line, query, target, ...(other ? { other } : {}), statement, unit };
    try {
      switch (query) {
        case 'measure': return { ...result, value: this.diagnosis(target) };
        case 'clearance': return { ...result, value: scaledClearance(this.mesh(target), this.mesh(other), this.scale) };
        case 'section': {
          const z = evaluateExpression(args.z, env);
          if (!Number.isFinite(z)) throw new TypeError('Section requires a finite z');
          const { loops, area, perimeter, closed } = section(this.mesh(target), { value: z / this.scale });
          return { ...result, z, value: { loops: loops.map(loop => loop.map(point => scalePoint(point, this.scale))),
            area: area * this.scale ** 2, perimeter: perimeter * this.scale, closed } };
        }
      }
    } catch (error) {
      return { ...result, error: error.message };
    }
  }

  requireSolid(name, line, hasBoolean) {
    const d = this.diagnosis(name);
    if (d.solid) return;
    const issue = solidIssue(d);
    const hint = hasBoolean && issue.field === 'boundaryEdges' ? '; a cutter may graze a face: make it longer' : '';
    throw new FormaScriptFailure({
      line, object: name,
      check: { type: 'solid', implicit: true, status: 'FAIL', measured: false, issue },
      message: `FAIL line ${line} ${name}: ${describeIssue(issue)}${hint}`,
    });
  }
}
