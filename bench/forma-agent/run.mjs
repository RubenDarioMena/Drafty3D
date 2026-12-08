#!/usr/bin/env node
// Forma agent bench runner. See README.md.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { spec } from '../../learn/src/forma-agent/index.js';
import { checkDesign } from './check.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const cli = join(repo, 'scripts/forma-agent.mjs');

const AGENTS = {
  reference: null,
  codex: { bin: 'codex', home: join(homedir(), '.codex'), model: 'gpt-6.2-sol' },
  'codex-astra': { bin: join(homedir(), '.local/bin/codex-astra'), home: join(homedir(), '.codex-astra'), model: null },
};

const { values: opts } = parseArgs({ options: {
  agent: { type: 'string', default: 'reference' },
  tasks: { type: 'string' },
  attempts: { type: 'string', default: '1' },
  effort: { type: 'string', default: 'medium' },
  timeout: { type: 'string', default: '900' },
  'max-usage': { type: 'string', default: '85' },
  out: { type: 'string' },
  keep: { type: 'boolean', default: false },
} });

const tasks = JSON.parse(readFileSync(join(here, 'tasks.json'), 'utf8'))
  .filter(task => !opts.tasks || opts.tasks.split(',').includes(task.id));
if (!(opts.agent in AGENTS)) throw new Error(`Unknown agent '${opts.agent}'. Use ${Object.keys(AGENTS).join(', ')}.`);
const agent = AGENTS[opts.agent];
const attempts = Number(opts.attempts);

/** Percent used in the 5 h and weekly windows, from the newest Codex session log. */
function codexUsage(home) {
  const files = [];
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/^rollout-.*\.jsonl$/.test(entry.name)) files.push([statSync(path).mtimeMs, path]);
    }
  };
  if (existsSync(join(home, 'sessions'))) walk(join(home, 'sessions'));
  for (const [, path] of files.sort((a, b) => b[0] - a[0]).slice(0, 8)) {
    const line = readFileSync(path, 'utf8').split('\n').filter(l => l.includes('"rate_limits"') && l.includes('"used_percent"')).at(-1);
    if (!line) continue;
    const limits = JSON.parse(line).payload.rate_limits;
    return ['primary', 'secondary'].map(key => {
      const window = limits[key] ?? {};
      return (window.resets_at ?? 0) * 1000 < Date.now() ? 0 : window.used_percent ?? 0;
    });
  }
  return [0, 0];
}

function prompt(task) {
  return `You are building a 3D part with Forma Script. The language reference at the end is all you need: do not read the FlashCraft repository or any other files outside this directory.

Task: ${task.prompt}

Work in the current directory. Write the script to part.forma and evaluate it with:
  node ${cli} eval part.forma --out part.flashcraft --log log.jsonl
The command prints OK, ERR or FAIL and a summary line per object. Lengths are in millimetres: start the script with \`units mm\`, and use exactly the object names the task gives. Write \`expect\` lines for the requirements you can check. Fix the script and evaluate again until it prints OK and the part matches the task. You are done when part.flashcraft holds the final part.

Reference:
${spec}`;
}

