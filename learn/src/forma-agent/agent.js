import * as nodeFs from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { formatNumber } from './diagnose.js';
import { lint } from './lint.js';
import { ScriptMeasurements } from './script/checks.js';
import { FormaScriptError } from './script/errors.js';
import { formatQuery, formatResult } from './script/result.js';
import { summarizeObjects } from './script/run.js';
import { spec } from './script/spec.js';
import { createSession } from './session.js';

const formats = new Set(['glb', 'obj', 'stl', 'flashcraft', 'png']);
const plannedTopics = new Set(['edit', 'modifiers', 'select', 'uv']);

export class AgentInputError extends Error {}

function specText(topic) {
  if (topic === undefined) return spec;
  if (plannedTopics.has(topic)) throw new AgentInputError(`Spec topic '${topic}' is not available yet. Use spec for the core reference.`);
  throw new AgentInputError(`Unknown spec topic '${topic}'. Use spec for the core reference.`);
}

function exportFormat(path) {
  const format = extname(path).slice(1).toLowerCase();
  if (!formats.has(format)) {
    throw new AgentInputError(`Unsupported output extension for '${path}'. Use .glb, .obj, .stl, .flashcraft or .png.`);
  }
  return format;
}

function within(root, path) {
  const local = relative(root, path);
  return local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local);
}

function writePath(fs, cwd, path) {
  if (isAbsolute(path)) return resolve(path);
  const root = fs.realpathSync(cwd);
  const target = resolve(root, path);
  const outside = () => new AgentInputError(`Relative output path '${path}' leaves the working directory. Use an explicit absolute path.`);
  if (!within(root, target)) throw outside();

  const parent = fs.realpathSync(dirname(target));
  if (!within(root, parent)) throw outside();
  const candidate = resolve(parent, basename(target));
  try {
    fs.lstatSync(candidate);
  } catch (error) {
    if (error.code === 'ENOENT') return candidate;
    throw error;
  }
  const destination = fs.realpathSync(candidate);
  if (!within(root, destination)) throw outside();
  const stat = fs.statSync(destination);
  if (stat.isFile() && stat.nlink > 1) {
    throw new AgentInputError(`Relative output path '${path}' is a hard link. Use an explicit absolute path.`);
  }
  return destination;
}

function fileIdentity(fs, path) {
  try {
    const { dev, ino } = fs.statSync(path);
    return `${dev}:${ino}`;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    try {
      return resolve(fs.realpathSync(dirname(path)), basename(path));
    } catch (cause) {
      if (cause.code !== 'ENOENT' && cause.code !== 'ENOTDIR') throw cause;
      return path;
    }
  }
}

const previewWarning = path => `PNG preview '${path}' is unavailable until F6.`;

function failure(error, rev) {
  const inputError = error instanceof AgentInputError;
  const exitCode = inputError || error instanceof FormaScriptError ? 1 : 2;
  const message = error instanceof FormaScriptError ? String(error) : `ERR ${error.message}`;
  return { status: 'ERR', exitCode, rev, text: message, ...(inputError ? { inputError } : {}) };
}

export function formatAgentResult(result) {
  return result.text ?? formatResult(result);
}

