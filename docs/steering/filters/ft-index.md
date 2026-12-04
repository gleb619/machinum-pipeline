# Filters — tests, dependencies, gaps, FT index

> Part of [the filters steering doc](../filters.md).

## Tests

- `packages/filters/tests/<name>.test.ts` - one file per builtin (+ `annotations.test.ts` for the
  `FT###` records, `helpers.ts` for shared fixtures). Note the package keeps its suite in `tests/`
  (`vitest.config.ts` includes `tests/**/*.test.ts`), not co-located in `src/`.
  Run: `pnpm test --filter=@mt/filters`.
- `packages/core/tests/filters.test.ts`, `dsl-filter.test.ts`, `dsl-filter-sugar.test.ts` - builders,
  registry, alias chains, grammar, param coercion, the two DSL forms.
- `packages/core/tests/engine/runner-filter.test.ts`, `runner-filter-batch.test.ts`,
  `runner-filter-prepare.test.ts`, `runner-filter-observability.test.ts` - step semantics: plain and
  per-member keep/drop, order, package rebuild, counters, `prepare` tee, error policy, and the exact
  log/event lines.
- `packages/cli/tests/utils/filters-config.test.ts` - mt.json validation, builtin bindings, module
  loading, collision and ordering errors.
- `packages/common/tests/chapter-threshold.test.ts` - the shared length/threshold arithmetic.
- `scripts/package-ownership.test.ts` - `defineFilter*()` ownership + `@mt/common` / `@mt/filters`
  import directions (`pnpm lint:ownership`).

## Dependencies

- `@mt/filters` → `@mt/core` (+ `@mt/common`) only; never `@mt/tools`.
- `@mt/common` → nothing (stdlib only; no `@mt/*` import, no engine types).
- `@mt/core` filter modules → core only (`uri.ts` for parsing/alias depth, `exchange.ts`, `types/`).
- `packages/cli` (`utils/filters-config.ts`) → `@mt/core` registry + its own module loader.

## Gaps and backlog

Tracked in [kanban](../../kanban.md); documented here so nobody re-derives them:

- The `mt` runtime imports `@mt/filters` for its builtins: the CLI entry point, the CLI shim
  (`packages/cli/src/utils/filters-config.ts`, used by `mt run`/`resume`/`explain`) and `mt install`,
  the `mt` umbrella root, `mt/filters`, and the binary's bundled modules. So an `mt.json` `filters`
  entry with `kind: "builtin"` resolves without a pipeline-module import, including on `mt serve` and
  `mt mcp`, whose pipeline modules are lazily imported.
- `loadGlobalContext()` resolves `mt.json -> filters` into `GlobalContext.filters`, so every entry
  point that builds a run context (CLI `run`/`resume`/`explain`, webui/`mt serve`, MCP) uses the
  same project-scoped map. `mt run --remote` executes on the server, which builds its own context.
  A library process that imports `@mt/core` directly still imports `@mt/filters` itself to get
  builtins before the context is loaded.
- The code registry is process-wide; project declarations are not (T333). Further catalogue/plumbing items
  (T332) are pending.
- `mt inspect` has no filter stats section yet - per-step counts are visible in `events.jsonl`
  (`step-done` → `stats`) only (T345).
- The prose walkthrough in [samples.md](../../guiding/samples.md) still has no filter stage. Everything
  else is covered: [UC087](../../guiding/uc.md) is the use-case entry for `filter://` steps and
  `.filter()` (`filterStream()` carries the annotation); the tutorial is
  `samples/sample1-tutorial/pipelines/pipe12-filters.ts` (named, inline and child-pipeline forms,
  asserted by `tests/pipe12-filters.test.ts`); the book-scale stages are
  `samples/sample2-practical/pipelines/01-normalization.ts` plus the `filter://gate/preprocess` pass in
  `03-preparation.ts` (`tests/filtering.test.ts`).

## FT index

`FT001` `odd` · `FT002` `even` · `FT003` `gt` · `FT004` `lt` · `FT005` `between` · `FT006`
`non-empty` · `FT007` `matches` · `FT008` `id-starts` · `FT009` `non-blank` · `FT010` `no-url` ·
`FT011` `no-ads` · `FT012` `no-boilerplate` · `FT013` `no-repetition` · `FT014` `no-typo-symbols` ·
`FT015` `min-length` · `FT016` `max-length` · `FT017` `chapter-longer-than-avg` · `FT018`
`series-filter` (alias) · `FT019` `chapter-min-length` · `FT020` `gate`

IDs are sealed `filter` annotations - `FT` + at least 3 digits (`^FT\d{3,}$`), unique across
`@mt/filters`, allocated by taking the next free number in [Builtin filters](builtin.md#builtin-filters). The
`filter()` kind factory from `@mt/core` mints them; `defineBuiltinFilter()` calls it with
`{ name, description, refs: [uri], meta: { uri, appliesTo, params } }` and `annotate()`s the result onto
the definition record, so a filter file never hand-writes the factory call. List the registry with
`pnpm annotations --kind filter`; read an annotation off a value with `annotationOf(value, 'filter')`.
The capability itself is [UC087](../../guiding/uc.md) in the use-case index - `filterStream()` carries
the matching `useCase('UC087')` annotation, so `pnpm annotations --kind useCase` and `pnpm usecases`
report it; the `FT###` records stay the per-filter references.
