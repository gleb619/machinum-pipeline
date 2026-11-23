# Filters (`filter://`)

← [Architecture](../guiding/architecture.md) ·
[core](core.md) · [tools](tools.md) · [waypoint](waypoint.md) · [UC index](../guiding/uc.md)

A **filter** is a named keep/drop decision on one exchange: it returns a boolean, never mutates the
exchange, and never fails a run because an item is dirty. Dropping is a first-class, observable
operation - the only place in the engine where "this item should not continue" is a value rather than
an error.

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
like `@mt/waypoint` registers waypoints. The registry is **process-wide**, so an importing process
sees the full set; nothing in the `mt` runtime imports `@mt/filters` yet (see
[Gaps](#gaps-and-backlog)).

## Contents

- [Contract](#contract)
- [Registry and builders](#registry-and-builders)
- [`filter://` URI grammar](#filter-uri-grammar)
- [DSL surface](#dsl-surface)
- [Engine semantics](#engine-semantics)
- [Observability](#observability)
- [Adding a filter](#adding-a-filter)
- [Builtin filters](#builtin-filters)
- [Builtin aliases](#builtin-aliases)
- [mt.json `filters` block](#mtjson-filters-block)
- [Catalogue tooling](#catalogue-tooling)
- [Tests](#tests)
- [Dependencies](#dependencies)
- [Gaps and backlog](#gaps-and-backlog)
- [FT index](#ft-index)

## Contract

```ts
type FilterDecision = boolean | { keep: boolean; reason?: string }

type FilterPredicate = (
  ex: Readonly<Exchange<unknown>>,
  params: FilterParams,
  ctx: Readonly<FilterContext>,
) => FilterDecision | Promise<FilterDecision>
```

- `true` keeps the exchange, `false` drops it; the object form adds a free-form `reason` that only
  shows up in the DEBUG drop line. Anything else (a string, `undefined`, `{ keep: 'yes' }`) throws a
  `TypeError` - a decision shape error, not a drop.
- The predicate must not mutate the exchange and must not do I/O side effects: the same exchange can
  be evaluated twice (resume replays input, `prepare` streams a tee of it).
- A throw is a **filter failure**, not a drop: it goes through the step's `onError` policy
  (dead-letter / skip / fail-run), never through `onDrop`.
- Wrong-type payloads are handled by the filter itself, never by a crash. The builtins drop an item
  whose payload type does not match (`appliesTo` is the declared hint), so a dirty stream degrades
  instead of failing the run.
- `FilterAppliesTo` (`'number' | 'string' | 'exchange'`) is advisory metadata for the catalogue - the
  payload type is not knowable at run time, so a mismatch is an item error, never a definition error.
  The engine does not enforce it.
- `FilterContext` carries `{ run: RunContext, step: StepInfo }` - use `ctx.run.logger`, never
  `console.*`. Sync predicates are preferred (the engine awaits whatever it gets).

## Registry and builders

`@mt/core` owns two fluent builders and one process-wide registry instance (`filters`):

```ts
import { defineFilter, defineFilterAlias, filters, listFilters, listFilterAliases,
         resolveFilter, tryResolveFilter, parseFilterUri, resetFilterRegistry } from '@mt/core'

const odd = defineFilter('odd')
  .describe('Keeps odd integers')               // optional catalogue text
  .appliesTo('number')                          // optional advisory metadata
  .when((ex) => Number.isInteger(ex.item) && (ex.item as number) % 2 !== 0)
  .register()

const atLeast = defineFilter('at-least')
  .params([{ name: 'n', in: 'path', type: 'number', required: true }])
  .prepare(async (input, params, ctx) => {      // stateful: one pre-pass, then the predicate
    ctx.run.logger.debug(`at-least/${params.n}`)
    return (ex) => (ex.item as number) >= (params.n as number)
  })
  .register()

const cheap = defineFilterAlias('cheap')
  .to('filter://lt/10')                         // any `filter://` URI, alias or not
  .describe('Alias of filter://lt/10')
  .register()

resolveFilter('filter://cheap')   // -> { filter, params, pathParams, uri } (aliases expanded)
listFilters(); listFilterAliases() // registry snapshots for reports
```

- Exactly one of `.when()` (stateless) or `.prepare()` (stateful pre-pass) - both or neither is a
  definition-time `TypeError`.
- `.prepare(async (input, params, ctx) => predicate)` receives an `AsyncIterable` of the step input
  and returns the predicate used for the pass. The iterable is a **tee**: the pre-pass consumes a
  replayable copy, the main stream is untouched.
- `register()` freezes the entry. Annotations therefore cannot be attached to a registry entry -
  `@mt/filters` seals the `FT###` annotation on the **definition record** instead (see
  `defineBuiltinFilter()`), which is what `pnpm filters` reads.
- Filters and aliases share **one namespace**, so a duplicate name across both is a hard
  `TypeError` (`filter 'x' is already registered; duplicate names are not allowed`); re-registering the
  *same* definition (same builder origin) is a no-op, so a double import is safe.
- `resolveFilter()` expands aliases before looking for a filter, capped at `MAX_URI_ALIAS_DEPTH`
  (10 hops, the same bound as URI scheme aliases) and rejecting cycles with the full chain
  (`circular filter alias: a -> b -> a`). An unknown name throws a message listing the registered
  filters. `tryResolveFilter()` is the non-throwing variant used by the DSL: `{ kind: 'filter', … }` or
  `{ kind: 'pending', uri }` (the URI is kept, resolution deferred to step initialization).
- Param coercion happens in the registry at resolve time: `string` verbatim, `number` must be finite,
  `boolean` accepts `true|1` / `false|0`, `range` is one positional `min..max`. Missing required,
  unknown option, extra positional, bad shape, `min`/`max` violation → `TypeError` carrying the op
  label, e.g. `.subflow('filter://gt'): filter 'gt' requires parameter 'n'`,
  `.subflow('filter://odd/5'): filter 'odd' takes no path parameters, got '5'`,
  `filter 'x' has no option 'k'`, `parameter 'range' must be a range like '1..10', got 'a'`.
- Inline (predicate) filters never touch the registry - `.filter(pred)` builds a step directly.

## `filter://` URI grammar

```text
filter://<name>[/<param>…][?<key>=<value>[&<key>=<value>…]]
```

| Element | Rule |
|---|---|
| `<name>` | Lowercase kebab-case (`^[a-z][a-z0-9-]*$`), a registered filter or alias. `assertFilterName()` rejects anything else. |
| Path segments | Positional parameters, in the order the filter declares its `in: 'path'` params. Percent-decoded (`%2F` for a `/` inside a value, e.g. `filter://matches/a%2Fb`). A lone `from..to` segment is read as a `range` (`filter://between/1..10`). |
| Query keys | Named `in: 'query'` params; an unknown key is a definition-time error. |
| Absent params | Required → error; optional → the declared `default`. |
| Alias | Expanded through the same registry before coercion; transparent (no engine node, no runtime cost). |

`parseFilterUri()` (`packages/core/src/filter-uri.ts`) is the single grammar module behind both the
DSL sub-source and the registry; it reuses the generic URI registry parse (`uri.ts`). Errors are
definition-time `TypeError`s prefixed with the op label `.subflow('filter://…')`, mirroring
`batchOp()` for `batch://`.

`filter://` is a **sub-source only**: valid in `.subflow(...)` / `.filter(...)`, invalid in `.from()`
and `.to()` - there is no `FilterSource`/`FilterTarget` waypoint and no URI-scheme registration for it.

## DSL surface

```ts
import { definePipeline, pipe } from '@mt/core'

definePipeline()
  .from('fs-in://book/chapters.json')
  .subflow('filter://odd')                       // named filter: the canonical form
  .subflow('filter://no-repetition?min=8')       // batch packages are judged per member
  .filter((ex) => typeof ex.item === 'string')   // inline predicate, registry-free
  .filter<Chapter>((ex): ex is Exchange<Chapter> => isChapter(ex)) // type-guard narrowing
  .to('fs-out://out')

pipe()                                          // child-pipeline sugar: definePipeline() for a subflow
  .use(splitTool)
  .subflow('filter://min-length/200')
  .to('console://')
```

- **Two spellings, one step.** `.subflow('filter://<name>[/<params>][?query]')` is the named form
  (carries a `FilterRef`); `.filter(predicate)` is the inline form (carries an
  `InlineFilterPredicate`, no declared params - it always gets `{}`). Both compile to
  `{ type: 'filter', config: FilterStepConfig }` in the flat step list - a real engine node,
  checkpointed like any step, no child pipeline and no nested run.
- `.filter()` takes **only** a function. A string or a `Filter` object is a definition-time
  `TypeError`: `.filter(cb): expected a predicate function — named filters use
  .subflow('filter://…')`. A bare name (`filter://` missing) fails the same way.
- `.subflow('filter://…', pipe)` is a `TypeError` too - "the filter form takes no child pipeline -
  a filter is a per-envelope pass/drop".
- The type-guard overload narrows the builder: `.filter<Chapter>((ex): ex is Exchange<Chapter> => …)`
  returns `PipelineBuilder<Chapter, O>`, so downstream steps see the narrowed item type.
- Inline steps are named `inline:<pipelineId>#<stepOrdinal>`; `uri` mirrors the name so drop lines and
  summaries stay readable. A named step uses the filter name as `StepInfo.name`.
- Resolution timing: a code-registered filter (or an alias resolving to one) is resolved and its params
  validated **at definition time**; an unknown name stays `{ kind: 'pending', uri }` and resolves at
  step initialization, where `mt.json` `filters` may have registered it in the meantime. Grammar errors
  always fail fast at definition time.
- `onError` can be set per step (`.subflow(...)` config / pipeline default / global default), exactly
  like any other step type; `onDrop` is not consulted by a filter step.
- `pipe()` is `definePipeline()` with child-oriented naming (same builder class) - the idiomatic
  argument to a real `.subflow(uri, pipe)`, used here only to show the named form inside a child.
- **Not the waypoint `filter` hook.** `defineWaypoint(base, { filter: (env) => boolean })` gates a
  source read or a target write inside one waypoint; a `filter://` filter is a pipeline **step**,
  visible in the checkpoint tree, logged and counted.

## Engine semantics

The `filter` step (`packages/core/src/engine/runner.ts`, `case 'filter'` → `filterStream()`) is a pure
stream transformer: one pass, **sequential**, **order-preserving**, no fan-out and no grouping (that is
`.flatMap()` and the `batch://` subflow). Without an upstream stream it starts from `emptyEnvelope()`,
exactly like `tap`/`fork`.

- **Plain envelope**: judged on its own `item`. Keep yields the envelope unchanged (id, meta, variables
  intact); drop removes it - no downstream step, no target write, and not an error.
- **Batch package** (`env.items !== undefined`): every member is judged separately on a projected
  exchange `{ id: env.id, item: member, items, meta, variables }`, so one rule covers both shapes.
  Survivors are rebuilt once: `createExchange(kept, { id, meta, variables, items: kept })` - the
  package keeps its own id (Sources mint ids, the engine never does), meta and variables; `item` and
  `items` become the kept array. If nothing survives, the package is dropped whole; a zero-member
  package never continues downstream.
- **A member failure is a package failure.** The loop breaks, the error goes through the policy once for
  the whole envelope (one dead-letter entry at most) and contributes no counters. There is no
  per-member error policy.
- **`prepare` pre-pass** runs lazily once per run attempt, before the first decision, over the current
  stream segment (from the resume point). It receives a replayable tee: only what the hook pulls is
  buffered, and those envelopes are replayed into the filter loop before the live tail continues - a hook
  that consumes nothing costs nothing. The returned predicate closes over the derived state
  (an average, a threshold, a set of seen ids).
- **Derived state is never persisted.** On resume the hook runs again over the post-checkpoint input, so
  state is per-attempt. Because the pre-pass reads input that may already have been written to an append
  target, filters with `prepare` are **at-least-once**: keep the pre-pass cheap, the predicate
  idempotent, and put no external side effects in the hook.
- **Counters commit per package**, not per member, so a package skipped by the error policy never leaves
  a half-counted tally behind.
- **Failure policy**: a throwing predicate or a malformed decision follows the step's `onError`
  (dead-letter / skip / fail-run); `onDrop` is not consulted. The step is checkpointed like any other
  (`StepInfo = { stepId, name: <filter name>, type: 'filter' }`).

## Observability

Every line is one `formatLogLine` line (see [tech.md](tech.md)); runtime code never calls `console.*`.

| Event | Level | Line |
|---|---|---|
| Single drop | DEBUG | `filter '<uri>' dropped <id>` + meta `{"filter","id"}` (plus `"reason"` when the decision carried one) |
| Batch member drop | DEBUG | `filter '<uri>' dropped <id> member <index>` + meta `{"filter","id","index"}` (+ `"reason"`) |
| Step summary | INFO | `filter '<uri>' kept N dropped M` + meta `{"filter","kept","dropped"}`, emitted when the stream drains |
| Filter failure, dead-letter | WARN | `Filter <name> failed, written to dead-letter queue: …` |
| Filter failure, skip | WARN | `Filter <name> failed, skipping item: …` |
| Malformed decision | via `onError` | `filter '<name>' returned a non-boolean decision: …` (`TypeError`, then the step policy) |

DEBUG lines need `MT_LOG_LEVEL=debug` (see [tech.md](tech.md)); the runtime never calls `console.*`.
The same `{ filter, kept, dropped }` triple (`FilterStepStats`, `filter` = the step URI) rides on the
`step-done` event, so it lands in `events.jsonl` and the run event stream. `prepare` adds no log line
of its own - the pre-pass is part of the step.

## Adding a filter

1. New file `packages/filters/src/<name>.ts`, one filter per file, kebab-case matching the registry
   name; a family of closely related filters may share a file (`numeric.ts`, `length.ts`).
2. Declare it through `defineBuiltinFilter()` / `defineBuiltinFilterAlias()`
   (`packages/filters/src/builtin.ts`) with the next free `FT###` id - the helper registers the filter
   and seals the annotation in one step, so the catalogue can never drift from the registry.
   Use `stringItem` / `numericItem` / `numberParam` / `stringParam` / `rangeParam` from
   `./builtin.js` instead of re-deriving payload unwrapping and param reads.
3. Export the definition record **and** register it in `packages/filters/src/index.ts`: add the import,
   the `export { … } from './<name>.js'` line, and the entry in `BUILTIN_FILTERS` (or
   `BUILTIN_FILTER_ALIASES`) in registration order - that table is the catalogue source.
4. Put reusable measurement helpers in `packages/common/src` (`@mt/common`, stdlib only) when the
   chapter tools need the same arithmetic; keep filter-only logic in the filter file.
5. Co-locate tests: `packages/filters/tests/<name>.test.ts` (predicate + param/grammar behaviour) -
   run `pnpm test --filter=@mt/filters`.
6. Use `pnpm filters` to confirm the row, `pnpm annotations --kind filter` for the `FT###`; then
   `pnpm build` (the reports read `dist`), and update [SKILL.md](../SKILL.md) when the DSL, grammar or
   mt.json surface changed.

## Builtin filters

Source of truth: `packages/filters/src/*.ts` (`defineBuiltinFilter()` records, `FT###` sealed
annotations). Render the live table with `pnpm filters` (needs `pnpm build`); `pnpm filters --json` for
machine output.

| FT | Name | Usage | Applies to | Params | Behaviour | Source |
|---|---|---|---|---|---|---|
| FT001 | `odd` | `filter://odd` | number | — | Keeps odd integers; drops non-integer and non-numeric items | `numeric.ts` |
| FT002 | `even` | `filter://even` | number | — | Keeps even integers; drops non-integer and non-numeric items | `numeric.ts` |
| FT003 | `gt` | `filter://gt/<n>` | number | `n` path | Keeps numbers greater than `n`; drops non-numeric items | `numeric.ts` |
| FT004 | `lt` | `filter://lt/<n>` | number | `n` path | Keeps numbers less than `n`; drops non-numeric items | `numeric.ts` |
| FT005 | `between` | `filter://between/<range>` | number | `range` path (`a..b`) | Keeps numbers inside `a..b` (inclusive); drops non-numeric items | `numeric.ts` |
| FT006 | `non-empty` | `filter://non-empty` | exchange | — | Keeps non-empty values (drops `null`, blank strings, empty arrays; `0` / `false` stay) | `non-empty.ts` |
| FT007 | `matches` | `filter://matches/<pattern>` | string | `pattern` path | Keeps strings matching the regex; drops non-string items; an invalid pattern is a `TypeError` | `matches.ts` |
| FT008 | `id-starts` | `filter://id-starts/<prefix>` | exchange | `prefix` path | Keeps exchanges whose `id` starts with `prefix` | `id-starts.ts` |
| FT009 | `non-blank` | `filter://non-blank` | string | — | Drops empty and whitespace-only strings; drops non-string items | `non-blank.ts` |
| FT010 | `no-url` | `filter://no-url` | string | — | Drops URL lines (bare links, image links, invites, link-heavy lines); drops non-string items | `no-url.ts` |
| FT011 | `no-ads` | `filter://no-ads` | string | — | Drops ad/patronage banner lines (patreon, ko-fi, "advanced chapters at", "visit our site"); drops non-string items | `no-ads.ts` |
| FT012 | `no-boilerplate` | `filter://no-boilerplate` | string | — | Drops site-reader boilerplate ("chapter end", "report mistakes", previous/TOC/next nav); drops non-string items | `no-boilerplate.ts` |
| FT013 | `no-repetition` | `filter://no-repetition?min=<number>` | string | `min` query (default 8, ≥ 1) | Drops character-spam lines (tiny alphabet repeated, e.g. `AAAAAAAA`, `AHAHAHAH`, `-------`); drops non-string items | `no-repetition.ts` |
| FT014 | `no-typo-symbols` | `filter://no-typo-symbols` | string | — | Drops lines made of mojibake, replacement characters, Zalgo marks or emoji/punctuation walls; drops non-string items | `no-typo-symbols.ts` |
| FT015 | `min-length` | `filter://min-length/<n>` | string | `n` path (≥ 0) | Keeps strings at least `n` characters long (UTF-16 code units); drops non-string items | `length.ts` |
| FT016 | `max-length` | `filter://max-length/<n>` | string | `n` path (≥ 0) | Keeps strings at most `n` characters long (UTF-16 code units); drops non-string items | `length.ts` |
| FT017 | `chapter-longer-than-avg` | `filter://chapter-longer-than-avg?factor=<number>` | string | `factor` query (default 1.5, ≥ 0) | **`prepare`**: keeps chapters whose body exceeds `factor ×` the stream mean; drops non-text items | `chapter-longer-than-avg.ts` |
| FT019 | `preprocess-needed` | `filter://preprocess-needed?plan=<path>[&force=<bool>]` | exchange | `plan` query (required), `force` query (default false) | **`prepare`**: keeps the whole stream only when the quality artifact at `plan` has `verdict: 'preprocess'` (or `force=true`); drops everything on a missing, unreadable or malformed artifact, or any other verdict | `preprocess-needed.ts` |

Export names are the camelCase symbols in the last column's file (`nonEmpty`, `noTypoSymbols`, ...) -
one definition record per filter, re-exported by `packages/filters/src/index.ts`.

`chapter-longer-than-avg` measures the body without its leading H1 via `@mt/common` (`bodyCharsOf`,
`meanLength`, `thresholdOf`, `exceedsThreshold`) - the same measure `@mt/tools` uses to mark chapters
oversized. The boundary is strictly greater (a chapter exactly at `factor × mean` drops); an empty or
text-free segment yields a zero threshold, so only an empty chapter drops. Batch packages contribute all
their members to the mean.

`preprocess-needed` is the reusable stage gate of a book pipeline: `plan` points at the quality artifact
(`schema/quality.json`), read once by `prepare` (never per envelope); a relative `plan` resolves against
`ctx.run.global.project.root`, an absolute one is used as-is. Missing, unreadable or malformed artifacts
and any verdict other than `preprocess` drop the whole stream; `force=true` keeps everything regardless
(the `MT_FORCE_BRANCH=preprocess` equivalent). It carries no logging of its own - the engine's
`filter '...' kept N dropped M` summary is the observation point.

## Builtin aliases

An alias is a name in the filter namespace that expands to another `filter://` URI before resolution -
transparent, no engine node, no runtime cost. Builtin aliases are declared one per file in
`packages/filters/src/` (`series-filter.ts`), registered through `defineBuiltinFilterAlias()` and listed
in `BUILTIN_FILTER_ALIASES` (`index.ts`), never inline in another module.

| FT | Alias | Target | Why | Source |
|---|---|---|---|---|
| FT018 | `series-filter` | `filter://chapter-longer-than-avg?factor=1.5` | Readable name for the series-split use case: keep oversized chapters so a split tool ([UC056](../guiding/uc.md)) breaks them into parts | `series-filter.ts` |

`SERIES_FILTER_TARGET` is the one constant both the alias and its tests use. Filter aliases are the same
transparent-alias mechanism as tool/waypoint/scheme aliases ([UC085](../guiding/uc.md)), just in the
filter namespace.

## mt.json `filters` block

`mt.json -> filters` declares project-scoped names in the `filter://` namespace. The CLI
(`packages/cli/src/utils/filters-config.ts`, `registerConfiguredFilters(projectRoot)`) binds them to the
process-wide registry **before the pipeline module is imported**, so `.subflow('filter://<name>')`
resolves at definition time. `mt run`, `mt resume` and `mt explain` do this; repeated calls for the same
project root are idempotent (a stable per-project origin, so re-loading never raises a duplicate error).
The call returns the declared names in declaration order.

```json
{
  "filters": {
    "short": { "kind": "builtin", "use": "min-length", "n": 200 },
    "big": {
      "kind": "builtin",
      "use": "chapter-longer-than-avg",
      "factor": 2,
      "describe": "Chapters over 2x the stream average"
    },
    "inside": { "kind": "builtin", "use": "between", "range": { "from": 10, "to": 50 } },
    "title-only": { "kind": "module", "from": "filters/title-only.ts" }
  }
}
```

The config key **is** the registry name (validated against `FILTER_NAME_PATTERN`), so `filter://short`
and `filter://title-only` resolve to it. A key that collides with an existing filter or alias is a hard
error (`filters.<name>: filter '<name>' is already registered; duplicate names are not allowed`) - no
silent shadowing.

**`kind: "builtin"`** (a binding, registered as an *alias* of the target):

- `use` is required: the registry name of an already registered filter (`kind`, `use`, `describe` plus any
  other key). An unknown `use` fails with `unknown filter '<use>' — no registered filter with that name`,
  so the builtin set must already be in the process (see [Gaps](#gaps-and-backlog)).
- Every remaining top-level key is a parameter of that filter: `string`, finite `number`, `boolean`, or a
  `{ "from": n, "to": n }` object for a `range`. Unknown key → `filter '<use>' has no parameter '<key>'`
  (`(it takes no parameters)` when the target declares none); a missing required path param →
  `filter '<use>' requires parameter '<name>'`; skipping an earlier path param and supplying a later one →
  `path parameters must be supplied in order`.
- Values are percent-encoded into a `filter://<use>/<path>?<query>` URI and validated with
  `resolveFilter()` (coercion, defaults, `min`/`max`) *before* the alias becomes visible, so a bad config
  fails at load, not mid-run.

**`kind: "module"`** (a new filter, registered from a project file):

- `from` is required and must be relative to the mt.json directory, stay inside the project tree
  (absolute paths and `..` escapes are rejected), and end in `.ts`/`.mts`/`.cts`/`.js`/`.mjs`/`.cjs`.
  Only `kind`, `from`, `describe` are allowed - parameters are not valid for this kind.
- Loaded through the pipeline-module loader (`importPipelineModule()`); a load failure is reported as
  `filters.<name>.from: cannot load '<from>': <reason>`.
- The default export is either a predicate function, or an object `{ when | predicate, prepare?, params?,
  appliesTo?, description? | describe? }` (exactly one of `when`/`predicate`/`prepare`). Module-level
  `description`/`params`/`appliesTo` exports are read as fallbacks; `describe` in the config wins over the
  module's own description. `params` entries are validated (`name`, `in: path|query`,
  `type: string|number|boolean|range`), `appliesTo` must be one of `number|string|exchange`.
- `describe` (either kind) is catalogue text only - it never changes behaviour.

## Catalogue tooling

| Command | What |
|---|---|
| `pnpm filters` | Markdown catalogue of `packages/filters/dist` definition records (one row per builtin: `FT ID`, name, usage, export, `appliesTo`, path params, query params, description, source) plus the alias table. Read-only, needs `pnpm build` first; dev-only, never shipped in the `mt` binary. |
| `pnpm filters --json` | Same data as `{ filters, aliases }` JSON. |
| `pnpm annotations --kind filter` | Every `FT###` record from the annotation registry (core, waypoint, tools and filters are imported for side effects). |

`scripts/filters.ts` reads annotations off the definition records because registry entries are frozen;
`scripts/annotations.ts` lists them by kind.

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

Tracked in [kanban](../kanban.md); documented here so nobody re-derives them:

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
`series-filter` (alias) · `FT019` `preprocess-needed`

IDs are sealed `filter` annotations - `FT` + at least 3 digits (`^FT\d{3,}$`), unique across
`@mt/filters`, allocated by taking the next free number in [Builtin filters](#builtin-filters). The
`filter()` kind factory from `@mt/core` mints them; `defineBuiltinFilter()` calls it with
`{ name, description, refs: [uri], meta: { uri, appliesTo, params } }` and `annotate()`s the result onto
the definition record, so a filter file never hand-writes the factory call. List the registry with
`pnpm annotations --kind filter`; read an annotation off a value with `annotationOf(value, 'filter')`.
No `UC###` entry covers filters yet - the use-case index stays the place to add one
([uc.md](../guiding/uc.md)).
