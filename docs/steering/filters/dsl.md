# Filters — DSL surface, engine semantics, adding a filter

> Part of [the filters steering doc](../filters.md).

## DSL surface

```ts
import { definePipeline, pipe } from '@mt/core'

definePipeline()
  .from('fs-in://book/chapters.json')
  .subflow('filter://odd')                       // named filter: the canonical form
  .subflow('filter://no-repetition?min=8')       // batch packages are judged per member
  .filter((ex) => typeof itemOf(ex) === 'string') // inline predicate, registry-free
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
  step initialization against `GlobalContext.filters` (project `mt.json` declarations), then the code
  registry. Grammar errors always fail fast at definition time.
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

Every line is one `formatLogLine` line (see [tech.md](../tech.md)); runtime code never calls `console.*`.

| Event | Level | Line |
|---|---|---|
| Single drop | DEBUG | `filter '<uri>' dropped <id>` + meta `{"filter","id"}` (plus `"reason"` when the decision carried one) |
| Batch member drop | DEBUG | `filter '<uri>' dropped <id> member <index>` + meta `{"filter","id","index"}` (+ `"reason"`) |
| Step summary | INFO | `filter '<uri>' kept N dropped M` + meta `{"filter","kept","dropped"}`, emitted when the stream drains |
| Filter failure, dead-letter | WARN | `Filter <name> failed, written to dead-letter queue: …` |
| Filter failure, skip | WARN | `Filter <name> failed, skipping item: …` |
| Malformed decision | via `onError` | `filter '<name>' returned a non-boolean decision: …` (`TypeError`, then the step policy) |

DEBUG lines need `MT_LOG_LEVEL=debug` (see [tech.md](../tech.md)); the runtime never calls `console.*`.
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
   `pnpm build` (the reports read `dist`), and update [SKILL.md](../../SKILL.md) when the DSL, grammar or
   mt.json surface changed.
