import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { createAgent, formatAgentResult } from './agent.js';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const string = { type: 'string', minLength: 1 };
const strings = { type: 'array', items: string };
const actions = ['checkpoint', 'undo', 'redo', 'reset'];

function tool(name, description, properties, required = []) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } };
}

const tools = [
  tool('eval', 'Run Forma Script on the session. On OK, write out paths by extension (PNG waits for F6).',
    { script: { type: 'string' }, out: strings }, ['script']),
  tool('inspect', 'Read the scene or object, lint, query (clearance a b, section a z=v, measure a), or use topic=spec for the reference.',
    { object: string, lint: { type: 'boolean' }, query: string, topic: string }),
  tool('history', 'Manage session revisions. name selects a checkpoint for checkpoint or reset.',
    { action: { enum: actions, type: 'string' }, name: string }, ['action']),
  tool('export', 'Write a GLB, OBJ, STL, or FlashCraft path. objects filters mesh exports. PNG waits for F6.',
    { path: string, objects: strings }, ['path']),
];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function matches(value, schema) {
  if (schema.type === 'array') return Array.isArray(value) && value.every(item => matches(item, schema.items));
  return typeof value === schema.type && (!schema.minLength || value.length >= schema.minLength) &&
    (!schema.enum || schema.enum.includes(value));
}

function argumentError(args, { required, properties }) {
  if (!isObject(args)) return 'Tool arguments must be an object.';
  for (const key of required) {
    if (!Object.hasOwn(args, key)) return `Missing tool argument '${key}'.`;
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key) || !matches(value, properties[key])) return `Invalid tool argument '${key}'.`;
  }
}

function rpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } };
}

/** Handle parsed JSON-RPC messages. Each handler owns its Forma session. */
export function createMcpHandler(options) {
  const agent = createAgent(options);
  return function handleMessage(request) {
    if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string' ||
        (Object.hasOwn(request, 'id') && request.id !== null &&
          typeof request.id !== 'string' && !Number.isFinite(request.id))) {
      return rpcError(null, -32600, 'Invalid Request');
    }
    if (!Object.hasOwn(request, 'id')) return;

    const { id, method, params = {} } = request;
    const invalidParams = data => rpcError(id, -32602, 'Invalid params', data);
    const reply = result => ({ jsonrpc: '2.0', id, result });
    switch (method) {
      case 'initialize': {
        if (!isObject(params) || !matches(params.protocolVersion, string) || !isObject(params.capabilities) ||
            !isObject(params.clientInfo) || !matches(params.clientInfo.name, string) || !matches(params.clientInfo.version, string)) {
          return invalidParams('Expected protocolVersion, capabilities and clientInfo (name and version).');
        }
        const protocolVersion = versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0];
        return reply({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'forma-agent', version: '0.1.0' } });
      }
      case 'notifications/initialized':
      case 'ping':
        return isObject(params) ? reply({}) : invalidParams('Expected an object.');
      case 'tools/list':
        if (!isObject(params) || (params.cursor !== undefined && typeof params.cursor !== 'string')) {
          return invalidParams('Expected an object with an optional cursor string.');
        }
        return reply({ tools });
      case 'tools/call': {
        if (!isObject(params) || !matches(params.name, string)) return invalidParams('Expected a tool name.');
        const definition = tools.find(({ name }) => name === params.name);
        if (!definition) return invalidParams(`Unknown tool '${params.name}'.`);
        const { arguments: args = {} } = params;
        const error = argumentError(args, definition.inputSchema);
        if (error) return invalidParams(error);
        const result = agent.call(params.name, args);
        return reply({ content: [{ type: 'text', text: formatAgentResult(result) }],
          ...(result.status === 'OK' ? {} : { isError: true }) });
      }
      default:
        return rpcError(id, -32601, 'Method not found');
    }
  };
}

/** Read and write one JSON-RPC message per line, keeping stdout protocol-only. */
export async function serveMcp({ input = process.stdin, output = process.stdout, ...options } = {}) {
  const handleMessage = createMcpHandler(options);
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    let request;
    let response;
    try {
      request = JSON.parse(line);
    } catch {
      response = rpcError(null, -32700, 'Parse error');
    }
    if (response === undefined) {
      try {
        response = handleMessage(request);
      } catch {
        if (Object.hasOwn(request ?? {}, 'id')) response = rpcError(request.id, -32603, 'Internal error');
      }
    }
    if (response !== undefined && !output.write(JSON.stringify(response) + '\n')) await once(output, 'drain');
  }
}
