# T242 — Per-stage LLM request accounting for quota planning

## Keywords

Keywords: packages/core/src/metrics, metrics-stage.ts, metrics-store.ts, translation-stage, TranslateChapterStats, run summary

## Goal

Calls appear only in per-chapter log lines; add a per-stage rollup (calls, cache hits) to plan the free tier.

Concretely: today the only LLM-call visibility is `TranslateChapterStats.calls` printed per chapter by the
translation stage (`packages/tools/src/normalization/translation-stage/lines.ts`), and memo hits are invisible.
The metrics system (`packages/core/src/metrics.ts`, `metrics-stage.ts`, `metrics-store.ts`) records
tool/stage invocations but has no LLM-request or cache-hit counters, so quota planning over a whole run means
grepping logs. Deliver a per-stage rollup — for each `wrap()` stage path, count LLM requests sent and
cache/memo hits — surfaced at run end (summary row + one log line), so a run's free-tier usage is one
query/one line away.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Add LLM-request accounting fields to the metrics layer: extend `MetricsEvent` (or a dedicated
      counter record) with `llmCalls` and `llmCacheHits`, update `SqliteMetricsStore` schema/columns in
      `packages/core/src/metrics-store.ts` and the exporter-facing types in `packages/core/src/metrics.ts`.
- [ ] Emit the counters: the translation stage counts memo hits (`opts.memo` hits in
      `translateBlockLines`/`lines.ts`) and passes calls + hits into the stage metrics event
      (`metrics-stage.ts` converter or `wrap()` chain), keyed by `stagePath`.
- [ ] Add a per-stage rollup at run end: aggregate events by stage path into a
      `{ stagePath, llmCalls, llmCacheHits }` rollup written to the run summary and printed as one
      `formatLogLine` log line when the run finishes.
- [ ] Tests: extend `packages/core/src/metrics-store` tests for the new columns and add a translation-stage
      test asserting memo hits + calls reach the metrics event; all green via
      `pnpm vitest:heavy <changed test files>`.

## Done when

- `pnpm vitest:heavy packages/core/src/metrics-store.test.ts packages/tools/src/normalization/translation-stage/lines.test.ts`
  (or equivalent co-located test files) exits 0 with new assertions covering per-stage `llmCalls` +
  `llmCacheHits` rollup.
- `pnpm exec biome ci packages/core packages/tools && pnpm typecheck` exits 0.
- A run with the translation stage prints one per-stage rollup log line containing both counters.

<!-- provenance: row=8b9be3fcb98c layout=347ba342e2da -->
