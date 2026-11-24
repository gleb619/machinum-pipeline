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

- Nothing in the `mt` runtime imports `@mt/filters`, so builtins reach a run only when a pipeline module
  imports the package itself. Consequence: because `registerConfiguredFilters()` runs *before* that
  import, an `mt.json` `filters` entry with `kind: "builtin"` currently fails with
  `unknown filter 'min-length' — no registered filter with that name` unless something already registered
  the builtin set in the process. Tying the CLI/engine to the builtin library is open (T340); the
  `mt` umbrella package exposes no `./filters` sub-path for it yet either (T344).
- `registerConfiguredFilters()` runs on the local `mt run` / `mt resume` / `mt explain` paths only -
  `mt run --remote` (`utils/remote-run.ts`), `mt serve`/webui and the MCP server do not bind `mt.json`
  filters (T341).
- The registry is process-wide; per-project isolation (T333) and further catalogue/plumbing items
  (T332) are pending.
- `mt inspect` has no filter stats section yet - per-step counts are visible in `events.jsonl`
  (`step-done` → `stats`) only (T345).
- Sample coverage is pending: no `UC###` entry yet (see [FT index](#ft-index)), no tutorial pipeline
  (T335), no book-scale example (T336).

## FT index

`FT001` `odd` · `FT002` `even` · `FT003` `gt` · `FT004` `lt` · `FT005` `between` · `FT006`
`non-empty` · `FT007` `matches` · `FT008` `id-starts` · `FT009` `non-blank` · `FT010` `no-url` ·
`FT011` `no-ads` · `FT012` `no-boilerplate` · `FT013` `no-repetition` · `FT014` `no-typo-symbols` ·
`FT015` `min-length` · `FT016` `max-length` · `FT017` `chapter-longer-than-avg` · `FT018`
`series-filter` (alias) · `FT020` `gate`

IDs are sealed `filter` annotations - `FT` + at least 3 digits (`^FT\d{3,}$`), unique across
`@mt/filters`, allocated by taking the next free number in [Builtin filters](builtin.md#builtin-filters). The
`filter()` kind factory from `@mt/core` mints them; `defineBuiltinFilter()` calls it with
`{ name, description, refs: [uri], meta: { uri, appliesTo, params } }` and `annotate()`s the result onto
the definition record, so a filter file never hand-writes the factory call. List the registry with
`pnpm annotations --kind filter`; read an annotation off a value with `annotationOf(value, 'filter')`.
No `UC###` entry covers filters yet - the use-case index stays the place to add one
([uc.md](../../guiding/uc.md)).
