# Filters — contract, registry, URI grammar

> Part of [the filters steering doc](../filters.md).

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
import { defineFilter, defineFilterAlias, filters, itemOf, listFilters, listFilterAliases,
         resolveFilter, tryResolveFilter, parseFilterUri, resetFilterRegistry } from '@mt/core'

const odd = defineFilter('odd')
  .describe('Keeps odd integers')               // optional catalogue text
  .appliesTo('number')                          // optional advisory metadata
  .when((ex) => { const n = itemOf(ex); return Number.isInteger(n) && n % 2 !== 0 })
  .register()

const atLeast = defineFilter('at-least')
  .params([{ name: 'n', in: 'path', type: 'number', required: true }])
  .prepare(async (input, params, ctx) => {      // stateful: one pre-pass, then the predicate
    ctx.run.logger.debug(`at-least/${params.n}`)
    return (ex) => (itemOf(ex) as number) >= (params.n as number)
  })
  .register()

const cheap = defineFilterAlias('cheap')
  .to('filter://lt/10')                         // any `filter://` URI, alias or not
  .describe('Alias of filter://lt/10')
  .register()

resolveFilter('filter://cheap')   // -> { filter, params, pathParams, uri } (aliases expanded)
listFilters(); listFilterAliases() // registry snapshots for reports
```

The process-wide registry holds **code** registrations only. `loadGlobalContext()` resolves
`mt.json -> filters` into `GlobalContext.filters`; engine step initialization calls
`resolveFilter(uri, undefined, ctx.filters)` so a project declaration shadows nothing and never leaks
into another project's run.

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
- `resolveFilter(input, op?, overrides?)` expands aliases before looking for a filter, capped at
  `MAX_URI_ALIAS_DEPTH` (10 hops, the same bound as URI scheme aliases) and rejecting cycles with the
  full chain (`circular filter alias: a -> b -> a`). `overrides` is the project-scoped
  `GlobalContext.filters` record; lookups fall back to the code registry. An unknown name throws a
  message listing both sets. `tryResolveFilter()` is the non-throwing variant used by the DSL:
  `{ kind: 'filter', … }` or `{ kind: 'pending', uri }` (the URI is kept, resolution deferred to step
  initialization).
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
