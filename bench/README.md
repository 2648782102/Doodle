# Bench

An offline, opt-in harness that measures how a **real model** uses Doodle's four
tools — accuracy, cost, and turns — not how the code behaves on fixed inputs.
Contract tests live in `test/`; this measures the model-facing experience.

Nothing here ships in the npm package and nothing runs in CI: a run needs a
Codex binary, a model gateway, and network access. `npm test` only runs the
harness's own unit tests (`*.test.mjs`).

## Pieces

| File | Job |
|---|---|
| `executor.mjs` | Spawns `codex exec` with the MCP server attached and records a JSONL trace. Runs in an empty working directory: the repo's own `AGENTS.md` would otherwise be truncated by Codex and skew a run. |
| `trace.mjs` | The trace shape and hashing. |
| `graders/` | Pure functions from a trace to a score. A grader fix never costs another model call. |
| `report.mjs` | Aggregates traces into a scorecard. |
| `human-loop.mjs`, `human-judge.mjs` | Paired preference runs and blind judging. |
| `measure-context.mjs` | Token cost of the tool surface and a `get_board` reply. |
| `run-*.mjs` | Entry points: `run-cases`, `run-matrix`, `run-report`, `run-cross-review`, `run-human-loop`. |

## Environment

- `DOODLE_BENCH_CODEX` — path to the Codex binary.
- `DOODLE_BENCH_BASE_URL`, `DOODLE_BENCH_MODEL`, `DOODLE_BENCH_BEARER` — model access.

Recorded runs live under `bench/runs/`, which is git-ignored. Treat published
numbers as dated measurements, not guarantees: re-run before quoting one.

The `AGENTS.md`-budget note in `executor.mjs` is why the handbook has a 32 KB
ceiling enforced by `scripts/repo-check.mjs`.
