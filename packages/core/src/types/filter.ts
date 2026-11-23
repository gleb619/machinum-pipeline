import type { RunContext, StepInfo } from './contexts.js'
import type { Exchange } from './exchange.js'

/**
 * Outcome of one filter evaluation: `true` keeps the envelope, `false` drops it.
 * The object form adds a free-form `reason`, used only by the DEBUG drop line.
 */
export type FilterDecision = boolean | { keep: boolean; reason?: string }

/**
 * Advisory metadata: the item shape a filter understands. Payload types are not knowable at
 * run time, so a mismatch is an item error thrown by the predicate, never a definition error.
 */
export type FilterAppliesTo = 'number' | 'string' | 'exchange'

/** Declared parameters: positional path values and named query options. */
export type FilterParams = Readonly<
  Record<string, string | number | boolean | { from: number; to: number }>
>

/** One declared parameter: positional (`in: 'path'`) or named (`in: 'query'`). */
export interface FilterParamSpec {
  readonly name: string
  readonly in: 'path' | 'query'
  readonly type: 'string' | 'number' | 'boolean' | 'range'
  readonly required?: boolean
  readonly default?: string | number | boolean
  readonly min?: number
  readonly max?: number
}

/** Execution context handed to a filter predicate. */
export interface FilterContext {
  run: RunContext
  step: StepInfo
}

/**
 * Per-attempt counters of one filter step. In-memory only: resume starts a fresh attempt, so
 * nothing here is persisted. Batch packages count MEMBERS (every member is judged), plain
 * envelopes count one per envelope. Reported in the INFO summary line and the `step-done` event.
 */
export interface FilterStepStats {
  /** Step identity — the authored `filter://…` URI, or `inline:<pipelineId>#<ordinal>`. */
  readonly filter: string
  kept: number
  dropped: number
}

/**
 * Predicate contract: the full read-only Exchange in, a keep/drop decision out. Throwing is
 * an item error handled by the pipeline `onError` policy; sync predicates are preferred.
 */
export type FilterPredicate = (
  ex: Readonly<Exchange<unknown>>,
  params: FilterParams,
  ctx: FilterContext,
) => FilterDecision | Promise<FilterDecision>

/**
 * Inline predicate behind `.filter(cb)` — the sugar form of a filter step. Same decision
 * contract as {@link FilterPredicate}, without declared params (an inline filter always gets
 * `{}`). `I` is the builder's item type, so callbacks see a typed exchange.
 */
export type InlineFilterPredicate<I = unknown> = (
  ex: Readonly<Exchange<I>>,
  ctx: FilterContext,
) => FilterDecision | Promise<FilterDecision>

/**
 * Stateful pre-pass: invoked lazily once per run attempt, before the first filtering
 * decision, over the envelopes of the current stream segment (from the resume point).
 * It returns the predicate that then judges that segment, closing over any derived state
 * (an average, a threshold, a set of seen ids).
 *
 * The hook receives a replayable view of the upstream: only what it pulls is buffered, and
 * those envelopes are replayed into the filter loop before the live tail continues. A hook
 * that does not consume costs nothing.
 *
 * Derived state is NEVER persisted. On resume the hook runs again over the post-checkpoint
 * input, so state is per-attempt, not global.
 */
export type FilterPrepare = (
  input: AsyncIterable<Exchange<unknown>>,
  params: FilterParams,
  ctx: FilterContext,
) => FilterPredicate | Promise<FilterPredicate>

/** Metadata shared by both filter forms. */
interface FilterBase {
  readonly name: string
  readonly description?: string
  readonly appliesTo?: FilterAppliesTo
  /** Declared parameters, in path order. Omitted = takes no parameters at all. */
  readonly params?: readonly FilterParamSpec[]
}

/**
 * One registered filter (the value `defineFilter().register()` returns). Exactly one of
 * `when` / `prepare` is present: a stateless predicate or a stateful pre-pass that derives
 * its predicate from the stream.
 */
export type Filter =
  | (FilterBase & { readonly when: FilterPredicate })
  | (FilterBase & { readonly prepare: FilterPrepare })

/** One registered alias, resolved in the same namespace as {@link Filter}. */
export interface FilterAliasEntry {
  readonly alias: string
  readonly target: string
  readonly description?: string
}

/**
 * A `filter://` URI split into its parts:
 * `filter://<name>[/<param>…][?<key>=<value>…]`.
 *
 * This is the shared, filter-agnostic parse result: builtins and the registry consume it
 * instead of re-parsing URI strings.
 */
export interface ParsedFilterUri {
  readonly name: string
  /** Decoded positional parameters, in authored order. */
  readonly params: readonly string[]
  /** Convenience form of a single `from..to` positional value (`filter://between/1..10`). */
  readonly range?: { readonly from: number; readonly to: number }
  /** Named query options (decoded by the URI registry). */
  readonly query: Readonly<Record<string, string>>
  readonly uri: string
}

/** A `filter://` URI resolved through the alias table to a registered filter. */
export interface ResolvedFilter {
  readonly filter: Filter
  readonly params: FilterParams
  /** Decoded positional parameters of the canonical (post-alias) URI. */
  readonly pathParams: readonly string[]
  /** Canonical URI after alias expansion. */
  readonly uri: string
}

/**
 * Reference stored on a `filter` pipeline step. A code-registered name resolves at definition
 * time; any other name is `pending` and resolves at step initialization (it may be a config
 * declaration, which loads after the pipeline module).
 */
export type FilterRef =
  | { readonly kind: 'filter'; readonly filter: Filter; readonly params: FilterParams }
  | { readonly kind: 'pending'; readonly uri: string }

/**
 * Config shape of an engine-internal `filter` step. Both DSL forms compile to this one step:
 * `.subflow('filter://…')` carries a {@link FilterRef}, `.filter(cb)` an inline predicate.
 * `name` is the deterministic identity used in logs (`inline:<pipelineId>#<stepOrdinal>` for
 * the inline form; `uri` mirrors it so drop lines and summaries are readable).
 */
export type FilterStepConfig =
  | {
      readonly name: string
      readonly uri: string
      readonly ref: FilterRef
      readonly params?: readonly string[]
    }
  | {
      readonly name: string
      readonly uri: string
      readonly predicate: InlineFilterPredicate
    }
