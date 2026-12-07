# T586 — fix(webui): tool catalogue misses tools inside nested pipelines and process exports

## Keywords

Keywords: packages/webui/server/utils/find-tool.ts, packages/webui/server/utils/tool-catalogue.ts, toolsOf, exportedPipelines, nested pipeline, API tools

## Goal

`GET /api/tools` says it returns one row per tool used anywhere in the served project. On
`sample2-practical` it returns 7 rows while the explain model contains 31 tool names: 24 tools are
missing. This is the root cause behind the user seeing an almost empty Tools panel and Lab list.

`toolsOf()` scans only top-level `pipeline.steps`. `exportedPipelines()` skips `ProcessBuilder`
exports. The catalogue must walk nested subflows, batch/split children, fork branches and process
children, and must flatten process exports.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 23m30s

## Steps

- [ ] Add failing fixtures: a subflow child with a tool, a fork with two branch tools, a process export, a tool used both top-level and nested, and a self-referencing cycle.
- [ ] Replace top-level-only `toolsOf()` with a recursive walk over tool steps and nested pipeline steps; keep a `Set` cycle guard.
- [ ] Flatten `ProcessBuilder` exports in `exportedPipelines()`; deduplicate by object identity.
- [ ] Keep `name`, `source` and `usedBy` stable; do not change the public response shape.
- [ ] Add a sample2 smoke assertion for `word-counter`, `sort-chapters`, `summary-writer` and `glossary-extractor`.
- [ ] Re-run the catalogue and record the measured count against the explain model.

## Done when

- `pnpm --filter=@mt/webui exec vitest run tests/api/tools-registry.test.ts` exits 0 with nested, fork, process and cycle cases.
- Sample2 catalogue includes the previously missing 24 tools; explain/catalogue counts are reported.
- `pnpm lint && pnpm typecheck` exit 0.
<!-- provenance: row=d111632a11d7 -->