/** Operations shared by the CLI and the stdio server. */
export function createAgent({ cwd = process.cwd(), fs = nodeFs, log, session = createSession() } = {}) {
  const { engine } = session;

  function writeExport(destination, format, objects) {
    if (objects !== undefined) {
      const names = new Set(engine.snapshot().objects.map(({ name }) => name));
      for (const name of objects) {
        if (!names.has(name)) throw new AgentInputError(`Unknown object '${name}'.`);
      }
    }
    // Mark only after the file is successfully written.
    const data = format === 'flashcraft' ? session.save() : engine.exportBytes(format, objects);
    fs.writeFileSync(destination, data);
    session.markExport(format);
  }

  function evaluate(args) {
    const { file, in: input, render } = args;
    const outputs = (args.out ?? []).map(path => ({ path, format: exportFormat(path) }));
    if (render !== undefined && extname(render).toLowerCase() !== '.png') {
      throw new AgentInputError('--render expects a .png path.');
    }
    const previews = outputs.filter(({ format }) => format === 'png').map(({ path }) => path);
    if (render !== undefined) previews.push(render);
    const warnings = [...new Set(previews)].map(previewWarning);
    if (input !== undefined) session.load(fs.readFileSync(resolve(cwd, input), 'utf8'));
    const script = file === undefined ? args.script : fs.readFileSync(resolve(cwd, file), 'utf8');
    const result = session.eval(script);
    if (warnings.length) result.warnings = warnings;
    if (result.status !== 'OK') return result;

    try {
      const exports = outputs.filter(({ format }) => format !== 'png')
        .map(({ path, format }) => ({ destination: writePath(fs, cwd, path), format }));
      for (const { destination, format } of exports) writeExport(destination, format);
    } catch (error) {
      const { exitCode, inputError } = failure(error, result.rev);
      Object.assign(result, { status: 'ERR', exitCode, outputError: error.message, ...(inputError ? { inputError } : {}) });
    }
    const status = session.status();
    if (status.render?.stale || status.export?.stale) result.sync = status.sync;
    else delete result.sync;
    return result;
  }

  function inspect({ input, object, lint: withLint, query, topic }) {
    if (topic !== undefined || query === 'spec') {
      return { text: specText(topic === 'spec' ? undefined : topic) };
    }
    if (input !== undefined) session.load(fs.readFileSync(resolve(cwd, input), 'utf8'));
    const rev = session.status().rev;
    const queries = query === undefined ? [] : [session.inspectQuery(query)];
    if (query !== undefined && object === undefined && !withLint) {
      return { text: `OK rev=${rev}\n${formatQuery(queries[0])}` };
    }

    const start = performance.now();
    const { units: unit = 'm', objects: all } = engine.snapshot();
    const scene = new ScriptMeasurements(engine, unit);
    const selected = object === undefined ? undefined : all.find(({ name }) => name === object);
    if (object !== undefined && !selected) throw new AgentInputError(`Unknown object '${object}'.`);
    const objects = selected ? [{ name: object, type: selected.type, visible: selected.visible,
      diagnosis: selected.type === 'MESH' ? scene.diagnosis(object) : null }] : summarizeObjects(all, scene);
    const meshes = new Map();
    if (withLint) {
      for (const item of all) {
        if (item.visible && item.type === 'MESH') meshes.set(item.name, scene.mesh(item.name));
      }
    }
    const warnings = withLint ? lint(meshes, { units: unit }).filter(item => !selected || item.object === object) : [];
    const result = { status: 'OK', exitCode: 0, rev, ms: Math.round(performance.now() - start), unit, objects,
      hidden: selected ? 0 : all.length - objects.length, checks: [], queries, lint: warnings };
    if (selected) {
      const { diagnosis } = objects[0];
      const detail = diagnosis ? ` E=${diagnosis.edges} area=${formatNumber(diagnosis.area)}` : '';
      result.text = `${formatResult(result)}\n  type=${selected.type} visible=${selected.visible}${detail}`;
    }
    return result;
  }

  function exportFile({ path, objects }) {
    const format = exportFormat(path);
    if (format === 'png') return { text: `OK\nWARN ${previewWarning(path)}` };
    if (format === 'flashcraft' && objects !== undefined) {
      throw new AgentInputError('FlashCraft saves the whole project. Use objects with .glb, .obj or .stl.');
    }
    writeExport(writePath(fs, cwd, path), format, objects);
    return { text: `OK Exported ${path}.\n${session.status().sync}` };
  }

  const operations = {
    spec: ({ topic }) => ({ text: specText(topic) }),
    eval: evaluate,
    inspect,
    history: ({ action, name }) => {
      const message = session.history(action, name);
      return { text: `OK ${message}\n${session.status().sync}` };
    },
    export: exportFile,
  };

  return {
    call(tool, args) {
      const t = new Date().toISOString();
      const start = performance.now();
      let journal;
      let result;
      try {
        if (log !== undefined) {
          journal = writePath(fs, cwd, log);
          const identity = fileIdentity(fs, journal);
          for (const path of [args.file, args.in, args.path, args.render, ...(args.out ?? [])]) {
            if (path !== undefined && fileIdentity(fs, resolve(cwd, path)) === identity) {
              journal = undefined;
              throw new AgentInputError(`File '${path}' is also the journal.`);
            }
          }
        }
        const response = operations[tool](args);
        result = { status: 'OK', exitCode: 0, rev: session.status().rev, ...response };
      } catch (error) {
        result = failure(error, session.status().rev);
      }
      if (journal !== undefined) {
        const { status, rev } = result;
        try {
          fs.appendFileSync(journal, JSON.stringify({ t, tool, args, status, ms: Math.round(performance.now() - start), rev }) + '\n');
        } catch (error) {
          return failure(new Error(`Cannot write journal '${log}': ${error.message}`), rev);
        }
      }
      return result;
    },
  };
}