function runAgent(dir, task) {
  return new Promise(done => {
    const args = ['exec'];
    if (agent.model) args.push('-m', agent.model);
    args.push('-c', `model_reasoning_effort="${opts.effort}"`, '--cd', dir, '--sandbox', 'workspace-write',
      '--skip-git-repo-check', '--json', '--color', 'never', '-o', join(dir, 'last-message.md'), '-');
    const child = spawn(agent.bin, args, { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
    let events = '';
    child.stdout.on('data', chunk => { events += chunk; });
    child.stderr.on('data', () => {});
    const timer = setTimeout(() => child.kill('SIGTERM'), Number(opts.timeout) * 1000);
    child.on('close', code => {
      clearTimeout(timer);
      writeFileSync(join(dir, 'events.jsonl'), events);
      const usage = { input: 0, cached: 0, output: 0 };
      for (const line of events.split('\n')) {
        if (!line.includes('"usage"')) continue;
        try {
          const u = JSON.parse(line).usage;
          if (!u) continue;
          usage.input += u.input_tokens ?? 0;
          usage.cached += u.cached_input_tokens ?? 0;
          usage.output += u.output_tokens ?? 0;
        } catch {}
      }
      done({ code, timedOut: code === null, usage });
    });
    child.stdin.end(prompt(task));
  });
}

function evalCalls(dir) {
  const log = join(dir, 'log.jsonl');
  if (!existsSync(log)) return [];
  return readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

async function attempt(task, index) {
  const dir = mkdtempSync(join(tmpdir(), `forma-bench-${task.id}-`));
  const start = Date.now();
  let run = { code: 0, timedOut: false, usage: null };
  if (agent) run = await runAgent(dir, task);
  else {
    const source = join(here, 'reference', `${task.id}.forma`);
    writeFileSync(join(dir, 'part.forma'), readFileSync(source));
    spawnSync(process.execPath, [cli, 'eval', 'part.forma', '--out', 'part.flashcraft', '--log', 'log.jsonl'], { cwd: dir });
  }
  const seconds = (Date.now() - start) / 1000;
  const calls = evalCalls(dir);
  const design = join(dir, 'part.flashcraft');
  let result;
  if (existsSync(design)) {
    const check = checkDesign(task, readFileSync(design, 'utf8'));
    result = { pass: check.pass, failure: check.pass ? null : 'spec', failures: check.failures, measured: check.measured };
  } else {
    result = { pass: false, failure: run.timedOut ? 'timeout' : calls.length ? `no-ok (${calls.at(-1).status})` : 'no-eval', failures: [] };
  }
  const record = { task: task.id, group: task.group, attempt: index, agent: opts.agent, effort: agent ? opts.effort : null,
    ...result, evals: calls.length, statuses: calls.map(call => call.status), seconds, tokens: run.usage, dir: opts.keep ? dir : undefined };
  if (!opts.keep) rmSync(dir, { recursive: true, force: true });
  return record;
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = opts.out ?? join(here, 'results', `${stamp}-${opts.agent}.jsonl`);
mkdirSync(dirname(out), { recursive: true });
const records = [];
outer: for (const task of tasks) {
  for (let i = 0; i < attempts; i++) {
    if (agent) {
      const [fiveHours, week] = codexUsage(agent.home);
      if (fiveHours >= Number(opts['max-usage']) || week >= Number(opts['max-usage'])) {
        console.log(`stopped: ${opts.agent} usage 5h=${fiveHours}% week=${week}%`);
        break outer;
      }
    }
    const record = await attempt(task, i);
    records.push(record);
    appendFileSync(out, `${JSON.stringify(record)}\n`);
    const tokens = record.tokens ? ` tokens=${record.tokens.input + record.tokens.output}` : '';
    console.log(`${record.pass ? 'PASS' : 'FAIL'} ${task.id}#${i} evals=${record.evals} ${record.seconds.toFixed(1)}s${tokens}` +
      (record.pass ? '' : ` ${record.failure}: ${record.failures.join('; ')}`));
  }
}

const byTask = Map.groupBy(records, record => record.task);
const passAt1 = [...byTask.values()].filter(list => list[0].pass).length;
const passAtK = [...byTask.values()].filter(list => list.some(record => record.pass)).length;
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
console.log(`\n${opts.agent}${agent ? ` (${opts.effort})` : ''}: pass@1 ${passAt1}/${byTask.size}, pass@${attempts} ${passAtK}/${byTask.size}, ` +
  `mean evals ${mean(records.map(r => r.evals)).toFixed(1)}, mean time ${mean(records.map(r => r.seconds)).toFixed(0)} s` +
  (agent ? `, mean tokens ${mean(records.map(r => r.tokens.input + r.tokens.output)).toFixed(0)}` : ''));
console.log(`results: ${out}`);
