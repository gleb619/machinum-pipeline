# T606 — feat(cli): mt doctor preflight for config, backend, vault refs and stages

## Keywords

Keywords: packages/cli/src/commands/doctor, samples/sample2-practical/check-llm.ts, readLlmConfig, readCandidates, ollamaHealth, listOllamaModels, vault refs, preflight

## Goal

`sample2-practical/check-llm.ts` is a 419-line ad-hoc preflight. It resolves the effective
backend and model, lists per-stage candidates, probes ollama reachability and model presence, and
probes router free models. It exists because a wrong `mt.local.json` backend or an unresolved
vault ref fails only after a long run starts.

There is no `mt doctor`. A user must copy a sample script to learn why a project will not run.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 2h
Estimated: 2h

## Steps

- [ ] Design `mt doctor [--json] [--probe]`: resolve `mt.json` + imports + env, list every stage, model, candidate and secret ref, and flag unresolved refs without printing values.
- [ ] Extract the probe core from `check-llm.ts` into a reusable module; leave the sample as a thin wrapper.
- [ ] Probe only with `--probe`: one short completion per distinct backend/model, 10 s timeout, redacted error text.
- [ ] Print one line per check with ok/warn/fail and exit 1 on any fail; `--json` returns a versioned document.
- [ ] This adds a CLI command, so get explicit approval of this plan before implementation (API-change gate).
- [ ] Tests: mock ok, connection refused, missing model, unresolved `secrets:` ref, malformed `mt.json`, `--json` schema.

## Done when

- `mt doctor` on `samples/sample2-practical` lists all 14 stages and their backend/model with no network calls.
- `mt doctor --probe` against a dead port exits 1 with one clear line per failed stage.
- `pnpm --filter=@mt/cli exec vitest run tests/commands/doctor.test.ts` exits 0; SKILL.md updated.
<!-- provenance: row=5625af5dc1cb -->
