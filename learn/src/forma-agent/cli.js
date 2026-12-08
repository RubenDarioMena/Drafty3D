import { parseArgs } from 'node:util';
import { AgentInputError, createAgent, formatAgentResult } from './agent.js';

const usage = `Usage:
  forma-agent spec [--topic NAME]
  forma-agent eval FILE [--in PROJECT] [--out FILE ...] [--render PNG] [--json] [--log JSONL]
  forma-agent inspect PROJECT [--object NAME] [--lint] [--json]`;

const commands = {
  spec: { topic: { type: 'string' } },
  eval: { in: { type: 'string' }, out: { type: 'string', multiple: true },
    render: { type: 'string' }, json: { type: 'boolean' }, log: { type: 'string' } },
  inspect: { object: { type: 'string' }, lint: { type: 'boolean' }, json: { type: 'boolean' } },
};

function readArgs([command, ...args]) {
  if (!Object.hasOwn(commands, command)) throw new AgentInputError('Expected spec, eval or inspect.');
  const options = commands[command];
  const { values, positionals, tokens } = parseArgs({ args, options, allowPositionals: true, tokens: true });
  if (positionals.length !== (command === 'spec' ? 0 : 1) || positionals.includes('')) {
    throw new AgentInputError(`Wrong number of arguments for '${command}'.`);
  }
  const seen = new Set();
  for (const { kind, name, value } of tokens) {
    if (kind !== 'option') continue;
    if (value === '') throw new AgentInputError(`--${name} needs a value.`);
    if (seen.has(name) && !options[name].multiple) throw new AgentInputError(`--${name} can only be given once.`);
    seen.add(name);
  }
  const { json, log, ...toolArgs } = values;
  if (command === 'eval') toolArgs.file = positionals[0];
  if (command === 'inspect') toolArgs.input = positionals[0];
  return { command, toolArgs, json, log };
}

/** Return an exit code and write to the provided streams without exiting the process. */
export function runCli(argv, { cwd, fs, stdout = process.stdout, stderr = process.stderr } = {}) {
  let parsed;
  try {
    parsed = readArgs(argv);
  } catch (error) {
    stderr.write(`ERR ${error.message}\n${usage}\n`);
    return 1;
  }
  const { command, toolArgs, json, log } = parsed;
  const result = createAgent({ cwd, fs, log }).call(command, toolArgs);
  const { exitCode, inputError } = result;
  if (json) {
    stdout.write(JSON.stringify(result) + '\n');
    if (inputError) stderr.write(usage + '\n');
  } else if (inputError) {
    stderr.write(`${formatAgentResult(result)}\n${usage}\n`);
  } else {
    stdout.write(formatAgentResult(result) + '\n');
  }
  return exitCode;
}
