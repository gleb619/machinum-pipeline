# Filter — first-class stream filtering (T316)

Status: **Proposed — awaiting approval** (API-change gate).
Decision source: [docs/ideas/filter-ideas.ignore.md](../ideas/filter-ideas.ignore.md).
This change is design only: no implementation, no files outside `docs/plans/`.

## Keywords

Keywords: packages/core/src/filters.ts, packages/core/src/dsl.ts, packages/core/src/engine/runner.ts, packages/core/src/config.ts, packages/core/src/annotation.ts, packages/core/src/types/pipeline.ts, packages/core/src/types/contexts.ts, packages/filters, packages/common, filter://, defineFilter, defineFilterAlias, pipe(), .filter(), FT###, mt.json filters, docs/steering/filters.md, pnpm filters, docs/SKILL.md

## Motivation

Keeping only some items is a first-class ETL need, but the DSL has no first-class way to say it. Today the
author writes a `Tool` that returns `null`/drops items, or uses `flatMap()` tricks. Consequences:

- every pipeline re-invents the predicate as a tool, with retry/cache semantics a predicate does not need;
- there is no reusable, named predicate (`filter://odd`) usable against any compatible stream;
- capability metadata (what an item shape it understands) and a catalogue are missing;
- drops are invisible: no per-filter counters, no standard log line.

Filters must shrink cardinality while staying checkpoint-friendly, composable inside subflows and forks, and
reusable across projects. The `batch://` subflow is the precedent: a stream transformation exposed through
`.subflow(...)` with a small, closed, definition-time-validated grammar.

## Goals

- One internal filter step, two authoring syntaxes: `.subflow('filter://…')` (named) and `.filter(cb)`
  (inline). Identical compiled form.
- Named filters registered once (`defineFilter()`), aliased (`defineFilterAlias()`), catalogue-listed (`FT###`).
- `filter://` grammar with positional path params, `..` ranges and query options.
- Optional pre-pass for whole-stream knowledge, never persisted.
- Per-member filtering for batch envelopes.
- Precise, early errors (definition time for resolvable names, step initialization otherwise),
  observability (`kept`/`dropped`), and docs/tooling parity with tools.

## Non-goals

- No variadic `.filter('a','b')`, no preset expansion, no implicit filter chains. Chaining = chained steps.
- No `filter://` Source/Target registration: `.from('filter://odd')` / `.to('filter://odd')` stay unknown-scheme
  errors. `filter://` is a DSL sub-source token only.
- No filters inside `mt.json` as expressions. Config declares names/params/module paths only.
- No split sub-sources (`lines://`, `words://`, `paragraphs://`) — separate design (T330).
- No filter metrics table (SQLite metrics stay tool-only for now).
- No new checkpoint schema, no persisted prepare state, no persisted counters.

## Public API surface

### `filter://` URI grammar

```text
filter://<name>[/<path-segment>…][?<key>=<value>[&<key>=<value>]…]
```

- `<name>` — registry key, `^[a-z][a-z0-9-]*$`.
- Path segments — positional params, in the order the filter declares them. `..` ranges are values of
  `type: 'range'` params: `filter://between/1..10`, `filter://gt/5`, `filter://min-length/20`.
- Query — named options: `filter://chapter-longer-than-avg?factor=1.5`, `filter://no-repetition?min=8`.
- Percent-encoding applies to path segments; a `/` inside a value (e.g. a regex for
  `filter://matches/…`) must be encoded as `%2F`.
