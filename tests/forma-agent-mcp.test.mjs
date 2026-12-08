import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMcpHandler } from '../learn/src/forma-agent/mcp.js';
import { spec } from '../learn/src/forma-agent/script/spec.js';
import { createSession } from '../learn/src/forma-agent/session.js';

const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
const initialize = (id, protocolVersion) => rpc(id, 'initialize', {
  protocolVersion, capabilities: {}, clientInfo: { name: 'forma-test', version: '1' },
});

function temporaryDirectory(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'forma-mcp-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function assertTools(response) {
  const { tools } = response.result;
  assert.deepEqual(tools.map(({ name }) => name), ['eval', 'inspect', 'history', 'export']);
  for (const { description, inputSchema } of tools) {
    assert.ok(description);
    assert.equal(inputSchema.type, 'object');
  }
  const tokens = Math.ceil(JSON.stringify(response).length / 4);
  assert.ok(tokens <= 1000, `tools/list response costs ${tokens} estimated tokens`);
}

test('MCP builds across calls, inspects without changing the design, undoes an eval and exports', t => {
  const cwd = temporaryDirectory(t);
  const session = createSession();
  const handle = createMcpHandler({ cwd, log: 'diary.jsonl', session });
  const reply = handle(initialize(1, '2024-11-05'));
  assert.equal(reply.result.protocolVersion, '2024-11-05');
  assert.deepEqual(reply.result.capabilities, { tools: {} });
  assert.equal(handle(initialize(2, 'unknown')).result.protocolVersion, '2025-11-25');
  assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
  assertTools(handle(rpc(3, 'tools/list')));
  assert.deepEqual(handle(rpc(4, 'ping')), { jsonrpc: '2.0', id: 4, result: {} });

  let id = 4;
  function call(name, args) {
    const response = handle(rpc(++id, 'tools/call', { name, arguments: args }));
    assert.equal(response.id, id);
    assert.equal(response.result.content.length, 1);
    assert.equal(response.result.content[0].type, 'text');
    return { text: response.result.content[0].text, isError: response.result.isError };
  }

  const first = call('eval', { script: 'units mm\nlet edge = 10\nlet slice = 0\nbase = cube size=edge' });
  assert.match(first.text, /^OK \d+ms rev=1 unit=mm objects=1/);
  assert.equal(first.isError, undefined);
  const second = call('eval', {
    script: 'cap = cube size=edge at=(0,0,20)\nexpect cap solid size=(edge,edge,edge)', out: ['scene.glb', 'preview.png'],
  });
  assert.match(second.text, /^OK \d+ms rev=2 unit=mm objects=2/m);
  assert.match(second.text, /WARN PNG preview 'preview\.png'.*F6/);
  assert.ok(existsSync(join(cwd, 'scene.glb')) && !existsSync(join(cwd, 'preview.png')));

  const design = session.save();
  const revision = session.engine.snapshot().revision;
  assert.match(call('inspect', { query: 'clearance base cap' }).text, /query clearance.*10/);
  assert.match(call('inspect', { query: 'section base z=slice' }).text, /query section.*area=100/);
  assert.match(call('inspect', { query: 'measure cap' }).text, /query measure cap: V=8 F=6/);
  assert.equal(call('inspect', { topic: 'spec' }).text, spec);
  assert.equal(call('inspect', { query: 'measure cap\ndelete base' }).isError, true);
  assert.equal(session.save(), design);
  assert.equal(session.engine.snapshot().revision, revision);

  assert.match(call('history', { action: 'undo' }).text, /Undid eval \(rev=1\).*\n.*export=r2\(stale\)/);
  assert.doesNotMatch(call('inspect', {}).text, /cap/);
  const exported = call('export', { path: 'base.stl', objects: ['base'] });
  assert.match(exported.text, /OK Exported base\.stl\.\nsync: rev=1 render=none export=r1/);
  assert.equal(readFileSync(join(cwd, 'base.stl')).readUInt32LE(80), 12);
  assert.equal(session.status().export.format, 'stl');
  assert.equal(call('export', { path: 'preview.png' }).isError, undefined);
  assert.equal(session.status().export.format, 'stl');
  assert.equal(call('export', { path: 'missing/base.obj' }).isError, true);
  assert.equal(session.status().export.format, 'stl');

  const failed = call('eval', { script: 'expect base g=10', out: ['failed.stl'] });
  assert.equal(failed.isError, true);
  assert.match(failed.text, /^FAIL \d+ms rev=1/m);
  assert.ok(!existsSync(join(cwd, 'failed.stl')));
  const entries = readFileSync(join(cwd, 'diary.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(entries.length, id - 4);
  assert.deepEqual(entries.slice(0, 2).map(({ tool, status, rev }) => [tool, status, rev]), [['eval', 'OK', 1], ['eval', 'OK', 2]]);
  assert.equal(entries[1].args.out[0], 'scene.glb');
  assert.deepEqual(entries.slice(-3).map(({ status, rev }) => [status, rev]), [['OK', 1], ['ERR', 1], ['FAIL', 1]]);
  for (const entry of entries) assert.deepEqual(Object.keys(entry), ['t', 'tool', 'args', 'status', 'ms', 'rev']);
});

test('MCP distinguishes protocol errors from valid calls with tool errors', () => {
  const handle = createMcpHandler();
  assert.deepEqual(handle(rpc('request', 'nonexistent')).error, { code: -32601, message: 'Method not found' });
  assert.equal(handle({ jsonrpc: '2.0', method: 'nonexistent' }), undefined);
  assert.equal(handle({ jsonrpc: '1.0', method: 'ping', id: 1 }).error.code, -32600);
  assert.equal(handle(rpc(false, 'ping')).error.code, -32600);
  for (const [method, params] of [
    ['initialize', {}], ['ping', []], ['tools/list', { cursor: 1 }],
    ['tools/call', { name: 'nonexistent' }], ['tools/call', { name: 'eval', arguments: { out: [] } }],
    ['tools/call', { name: 'eval', arguments: { script: '', out: [1] } }],
    ['tools/call', { name: 'inspect', arguments: null }],
    ['tools/call', { name: 'inspect', arguments: { unsupported: 1 } }],
    ['tools/call', { name: 'history', arguments: { action: 'wrong' } }],
  ]) {
    assert.equal(handle(rpc(1, method, params)).error.code, -32602);
  }
  const badTopic = handle(rpc(2, 'tools/call', { name: 'inspect', arguments: { topic: 'edit' } }));
  assert.equal(badTopic.result.isError, true);
  assert.match(badTopic.result.content[0].text, /not available yet/);
});

test('the MCP entrypoint exchanges newline-delimited messages over stdio', { timeout: 5000 }, async t => {
  const cwd = temporaryDirectory(t);
  const entry = fileURLToPath(new URL('../scripts/forma-agent-mcp.mjs', import.meta.url));
  const child = spawn(process.execPath, [entry], {
    cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FORMA_AGENT_LOG: 'diary.jsonl' },
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const exited = once(child, 'close');
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  const stream = createInterface({ input: child.stdout });
  const responses = stream[Symbol.asyncIterator]();
  const hello = JSON.stringify(initialize(1, '2025-06-18'));
  child.stdin.write(hello.slice(0, 17));
  child.stdin.write(hello.slice(17) + '\r\n');
  assert.equal(JSON.parse((await responses.next()).value).result.protocolVersion, '2025-06-18');
  child.stdin.end([
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify(rpc(2, 'tools/list')),
    '{',
    JSON.stringify(rpc(3, 'tools/call', { name: 'inspect' })),
    '',
  ].join('\n'));
  assertTools(JSON.parse((await responses.next()).value));
  assert.equal(JSON.parse((await responses.next()).value).error.code, -32700);
  assert.match(JSON.parse((await responses.next()).value).result.content[0].text, /rev=0 unit=m objects=0/);
  assert.equal((await responses.next()).done, true);
  assert.deepEqual(await exited, [0, null], stderr);
  assert.equal(stderr, '');
  assert.equal(JSON.parse(readFileSync(join(cwd, 'diary.jsonl'), 'utf8')).tool, 'inspect');
});
