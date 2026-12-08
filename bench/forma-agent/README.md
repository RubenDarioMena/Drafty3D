# Forma agent bench (F8)

Twelve modelling tasks, each with a text request and a spec checker (size, volume, genus, shells, `solid`, clearance). Every length is in millimetres.

- `tasks.json`: requests and checks. Check fields: `object` with `solid`, `shells`, `genus`, `size` (number, `[min, max]` or `null` per axis), `bboxMin`, `volume` (relative `tol`, default 2%), `tol` (mm); or `a`, `b` with `clearance` (minimum distance).
- `reference/<id>.forma`: a passing solution per task. `tests/forma-agent-bench.test.mjs` runs them, so a checker that cannot pass fails the test suite.
- `check.mjs`: `checkDesign(task, designText)` loads a saved `.flashcraft` project and checks the evaluated meshes.
- `run.mjs`: runs the bench.

```sh
node bench/forma-agent/run.mjs --agent reference
node bench/forma-agent/run.mjs --agent codex --effort medium --attempts 1 [--tasks flange,mug] [--max-usage 85] [--keep]
node bench/forma-agent/run.mjs --agent codex-astra --max-usage 30
```

Each attempt runs in a fresh temporary directory. The agent gets only the request, the CLI command and the `spec` text (section 14 of `docs/learn/FORMA_SCRIPT.md`), writes `part.forma`, evaluates it with `scripts/forma-agent.mjs eval … --out part.flashcraft --log log.jsonl`, and the checker grades `part.flashcraft`. A run stops before an attempt when the agent's Codex usage (5 h or weekly window) reaches `--max-usage` percent.

Results go to `results/<time>-<agent>.jsonl`, one line per attempt: `pass`, `failure` (`spec`, `no-ok (<status>)`, `no-eval`, `timeout`), the failed checks, measured values, number of `eval` calls and their statuses, seconds and tokens.
