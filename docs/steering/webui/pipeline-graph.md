# Pipeline graph & source (T268)

← [webui](../webui.md)

`GET /api/pipelines` returns `{ path, declared }[]` from `discoverPipelines()` in `@mt/core`, so
`mt.json -> imports` are merged by `readMtConfig`. A malformed config surfaces as an error (500),
not an empty list; declared files that do not exist are skipped.

Two read-only routes feed the UI pipeline viewer. Both take one query parameter, `declared` — the
`mt.json -> pipelines` entry naming the pipeline — and both answer only for paths listed there.

- `GET /api/pipelines/graph?declared=pipelines/books.ts` →
  `{ declared, pipelines: [{ name, nodes: [{ id, kind, name, step, cardinality?, parallel? }], edges: [{ source, target }] }] }`.
  `kind` is one of `source | tool | flatMap | tap | subflow | fork | target`; `step` keeps the raw
  engine type (`batch` → `subflow`, `split` → `flatMap`, `filter` → `tool`). Node ids are
  `<pipelineId>#<1-based step>`; nested scopes prefix with `<ownerId>::`. A `fork` node carries
  `branches[]` (one lane per child pipeline with `entry`/`exit`), a `subflow`/`batch` node carries
  `container` (the child pipeline's `nodes`/`edges`); a `.fork(a, b, …)` is also `parallel: true`
  with `parallelNote: "branches run in parallel"`. The client expands branches into
  `fork → branch.entry`, branch edges and `branch.exit → next`, and flattens containers into
  group boxes (a nested container is flattened into its parent's box). Built by
  `buildPipelineGraph()` in `@mt/core` from the same explanation `mt explain` uses, so the module
  is imported (its top-level code runs) but nothing executes — no Runner, no source/tool/target,
  no run directory. Each module version is imported once per request process and explained with a
  shared `ExplainContext`, so a ladder DAG's reused stages are explained once.
  The on-disk cache fingerprint hashes only graph-relevant config (`uris`, `filters`, `defaults`,
  `settings` minus `settings.ui`); Studio layout writes go to `.mt/ui-settings.json`, never `mt.json`.
- `GET /api/pipelines/source?declared=…` → `{ declared, path, text }`. Raw file text, no import, no
  execution; never cached, so the editor sees the current bytes.
- `GET /api/pipelines/explain?declared=…` → `{ declared, explanation }`. The pure
  `buildExplanation()` model behind `mt explain --json` (runnable, per-pipeline steps with
  descriptions/cardinality/retry/onError/warnings). Same declared-path whitelist and error table;
  the module is imported with an mtime cache-bust so an edited file explains its new steps. No
  Runner and no run directory.
  Additive `&step=<n>` (optional `&pipeline=<id>`) trims the model to one pipeline and steps
  `1..step` in the webui layer and adds `target: { pipelineId, stepIndex }` (clamped); without
  `step` the full model is unchanged. See `docs/plans/partial-explain.md`.
- `GET /api/editor/typings` -> `{ schemaVersion, version, etag, files, compilerOptions, packages }`.
  The real `dist/**/*.d.ts` of `@mt/{core,common,tools,waypoint,filters}` plus each `package.json`,
  cached in process on package/dist mtimes and served with a strong `ETag` (bodyless `304`). The
  studio's Monaco worker registers every file at `file:///<path>` and resolves `@mt/*` through
  `compilerOptions.paths`; the client caches the payload in `localStorage` and falls back to the
  curated `MT_CORE_TYPINGS_FALLBACK` when the request fails. Editor diagnostics therefore match
  `tsc`, and `pnpm typecheck:samples` keeps that promise honest (T447/T448).

`declared` is matched on *resolved* paths, so `pipelines/books.ts`, `./pipelines/books.ts` and the
absolute path `GET /api/pipelines` returns all resolve to the same declaration; the response echoes
the canonical `mt.json` spelling. A file that is readable but not declared is unreachable — the
route never serves an arbitrary path.

Graphs are cached in process keyed by project root + `declared`, invalidated by the pipeline file's
mtime/size or `mt.json`'s mtime; simultaneous requests share one build. Nitro dev and `mt serve` hold
separate caches, so an edit in a different process is picked up only after the file changes on disk.

| Status | Body | When |
|---|---|---|
| 200 | `{ declared, … }` | declared pipeline resolved (graph) or read (source) |
| 400 | `{ error: "declared is required" }` | missing/blank query parameter |
| 400 | `{ error: "Path outside project" }` | path escapes the served project root |
| 404 | `{ error: "Pipeline not declared: <x>" }` | `mt.json` does not list that path |
| 404 | `{ error: "Pipeline not found: <x>" }` | declared, but the file is gone |
| 500 | `{ error: "<message>" }` | invalid `mt.json`, or the module threw while loading |