- Parsing reuses `UriRegistry.parse()` (scheme/host/path/query), so `filter:` behaves like every other
  waypoint URI. Validation runs in the filter-registry layer, invoked at definition time for names that
  resolve there and at step initialization otherwise (see [Resolution timing](#resolution-timing-two-phases)).
- Unknown filter, unknown option, missing required param, bad type, bad range or invalid regex is an **early
  error** — before any envelope is read. Messages are prefixed with the op label, mirroring `batchOp()` in
  `dsl.ts`: `.subflow('filter://od'): unknown filter 'od' — registered filters include 'odd', 'even', …`.

### Registry and builders (`@mt/core` primitives)

Core owns the types, the process-wide code registry and the builders; concrete filters live in
`@mt/filters` (see [Packages](#packages-and-layering)).

```ts
type FilterDecision = boolean | { keep: boolean; reason?: string }
type FilterPredicate = (
  ex: Readonly<Exchange<unknown>>,
  params: FilterParams,
  ctx: FilterContext,
) => FilterDecision | Promise<FilterDecision>
type InlineFilterPredicate = (
  ex: Readonly<Exchange<unknown>>,
  ctx: FilterContext,
) => FilterDecision | Promise<FilterDecision>
type FilterPrepare = (
  input: AsyncIterable<Exchange<unknown>>,
  params: FilterParams,
  ctx: FilterContext,
) => FilterPredicate | Promise<FilterPredicate>
type FilterAppliesTo = 'number' | 'string' | 'exchange'   // advisory metadata only
type FilterParams = Readonly<Record<string, string | number | boolean | { from: number; to: number }>>

interface FilterParamSpec {
  name: string
  in: 'path' | 'query'
  type: 'string' | 'number' | 'boolean' | 'range'
  required?: boolean
  default?: string | number | boolean
  min?: number
  max?: number
}

interface FilterContext { run: RunContext; step: StepInfo }
```

Builders are builder-returning, like every other `define*` API:

```ts
defineFilter('odd')
  .when((ex, params, ctx) => typeof ex.item === 'number' && ex.item % 2 === 1)
  .describe('Keeps odd numbers')
  .appliesTo('number')
  .register()

defineFilter('between')
  .params([{ name: 'range', in: 'path', type: 'range', required: true }])
  .when((ex, { range }) => typeof ex.item === 'number' && ex.item >= range.from && ex.item <= range.to)
  .appliesTo('number')
  .register()

defineFilter('chapter-longer-than-avg')
  .params([{ name: 'factor', in: 'query', type: 'number', default: 1.5 }])
  .prepare(async (input, { factor }) => {
    const lengths = await collectBodyLengths(input)   // consumes the tee'd input
    const threshold = mean(lengths) * factor
    return (ex) => bodyCharsOf(ex.item) > threshold
  })
  .appliesTo('string')
  .register()

defineFilterAlias('series-filter')
  .to('filter://chapter-longer-than-avg?factor=1.5')
  .describe('Keeps chapters > 1.5x average length (series split)')
  .register()
```

Rules:

- `.when()` and `.prepare()` are mutually exclusive; `.register()` requires exactly one. `.prepare()` returns
  the predicate used for the stream (no opaque state object, no fourth predicate argument).
- `.params()` declares positional/query params once; the registry parses, coerces, applies defaults and rejects
  unknown/missing/bad values before the predicate runs.
- `.describe()` and `.appliesTo()` are catalogue metadata. `appliesTo` is **advisory**: payload types are not
  knowable at runtime, so a mismatch throws an item error from the predicate, not a definition-time error.
- `.register()` commits to the code registry. Re-registering the **same name from the same origin** (the same
  module instance, e.g. `@mt/filters` imported twice) is a no-op; a different origin is a hard error.
- `defineFilterAlias(name).to('filter://…')` registers in the **same namespace** as filters (see
  [Name collisions](#name-collisions)). Aliases are transparent: no engine node, no runtime cost.

### DSL

```ts
// A — named, subflow-style
definePipeline().from('range://1..10')
  .subflow('filter://odd')
  .to('console://')

// B — inline predicate (identical internal step)
definePipeline().from('range://1..10')
  .filter((ex) => typeof ex.item === 'number' && ex.item % 2 === 1)
  .to('console://')

// C — child pipeline builder
const cleanup = pipe()
  .subflow('filter://non-blank')
  .subflow('filter://no-url')

definePipeline().from('md://raw-chapter.md')
  .subflow('lines://', cleanup)          // split sub-source lands separately (T330)
  .to('md://clean-chapter.md')
```

**Hard rule: `.filter(cb)` is pure sugar for one filter step, exactly the step `.subflow('filter://…')` builds.**
One implementation, two syntaxes. Differences are limited to the identity of the predicate:

| Form | Step config | Catalogue | Name used in logs |
|---|---|---|---|
| `.subflow('filter://<name>')` | `FilterRef` (resolved or pending) + params | registry entry (`FT###`) | `<name>` |
| `.filter(cb)` | inline predicate + params `{}` | none | `inline:<pipelineId>#<stepOrdinal>` |

- `.filter(predicate)` accepts `InlineFilterPredicate`: `(ex, ctx) => FilterDecision | Promise<FilterDecision>`.
  The full `Exchange` is the contract (decision 5 in the ideas draft); the draft snippets that show
  `(item) => …` are shorthand and are superseded.
- Type guard overload:
  `.filter<T extends I>(p: (ex: Exchange<I>) => ex is Exchange<T>): PipelineBuilder<T, O>`. Narrowing applies
  to the exchange (therefore to `item`); a boolean predicate leaves the builder type unchanged.
- `.filter('filter://odd')` is a `TypeError` — strings are only accepted by `.subflow()`. `.subflow('filter://x', pipe)`
  is a `TypeError` — the filter form takes no child pipeline.
- `pipe(config?)` is `definePipeline(config?)` with a child-oriented name and `PipelineBuilder<unknown, unknown>`
  typing. It is the documented form for split-form children; the existing two-argument form stays supported
  (no breaking change). Multiple children in one module should pass explicit `id`s, as with `definePipeline()`.
- Filters compose inside `pipe()`, split children, batch children and fork branches
  (`pipe().subflow('filter://odd')`; there is no string-branch form in `.fork()` — the draft example
  `.fork('filter://odd', branch)` is not an API).
- `.subflow('filter://…')` pushes exactly one engine-internal `filter` step: no nested pipeline, no
  `void://` target injection, no checkpoint child node, no child views.

### `mt.json`

```jsonc
{
  "filters": {
    "big-chapters": { "kind": "builtin", "use": "chapter-longer-than-avg", "factor": 1.5 },
    "non-trivial": { "kind": "module", "from": "./filters/non-trivial.ts" }
  }
}
```

- `kind: 'builtin'` — `use` names a **code-registered** filter; every other key is a param, coerced and
  validated by that filter's param specs. `kind`, `use`, `from` and `describe` are reserved.
- `kind: 'module'` — `from` is a project-root-relative `.ts`/`.js` path (not mt.json-relative: `imports`
  deep-merging keeps values, not provenance, and `scripts` already uses project-root paths). Reject absolute
  paths and `..` escapes. The module is loaded with `importPipelineModule()`, so the single-file binary's
  loader applies.
- Module contract: default export is either a `FilterPredicate` (stateless) or an object
  `{ prepare: FilterPrepare; params?: FilterParamSpec[]; describe?: string; appliesTo?: FilterAppliesTo[] }`
  (stateful). Optional named exports may supply the metadata instead.
- The config key is the exposed `filter://<name>`. Config declarations are **project-scoped**: they live on
  `GlobalContext.filters` and are never written into the process-wide code registry, so two projects served by
  one `mt serve` cannot see each other's filters.
- Aliases (`kind: 'alias'`) are out of scope for v1; code aliases cover the need. Adding it later is additive.

## Semantics

- **Cardinality** — pass-through or drop per envelope; the stream shrinks. Emitted envelopes keep their id,
  `meta` and `variables` unchanged. No id is minted, no checkpoint tree change.
- **Predicate contract** — receives the full `Exchange` (read-only): `item`, `items?`, `meta`, `variables`.
  Sync predicates are preferred; async is allowed and awaited sequentially (one envelope at a time, order
  preserved, no concurrency limiter).
- **Decision** — `true`/`{ keep: true }` keeps; `false`/`{ keep: false }` drops. A non-boolean result is an
  item error (a bug, never a silent drop). `reason` is optional and only affects the DEBUG drop line.
- **Mutation** — predicates must not mutate the envelope. The runner may replay the same envelope object
  (prepare tee, resume), so mutation is undefined behavior; filters never write back except the documented
  member removal below.
- **Batches** — when `items[]` is present, the predicate is applied **per member**:
  - the predicate receives a read-only projection: `item` = the member under test, `items` = the full
    package (unchanged), `meta`/`variables` = the package's, `id` = the package id;
  - non-matching members are removed; kept members keep their order;
  - a package left with zero members is dropped; otherwise the envelope is rebuilt through the exchange
    helpers once (`items` = kept members, `item` = kept member payloads, id/meta/variables preserved);
  - package envelopes without `items[]` are judged on `item` as usual. One rule for both.
- **Drops are not errors** — a drop logs at DEBUG (`{ id, filter, reason? }`, batch adds `memberIndex`) and is
  not written to dead-letter. Dead-letter stays for failures.
- **Predicate failure** — a throw inside the predicate is an *item error* under the pipeline `onError` policy:
  `fail-run` (default) fails the run at that envelope, `skip-item` drops it, `dead-letter` writes it. For a
  batch envelope the error applies to the **whole package** (one dead-letter entry, whole envelope skipped).
  No per-member error policy in v1.
- **Prepare failure** — a throw in `prepare` is a step failure, never an item error (`skip-item` has nothing
  to skip): the run fails. A pre-pass that cannot read its input is a configuration or source bug.

## Engine changes

### Internal step type and desugaring

`PipelineStep.type` and `StepInfo.type` gain `'filter'` (engine-internal, DSL-only constructor — the `batch`
precedent). The DSL compiles both syntaxes to:

```ts
type FilterStepConfig =
  | { ref: FilterRef; name: string }                           // named form
  | { predicate: InlineFilterPredicate; name: string }         // .filter(cb)
type FilterRef =
  | { kind: 'filter'; filter: Filter; params: FilterParams }   // resolved at definition time
  | { kind: 'pending'; uri: string }                           // config name, resolved at step init
```

Storing the resolved `Filter` object (not just its name) mirrors `.use(tool)`: a run executes the same
definition the module imported, and `mt explain` can show it. Inline form stores `{ predicate }` instead of a
registry entry, with a deterministic name `inline:<pipelineId>#<stepOrdinal>`.

**Why a `filter` step and not a `Splitter`/split sub-source** (draft said "sub-source kind next to
`batch://`"): the split machinery is 1→N, requires a child pipeline and injects a `void://` target; filters
are 1→0/1, have no child, and need per-attempt counters and a pre-pass. `batch` is already an internal step
with a DSL-only constructor, so `filter` follows the same pattern with less machinery. The public surface
(`.subflow('filter://…')`, `.filter()`) is unchanged either way.

Compatibility: widening `PipelineStep.type` / `StepInfo.type` is source-compatible for user pipelines; internal
exhaustive switches (`packages/cli/src/commands/explain.ts`) gain the new case, and `mt`'s re-exported types
stay stable. Adding the `filter` annotation kind is a deliberate core API change, listed here for approval.

### Runner

`buildStream()` gains `case 'filter'`:

- Requires an incoming stream; an orchestration-only pipeline gets the usual `emptyEnvelope()` (same guard as
  `tap`).
- One async generator wraps the upstream. It pulls one envelope, evaluates, yields or drops, then pulls the
  next — strictly sequential, order preserved, no fan-out.
- No checkpoint child node; the step is recorded like `tap` (`step-done` when the stream drains).
- `hasSourceStep`/cursor machinery is untouched.

### Pre-pass (`prepare`)

- Runs lazily at the first pull of the filter step, once per attempt.
- `prepare` receives a **replayable input**: the runner tees the upstream. Only envelopes the hook actually
  pulls are buffered; they are replayed into the filter loop before the live tail continues. A hook that does
  not consume costs nothing; a hook that drains the whole stream buffers that attempt's input in memory
  (acceptable for chapter/line streams, documented).
- The hook returns the predicate for this attempt; no opaque state crosses the predicate boundary.
- For batch envelopes the hook sees the packages as they are (it must iterate `items[]` itself if it needs
  per-member statistics).
- Results are never written to the checkpoint. `prepare` runs again on every attempt/resume.

### Resume semantics (correction to the ideas draft — needs approval)

The draft states prepare-derived state is "identical" on resume. The engine does not replay checkpointed input
from zero, so that claim needs a correction:

- `recordCursor` (`packages/core/src/engine/runner.ts:496-497`) advances the source cursor by **target-accepted**
  envelopes: `cursor = sourceStart + ++envelopesWritten`.
- On resume the source `resume(ctx, cursor)` skips that many source envelopes (`runner.ts:527-531`).
- A filter that drops items makes the target-accepted count smaller than the source-consumed count, so resume
  replays part of the already-processed window (the documented safe direction for `skip-item` and
  cardinality-changing steps). Tool work is deduped by the content cache; **append targets** (`jsonl://`,
  `md://<file>`) may re-append the replayed tail, while id-keyed targets (`chapter://`, `schema-doc://`,
  `book://`, `review://`) overwrite idempotently.
- Therefore a `prepare` hook on a mid-stream resume sees the **replay window**, not the original full input;
  aggregates (mean, threshold) can differ from the first attempt.

Recommended resolution for v1 (no schema change, matches the draft's "never persisted" rule):

1. Document the above as the filter contract: prepare is per-attempt, counters are per-attempt, and a filter
   pipeline is at-least-once across a crash.
2. Recommend id-keyed targets downstream of filters; call out the append-target caveat in
   `docs/steering/filters.md`.
3. No checkpoint schema change. Add a follow-up kanban task for exact resume (a filter input cursor plus a
   replayed prefix for prepare) if stateful filters prove sensitivity in practice.

Rejected alternatives: persisting prepare state (drift, schema, contradicts the decision) and replaying the
source from zero for stateful filters (duplicates committed target output; breaks incremental targets).
This correction is called out for explicit approval because it narrows a draft guarantee.

### Name collisions

One namespace for `filter://<name>`: filters and aliases cannot share a name, and neither can shadow a
builtin. A collision throws at registration:

```text
TypeError: filter 'odd' is already registered (origin: builtin:@mt/filters); duplicate from: mt.json filters.odd
```

- Code-vs-code and code-vs-config collisions are hard errors; no precedence.
- Within one resolved `mt.json` (after `imports` deep-merge) a duplicate key cannot exist. An imported file
  replacing a base file's entry is the documented `imports` override semantics, not a collision — this is the
  one exception to "no override precedence" and needs approval.
- Alias cycles and chains are bounded (`MAX_URI_ALIAS_DEPTH` = 10, cycle detection), with the full chain in
  the error message.

### Resolution timing (two phases)

CLI order matters: `mt run` loads the pipeline module **before** `loadGlobalContext()` (`run.ts:187-190`), so
mt.json filters are not known when `.subflow('filter://…')` executes at definition time.

- **Definition time** — parse the URI, then try the code registry. A hit resolves the `Filter` and validates its
  params immediately, so builtins and user `defineFilter()` entries fail fast at module load. A miss is stored
  as `{ kind: 'pending', uri }` — it may be an `mt.json` declaration, so it is not an error yet.
- **Step initialization (run start)** — a pending ref is resolved from `ctx.filters` (project config), then the
  code registry, following alias chains. Unknown name, unknown option, bad param or invalid regex throws a
  `TypeError` naming the URI and the `mt.json` key. Resolution happens before the step pulls its first
  envelope; upstream steps that already ran are not undone. `mt explain` resolves the same way, so a typo can
  be caught without a run.
- An alias whose target is a config name resolves to a pending URI at definition time.

Trade-off: a mistyped *builtin* name with no matching config entry is reported at run start, not at module
import. The alternative — registering project filters before importing the pipeline — was rejected because it
would need every entry point (CLI, admin route, worker, MCP) to reorder loading, and a process-wide registry
would leak filters between projects served by one `mt serve`. This narrows the draft's "definition-time error"
wording and is called out in the decisions table.

### Config wiring

- `MtConfig.filters?: Record<string, ConfiguredFilter>`; `ConfiguredFilter` is the `builtin | module` union.
- `loadGlobalContext()` validates the block, imports module filters with `importPipelineModule()`, coerces
  params, checks name collisions, and exposes the result as `GlobalContext.filters?: Readonly<Record<string, Filter>>`.
- Repeated loads (tests, `mt serve`, worker children) do not mutate the global registry and cannot throw
  duplicate-name errors. Module imports are cached by the existing loader, so the same file yields one
  definition object.
- Validation errors name `mt.json`, the `filters.<name>` key and the offending field/value.

## Observability

- **Counters** — per filter step, per attempt: `kept`, `dropped` (envelopes). Batch adds `membersKept`,
  `membersDropped`. Counters are in memory only; resume resets them.
- **Per-item drop** — DEBUG, one standard line via `formatLogLine`:
  `filter 'filter://no-url' dropped ex-3 {"filter":"filter://no-url","reason":"…"}`.
  Batch member drops add `memberIndex`.
- **Summary** — INFO, one line when the step's stream drains:
  `filter 'filter://odd' kept 5 dropped 5 {"filter":"filter://odd","kept":5,"dropped":5}`.
- **Run events** — the filter step's `step-done` event gains an optional `stats` field with the same numbers.
  `events.jsonl` is the durable record. The observability slice teaches `mt inspect <runId> --json` to read
  `events.jsonl` in addition to `state.json` and report filter stats per step (read-only; this is the
  "run report JSON" from the ideas draft). The webui run detail consumes the same event field. No new report
  file, no metrics table, no `state.json` change.
- **Explain** — `mt explain` prints filter steps as `filter <name> [<params>]` (or `filter <inline>`) and shows
  `pending (mt.json)` for deferred refs.
- Runtime code keeps the logging hard rule: no `console.*`, no hand-built timestamp/level strings.

## Packages and layering

| Package | Contents |
|---|---|
| `packages/core` | Filter types, code registry, `defineFilter()` / `defineFilterAlias()`, `filter://` parse/validate, `filter` step type, `pipe()`, `.filter()`, config block, `filter` annotation kind |
| `packages/filters` (**new**) | All builtin filters and aliases; side-effect registration of `FT###` annotations; the only home for reusable filter implementations |
| `packages/common` (**new**) | Pure helpers shared by `@mt/filters` and `@mt/tools` (no `@mt/filters`/`@mt/tools` imports) |

Import layers (enforced by arch tests and `pnpm lint:ownership`):

```text
filters/ → core/, common/
tools/   → core/, common/
common/  → core/ (types + pure functions only)
core/    → nothing @mt/*
```

`packages/common` is created **only when the first shared helper actually lands** — no speculative package.
First extraction (T324): the pure threshold math from `packages/tools/src/normalization/chapter-stats.ts`
(`bodyCharsOf`, mean, `threshold = mean × FACTOR`) and `chapter-split.ts`'s threshold usage; `@mt/tools`
re-exports it so its public API stays byte-identical. Second candidate: mojibake/typo pattern sets shared with
`llm-typo-fix.ts`. Never two copies.

`@mt/filters` must not import `@mt/tools` (and vice versa); the shared seam is `@mt/common`.

Registration: `import '@mt/filters'` is a side effect like `import '@mt/waypoint'`. Add it to
`packages/mt/src/index.ts`, `packages/cli/src/commands/run.ts` and `install.ts`, the `mt` umbrella
(`mt/filters` export), `packages/mt/src/embed.ts`, `packages/mt/scripts/assemble.mjs`, and
`pipeline-loader.ts` `BINARY_SPECIFIERS`. Pipeline modules that want builtins in a bare library context import
it themselves (documented).

## Builtins (v1)

Numeric: `odd`, `even`, `gt/<n>`, `lt/<n>`, `between/<a>..<b>` (inclusive).
Generic: `non-empty` (core `isEmptyValue` semantics), `matches/<regex>`, `id-starts/<prefix>`.

Line/text cleanup (ranobe/web-novel): `non-blank`, `no-url`, `no-ads`, `no-boilerplate`,
`no-repetition?min=8`, `no-typo-symbols`, `min-length/<n>`, `max-length/<n>`.

Stateful: `chapter-longer-than-avg?factor=1.5` (`prepare` over chapter body lengths; keep `length > factor ×
mean`; empty input keeps nothing and drops nothing), plus alias `series-filter` →
`filter://chapter-longer-than-avg?factor=1.5`.

Every builtin and alias carries an `FT###` annotation. `appliesTo` values: numeric filters `number`, line
cleanup `string`, `id-starts` `exchange`. Runtime type mismatches throw (item error), never silently drop.

## Docs and tooling

- **`docs/steering/filters.md`** (new) — registry and builders, `filter://` grammar and params, builtin table
  with `FT###`, alias table, `mt.json` block, batch semantics, prepare/resume contract, observability output,
  examples. Mirrors the `tools.md` structure; links the filter use cases.
- **`pnpm filters`** — `scripts/filters.ts`, catalogue as a Markdown table or `--json`, fed by `filter`
  annotations (mirrors `pnpm tools`; requires `pnpm build` first). Add the root script.
- **Annotation kind** — add `filter` to the closed `ANNOTATION_KINDS` set with the `FT` prefix
  (`filter('FT001')`); update `packages/core/src/annotation.ts`, its types and tests, and
  `scripts/annotations.ts` (`--kind filter`, usage text).
- **`docs/SKILL.md`** — `.filter()`, `pipe()`, `.subflow('filter://…')`, `defineFilter()` /
  `defineFilterAlias()`, `mt.json filters`, `pnpm filters`; bump `skill-version` + date, run
  `pnpm --filter=@mt/cli gen:skill`, keep the drift test green.
- **Steering** — `structure.md` (packages, layers, ownership), `tech.md` (`pnpm filters`, no new env vars),
  `core.md` (DSL ops, step type, annotation kind, config key), `cli.md` (`explain`/`inspect` rendering),
  `AGENTS.md` steering table, `docs/README.md` map.
- **Use cases** — add the filter use cases to `docs/guiding/uc.md` (chapter cleanup, series split) and link
  them from `filters.md`, as `tools.md` does.
- **Ownership lint** — extend `scripts/package-ownership.test.ts` with `packages/filters` (filter
  implementations only live there) and `packages/common` (no reverse imports).

## Test plan

- **Builtin units** (table-driven per filter): keep/drop cases, param parsing (`..` ranges, defaults, query
  options, percent-encoded regex), type mismatch → item error, missing/unknown params → early error,
  empty/whitespace/undefined payloads.
- **Registry**: duplicate name and alias collision, same-origin idempotent re-registration, alias chains,
  cycle and depth cap, resolution order, code-vs-config collision at `loadGlobalContext`.
- **DSL/desugar**: `.filter(cb)` and `.subflow('filter://odd')` build the same step shape (modulo ref/name);
  `.filter('filter://x')` and `.subflow('filter://x', pipe)` throw; a known code name is resolved and its
  params are validated at definition; an unknown name is deferred and reported at step initialization; an
  mt.json name resolves at step initialization; `pipe()` returns an independent builder.
- **Engine**: stream shrink; id/meta/variables preserved; order preserved; batch member removal, empty-package
  drop, member projection shape; predicate throws under each `onError` policy (`fail-run`/`skip-item`/
  `dead-letter`, batch = whole envelope); prepare partial/full/zero consumption; prepare re-runs on resume;
  prepare throw fails the run.
- **Resume/checkpoint**: crash after N target writes with a filter upstream; resume replays the documented
  window; id-keyed target produces no duplicates; append-target behavior is asserted as documented
  at-least-once (this test encodes the correction, so a future exact-resume change updates it deliberately).
- **Observability**: exact `formatLogLine` output for drop and summary lines, DEBUG/INFO levels, batch meta,
  `step-done.stats`, `mt explain` rendering, and `mt inspect --json` filter stats when `events.jsonl` has
  them (and its unchanged output when it does not).
- **Packages/tooling**: `@mt/filters` annotation coverage + `FT` ID uniqueness; `scripts/filters.ts` output
  and `--json`; `pnpm annotations --kind filter`; arch tests for `common`/`filters` layers; core stays free of
  `@mt/*` imports.
- **Integration sample**: a pipeline under `samples/` (jsonl in → filters → jsonl out; batch variant) with a
  report assertion. Complements, not replaces, unit coverage.
- **Gates**: `pnpm lint` (incl. docs gate), `pnpm typecheck` (incl. `packages/tools` project typecheck),
  `pnpm test`, `pnpm ci:local`, `pnpm build:bin && pnpm smoke:bin` (core/cli/mt touched),
  `pnpm annotations` and `pnpm filters` stable. `pnpm test:gpu` is unaffected (no tool/LLM path changes) —
  still run it before the FF-merge per the GPU gate.

## Rollout

1. **Core primitives** (T317) — types, code registry, builders, URI parse/validate, `pipe()`, `.filter()`,
   `.subflow('filter://…')`, internal `filter` step + Runner case, unit tests. No builtins yet.
2. **Packages and numeric builtins** (T318, T321) — `@mt/filters` (filters + aliases + annotations), create
   `@mt/common` only if a helper is shared in this slice, `mt` umbrella/binary wiring, `pnpm filters`,
   annotation kind.
3. **Text cleanup** (T322) — line-level builtins and pattern sets.
4. **Stateful filter** (T323, T324) — `prepare` tee, `chapter-longer-than-avg`, `series-filter` alias, shared
   threshold math with `@mt/tools` via `@mt/common`.
5. **Batch semantics** (T325) — per-member predicate, member counters, whole-package error handling.
6. **Observability** (T326) — counters, INFO/DEBUG lines, `step-done.stats`, `explain`/`inspect`.
7. **Config block** (T327) — `MtConfig.filters`, module loader, pending resolution at run start, collision
   checks.
8. **Docs and tooling** (T328) — `docs/steering/filters.md`, SKILL.md + `gen:skill`, steering/AGENTS/README,
   use cases, ownership lint.
9. **Tests and sample IT** (T329) — resume/checkpoint matrix, sample pipeline, gates above.

Each slice is additive and independently green. No feature flag: until builtins are imported, a pipeline can
still register its own filters from code. The API-change gate approval for this document is the prerequisite
for slice 1.

## Decisions requiring approval

| # | Decision | Note |
|---|---|---|
| 1 | Engine-internal `filter` step type instead of a splitter/split sub-source | Simpler than the split machinery; public API identical either way |
| 2 | Predicate receives the full read-only `Exchange`, not the bare item | Supersedes the draft's `(item: number) => …` snippets (decision 5 in the ideas draft is the decision of record) |
| 3 | Type guard narrows `Exchange<I>` → `Exchange<T>` | The item-level draft example cannot coexist with decision 2 |
| 4 | **Resume correction**: prepare is per-attempt over the replay window; at-least-once across a crash | The draft's "identical state" claim assumes replay from zero; engine cursors do not |
| 5 | Two-phase `filter://` resolution: code hits at definition, misses (including mt.json names) at step init | Forced by CLI load order (`loadRunnable` before `loadGlobalContext`); a mistyped builtin name then reports at run start, not import |
| 6 | One namespace for filters + aliases; duplicates hard-error; `imports` key replacement is the only override | Gives the draft's collision rule a precise boundary |
| 7 | `FilterDecision` object form (`{ keep, reason }`) for drop reasons | Needed by the draft's `{ id, reason }` DEBUG line |
| 8 | Batch member error fails the whole package (one policy) | No per-member error policy in v1 |
| 9 | `@mt/common` exists only once a helper is genuinely shared | Avoids a speculative package |
| 10 | Counters are per-attempt, not persisted | Consistent with "no checkpoint schema change" |

## Done when

- This document is approved and the API-change gate is cleared for slice 1.
- `docs/steering/filters.md` exists and is linked from `docs/README.md`, `AGENTS.md` and `docs/SKILL.md`;
  `mt skill` matches the generated copy (drift test green); `skill-version` bumped.
- `pnpm filters` lists every builtin and alias with `FT###`, params and `appliesTo`; `--json` is stable.
- `defineFilter()` / `defineFilterAlias()` / `pipe()` / `.filter()` / `.subflow('filter://…')` are exported
  from `@mt/core` and `mt`; `mt/filters` resolves in the tarball and the single-file binary.
- `mt.json filters` supports `kind: 'builtin'` and `kind: 'module'` with load-time validation and
  project-scoped resolution.
- Tests from the plan are green; `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm ci:local`,
  `pnpm build:bin && pnpm smoke:bin` reported green; `pnpm test:gpu` reported before the FF-merge.
- Filters keep envelope identity, preserve order, handle batch members, log `kept`/`dropped`, and follow the
  documented resume contract.
