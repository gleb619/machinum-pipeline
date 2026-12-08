# T602 — fix(core): context.json must not persist project env secrets

## Keywords

Keywords: packages/core/src/engine/runner/state.ts, context.json, RunContext, GlobalContext.env, loadGlobalContext, secrets.envFile, process.env, redaction

## Goal

`persistState()` spreads the whole `RunContext` into `context.json` (`state.ts:233-235`).
`runContext.global` is the enumerable `GlobalContext`, whose `env` field holds every
`secrets.envFile` value plus the merged process environment (`config.ts:98-120`,
`types/contexts.ts:155`).

A run with `OPENROUTER_API_KEYS`, `MT_SECRETS_PASSWORD` or a paid provider key therefore writes
those values in plaintext under `.mt/runs/<id>/context.json`, next to the checkpoint. The
project promises that run state holds references only.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Replace the spread with an explicit persisted-context allowlist: runId, pipelineId, startedAt, checkpoint, artifactsDir, project name/root, defaults, redacted settings.
- [ ] Never persist `global.env`; prove with a grep + test that resume does not read it.
- [ ] Reuse the existing credential redactor from the info endpoint (or a core helper) for `settings` values that look like keys.
- [ ] Add a sentinel test: run with `MT_SENTINEL_SECRET=...` and assert 0 occurrences under `.mt/runs/**`.
- [ ] Add a resume test to prove the reduced context is sufficient for a paused run.
- [ ] Check historical runs are not rewritten; document the fix in docs/steering/core/engine.md.

## Done when

- The sentinel test finds 0 occurrences of its value in `.mt/runs/**`.
- `scripts/heavy-run.sh pnpm --filter=@mt/core exec vitest run tests/engine` exits 0, including resume and crash-recovery cases.
- `pnpm --filter=@mt/core run typecheck` exits 0.
<!-- provenance: row=4554786f8ab7 -->
