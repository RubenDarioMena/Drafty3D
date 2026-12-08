# Forma Agent

Run the CLI from a checkout with Node.js 22 or newer.

```sh
node scripts/forma-agent.mjs spec
node scripts/forma-agent.mjs eval part.forma --in base.flashcraft --out part.glb --out part.stl --out part.obj --out part.flashcraft --json --log diary.jsonl
node scripts/forma-agent.mjs inspect part.flashcraft --object base --lint
```

Omit `--in` to start with an empty project. `inspect` reads a saved project and defaults to a summary of visible objects. Both `eval` and `inspect` support `--json`. Exit codes are `0` for OK, `1` for syntax or argument errors, `2` for command or file I/O errors, and `3` for a failed `expect` or broken result. A successful evaluation enables exports. `--render view.png` and `.png` outputs report that previews are pending F6. The core reference is available now. Additional `spec` topics are pending.

## MCP over stdio

Register `forma-agent` as a local stdio server in the client's MCP configuration. Use absolute paths for the entrypoint and optional journal. Clients using an `mcpServers` object can add this entry.

```json
{
  "mcpServers": {
    "forma-agent": {
      "command": "node",
      "args": ["/absolute/path/to/flashcraft-sol/scripts/forma-agent-mcp.mjs"],
      "env": { "FORMA_AGENT_LOG": "/absolute/path/to/diary.jsonl" }
    }
  }
}
```

Each server process starts an empty session. Use `inspect` with `{"topic":"spec"}` for the language reference, `eval` with `{"script":"..."}` to build incrementally, and `history` to checkpoint, undo, redo, or reset. Use `inspect.query` for `clearance a b`, `section a z=v`, or `measure a`. Use `eval.out` for exports after a successful evaluation or `export` with `{"path":"part.stl","objects":["base"]}` for the current revision. `objects` applies to mesh formats. A `.flashcraft` export saves the complete editable project and session script.

Relative write paths stay within the process working directory. Use explicit absolute paths for other destinations. A file I/O error after a successful evaluation leaves the new revision and any completed exports available. CLI `--log` records `eval` calls and MCP `FORMA_AGENT_LOG` records dispatched tool calls. Each JSONL record has `t` (ISO timestamp), `tool`, `args`, `status`, `ms`, and `rev`.
