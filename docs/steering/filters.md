# Filters (`filter://`)

← [Architecture](../guiding/architecture.md) ·
[core](core.md) · [tools](tools.md) · [waypoint](waypoint.md) · [UC index](../guiding/uc.md)

A **filter** is a named keep/drop decision on one exchange: it returns a boolean, never mutates the
exchange, and never fails a run because an item is dirty. Dropping is a first-class, observable
operation - the only place in the engine where "this item should not continue" is a value rather than
an error.

**Use case:** [UC087](../guiding/uc.md) ("Drop items with filters") covers both spellings -
`.subflow('filter://…')` and `.filter(predicate)`. `filterStream()`
(`packages/core/src/engine/runner/tools.ts`), where the two forms converge into one engine node,
carries the machine-readable `useCase('UC087')` annotation; the `FT###` ids in
[ft-index](filters/ft-index.md) name individual filters, not the capability.

Path: primitives in `packages/core/src/` (`filters.ts` registry + builders, `filter-uri.ts` grammar,
`types/filter.ts` shapes, `engine/runner.ts` step); builtin library in `packages/filters/src/`
(`@mt/filters`).

**Package ownership (hard rule).** Reusable filter implementations live only in
`packages/filters/src`, exactly one file per filter. The registry, builders, `filter://` grammar and
the engine step live only in `packages/core/src`. Text/length helpers shared with the chapter tools
live only in `packages/common/src` (`@mt/common`) - `@mt/filters` reaches them through `@mt/common`
and never imports `@mt/tools`, and `@mt/common` imports no `@mt/*` package at all (pure stdlib).
Samples and `mt.json` modules may keep tiny one-off filters as glue; anything reusable is promoted to
`packages/filters/src` with tests and docs. Enforced by `pnpm lint:ownership`
(`scripts/package-ownership.test.ts`: `defineFilter*()` owners + the `@mt/common` / `@mt/filters`
import directions).

**Registration is a side effect.** `import '@mt/filters'` registers every builtin and builtin alias,
like `@mt/waypoint` registers waypoints. The code registry is **process-wide**, so an importing
process sees the full builtin set. The `mt` runtime imports the package itself: `@mt/cli` (the entry
point, its `filters-config.ts` shim and `mt install`) and the `mt` umbrella (`mt` root, `mt/filters`,
the single-file binary's bundled modules) register the builtins before `mt.json` is read. The entry
point matters for `mt serve` and `mt mcp`: those load project pipelines in lazily imported server
modules that reach `@mt/core` directly, so the builtin set must already be installed when
`loadGlobalContext()` resolves a `kind: "builtin"` binding. `@mt/core` cannot import it (layering);
library users importing `@mt/core` directly still import `@mt/filters` themselves.

`mt.json -> filters` is **not** part of that process-wide registry: each declaration is resolved into
`GlobalContext.filters` at load time, so two projects in one `mt serve` process never collide.

## Sections

- [contract](filters/contract.md) — contract, registry and builders, `filter://` URI grammar
- [dsl](filters/dsl.md) — DSL surface, engine semantics, observability, adding a filter
- [builtin](filters/builtin.md) — builtin filters and aliases, `mt.json` filters block, catalogue tooling
- [ft-index](filters/ft-index.md) — tests, dependencies, gaps and backlog, FT index
