# T243 — Free-tier quota guard before a long book run

## Keywords

Keywords: packages/tools/src/core/llm-picker.ts, openrouter-free.ts, openrouter-tool.ts, /api/v1/key, quota, samples/sample2-practical

## Goal

A book is ~129 requests with no pre-flight check; read /key usage and shard or refuse when the quota is short.

Concretely: when a pipeline picks an OpenRouter free-tier backend (`openrouter-free` / `openrouter-pool`
via `packages/tools/src/core/openrouter-free.ts` / `openrouter-pool-tool.ts` / `openrouter-tool.ts`),
nothing checks the key's remaining quota before a multi-chapter run starts, so a long book dies
mid-run on 429s. Deliver a pre-flight quota guard: query OpenRouter's `GET /api/v1/key`
(usage + limit for the active key, via the same key pool the backend uses), compare remaining
requests against the pipeline's expected request count (estimator input, e.g. chapters × requests per
chapter), and fail fast before the run with a clear `formatLogLine` error when the quota is short
(sharding across pool keys when a pool backend has several). Keep the check opt-out-able
(env flag) so offline/mock runs never hit the network.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Add a quota reader: query `GET https://openrouter.ai/api/v1/key` with the active key(s) and
      parse `usage`/`limit` into a `{ key, remaining }` shape (new module next to
      `packages/tools/src/core/openrouter-free.ts`).
- [ ] Add the guard: given expected request count + key pool remaining totals, decide
      ok / shardable / refuse; refuse throws a typed error naming shortfall before the run starts.
- [ ] Wire the guard into the OpenRouter backend pick path (`llm-picker.ts` / `openrouter-free.ts`)
      as a pre-flight step with an opt-out env flag (default on for free-tier backends, skipped for
      mock/ollama/router).
- [ ] Tests: unit tests for the parser and the ok/shard/refuse decision against a mocked fetch;
      green via `pnpm vitest:heavy packages/tools/tests/llm-picker.test.ts` (or the new co-located file).

## Done when

- `pnpm vitest:heavy packages/tools/tests/<new-or-touched test files>` exits 0 with assertions for
  quota parsing and the ok/shard/refuse decision.
- `pnpm exec biome ci packages/tools && pnpm typecheck` exits 0.
- A mock-fetch scenario with an exhausted key refuses before any chapter request is sent, and the
  error line names the shortfall.

<!-- provenance: row=da556830b753 layout=347ba342e2da -->
