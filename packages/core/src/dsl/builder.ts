import { parseFilterUri } from '../filter-uri.js'
import { tryResolveFilter } from '../filters.js'
import { type LogSeverity, log } from '../logging.js'
import type {
  AfterInterceptor,
  AroundInterceptor,
  BeforeInterceptor,
  Exchange,
  FilterContext,
  FilterStepConfig,
  InlineFilterPredicate,
  LogOptions,
  Pipeline,
  PipelineInterceptor,
  PipelineStep,
  RetryPolicy,
  Source,
  Target,
  Tool,
  ToolParams,
} from '../types.js'
import { registry } from '../uri.js'
import {
  BATCH_CHILD_ONLY_VIEWS,
  assertBatchPipeline,
  batchOp,
  parseBatchUri,
  withBatchMemberSource,
  withBatchReturn,
} from './batch.js'
import { assertForkBranches, assertNestedPipeline } from './guards.js'
import { callerLoc } from './loc.js'
import { type PipelineConfig, getCallerFileId, withVoidTarget } from './pipeline-utils.js'

/**
 * Default retry configuration
 */
const DEFAULT_RETRY = { max: 3, backoffMs: 1000, strategy: 'exp' as const }
const DEFAULT_ON_ERROR: 'fail-run' | 'skip-item' | 'dead-letter' = 'fail-run'

/**
 * DSL builder for defining a pipeline.
 * Chain: .from(source).use(tool).to(target)
 * Also supports .fork(), .subflow() (inline, split and batch forms), .flatMap(), .tap(), .log()
 * for branching, orchestration, and transformation logic.
 *
 * PipelineBuilder implements Pipeline directly — it can be used as a
 * default export without calling .to() (subflow-only orchestration mode).
 *
 * @param config - Optional configuration. If omitted, uses defaults:
 *   - id: derived from filename (e.g., 'my-pipeline' from 'my-pipeline.ts')
 *   - retry: { max: 3, backoffMs: 1000, strategy: 'exp' }
 *   - onError: 'fail-run'
 *
 * @example
 * // Full pipeline with source/target
 * definePipeline({ id: 'my-pipeline' })
 *   .from('jsonl://./input.jsonl')
 *   .use(myTool)
 *   .to('md://./output.md')
 *
 * @example
 * // Subflow-only orchestration (no .to() needed — builder IS a Pipeline)
 * export default definePipeline()
 *   .subflow(verifyFlow)
 *   .subflow(translateFlow)
 */
export function definePipeline<I = unknown, O = unknown>(
  config?: PipelineConfig,
): PipelineBuilder<I, O> {
  return new PipelineBuilder<I, O>({
    id: config?.id ?? getCallerFileId(),
    retry: config?.retry ?? DEFAULT_RETRY,
    onError: config?.onError ?? DEFAULT_ON_ERROR,
  })
}

/**
 * `definePipeline()` with a child-oriented name — the documented builder for split-form and
 * batch children (`.subflow('<source>', pipe())`). It is the same builder class, so children
 * built with `pipe()` pass the nested-pipeline guards exactly like `definePipeline()` ones.
 * Without an explicit `id`, the id is derived from the calling file, like `definePipeline()`.
 */
export function pipe<I = unknown, O = unknown>(config?: PipelineConfig): PipelineBuilder<I, O> {
  return new PipelineBuilder<I, O>({
    id: config?.id ?? getCallerFileId(),
    retry: config?.retry ?? DEFAULT_RETRY,
    onError: config?.onError ?? DEFAULT_ON_ERROR,
  })
}

/**
 * Builder class for constructing a pipeline definition via a fluent API.
 *
 * Implements Pipeline directly so it can be exported as a module default
 * without requiring a terminal .to() call. When .to() is called,
 * it returns the same builder cast to Pipeline (the terminal step).
 */
export class PipelineBuilder<I, O> implements Pipeline<I, O> {
  private readonly _id: string
  private readonly _retry: RetryPolicy
  private readonly _onError: 'fail-run' | 'skip-item' | 'dead-letter'
  private readonly _steps: PipelineStep[] = []
  private readonly _interceptors: PipelineInterceptor[] = []
  /** Set by `defineProcess().config({ env }).pipeline(...)` — pipeline-scoped env defaults. */
  envDefaults?: Record<string, string>

  get id(): string {
    return this._id
  }
  get retry(): RetryPolicy {
    return this._retry
  }
  get onError(): 'fail-run' | 'skip-item' | 'dead-letter' {
    return this._onError
  }
  get steps(): PipelineStep[] {
    return this._steps
  }
  /**
   * Registered tool-invocation interceptors, or `undefined` when none were registered —
   * the Runner then inherits the parent pipeline's interceptors (nested pipelines included).
   */
  get interceptors(): readonly PipelineInterceptor[] | undefined {
    return this._interceptors.length > 0 ? this._interceptors : undefined
  }

  constructor(config: {
    id: string
    retry: RetryPolicy
    onError: 'fail-run' | 'skip-item' | 'dead-letter'
  }) {
    this._id = config.id
    this._retry = config.retry
    this._onError = config.onError
  }

  /**
   * Set the source for the pipeline.
   * @param source - Source instance OR URI string (sugar)
   *
   * @example
   * // Using Source instance
   * .from(source('jsonl://./input.jsonl'))
   *
   * @example
   * // Using URI string (sugar)
   * .from('jsonl://./input.jsonl')
   */
  from<T>(source: Source<T> | string): PipelineBuilder<T, O> {
    this.pushStep({
      type: 'source',
      config: this.resolveEndpoint(source, (uri) => registry.resolveSource<T>(uri)),
    })
    return this as unknown as PipelineBuilder<T, O>
  }

  /** Sugar: `.use()` each tool in order (same as chaining `.use()` calls). */
  useAll(...tools: Tool<never, unknown>[]): PipelineBuilder<unknown, O> {
    for (const tool of tools) this.use(tool as Tool<unknown, unknown>)
    return this as unknown as PipelineBuilder<unknown, O>
  }

  /**
   * Append a tool step. The optional second argument is either a params function or a
   * per-step overrides object.
   *
   * A params function transforms the incoming exchange (e.g. attaching meta via
   * `withMeta`) just before the tool's `invoke` — applied first, then the pipeline's
   * interceptors. It runs inside the step's retry/error policy with the same
   * `ToolContext` the tool receives; returning void keeps the incoming exchange.
   *
   * @example
   * .use(replaceDots, (env) => withMeta(env, { chapter: routeKey(meta.number, 'commas') }))
   * .use(myTool, { retry: { backoffMs: 50 }, onError: 'skip-item' })
   */
  use<T, R>(
    tool: Tool<T, R>,
    paramsOrOverrides?:
      | ToolParams<T>
      | {
          retry?: Partial<RetryPolicy>
          onError?: 'fail-run' | 'skip-item' | 'dead-letter'
        },
  ): PipelineBuilder<R, O> {
    const params = typeof paramsOrOverrides === 'function' ? paramsOrOverrides : undefined
    const overrides = typeof paramsOrOverrides === 'object' ? paramsOrOverrides : undefined
    this.pushStep({
      type: 'tool',
      config: {
        name: tool.name,
        version: tool.version,
        tool,
        params,
        retry: overrides?.retry,
        onError: overrides?.onError,
      },
    })
    return this as unknown as PipelineBuilder<R, O>
  }

  /**
   * Set the target for the pipeline.
   * Ends the stage — the builder doubles as the completed Pipeline. A further `.from()` starts
   * the next stage (used by batch children: the group stage, then the members stage).
   *
   * @param target - Target instance OR URI string (sugar)
   *
   * @example
   * // Using Target instance
   * .to(target('md://./output.md'))
   *
   * @example
   * // Using URI string (sugar)
   * .to('md://./output.md')
   */
  to<T>(target: Target<T> | string): PipelineBuilder<I, O> {
    this.pushStep({
      type: 'target',
      config: this.resolveEndpoint(target, (uri) => registry.resolveTarget<T>(uri)),
    })
    return this
  }

  flatMap<R>(fn: (item: I) => Promise<R[]>): PipelineBuilder<R, O> {
    this.pushStep({ type: 'flatmap', config: { fn } })
    return this as unknown as PipelineBuilder<R, O>
  }

  /**
   * Keep only the envelopes matching an inline predicate — pure sugar for one filter step,
   * exactly the step `.subflow('filter://…')` builds. No nested pipeline, no checkpoint child:
   * the stream shrinks, kept envelopes keep their id/meta/variables, drops are not errors.
   *
   * The predicate receives the full read-only `Exchange` and returns `true` (keep) / `false`
   * (drop), or `{ keep, reason }`. Throwing follows the pipeline `onError` policy. Type-guard
   * form narrows the builder's item type:
   *
   * @example
   * .filter((ex) => typeof ex.item === 'number' && ex.item % 2 === 1)
   *
   * @example
   * // Narrows the builder from Exchange<unknown> to Exchange<number>
   * .filter((ex): ex is Exchange<number> => typeof ex.item === 'number')
   */
  filter<T extends I>(
    predicate: (ex: Readonly<Exchange<I>>, ctx: FilterContext) => ex is Exchange<T>,
  ): PipelineBuilder<T, O>
  filter(predicate: InlineFilterPredicate<I>): PipelineBuilder<I, O>
  filter(predicate: InlineFilterPredicate<I>): PipelineBuilder<I, O> {
    if (typeof predicate !== 'function') {
      throw new TypeError(
        `.filter(cb): expected a predicate function — named filters use .subflow('filter://…')`,
      )
    }
    const name = `inline:${this._id}#${this._steps.length}`
    this.pushStep({
      type: 'filter',
      config: { name, uri: name, predicate: predicate as InlineFilterPredicate },
    })
    return this
  }

  /**
   * Fork the stream into several branches that run CONCURRENTLY per envelope.
   *
   * Every branch runs in parallel for each parent envelope (an isolated deep-cloned
   * envelope per branch); their buffered output is merged in branch declaration order.
   * Branches are validated at definition time: each argument must be a pipeline and must
   * not declare its own source (`branch` receiving envelopes from the parent stream is the
   * contract; `.from()` inside a branch is a TypeError). A branch without a target merges
   * its output back into the parent stream; an explicit `.to()` redirects it. Accepts
   * 1..N pipelines. For the sequential variant use {@link forkSync}.
   *
   * @example
   * .fork(countBranch, reorderBranch, commasBranch)
   */
  fork(...pipelines: readonly Pipeline[]): PipelineBuilder<I, O> {
    assertForkBranches('.fork(...pipelines)', pipelines)
    this.pushStep({ type: 'fork', config: { pipelines: [...pipelines], parallel: true } })
    return this
  }

  /**
   * Sequential fork — run each branch pipeline per envelope, one branch after another.
   *
   * Pushes one sequential fork step per pipeline (chained): every parent envelope runs
   * branch 1 to completion, then branch 2, ... and each branch's output is merged back
   * into the parent stream in arrival order. Same definition-time validation as
   * {@link fork}: every argument must be a pipeline without its own source.
   *
   * @example
   * .forkSync(countBranch, reorderBranch)
   */
  forkSync(...pipelines: readonly Pipeline[]): PipelineBuilder<I, O> {
    assertForkBranches('.forkSync(...pipelines)', pipelines)
    for (const pipeline of pipelines) {
      this.pushStep({ type: 'fork', config: { pipeline } })
    }
    return this
  }

  /**
   * Run an inline sub-pipeline, fan the stream out through a splitter, or run the stream through
   * a batch child — one call per package.
   *
   * Pipeline form (`.subflow(pipeline)`): inline nested pipeline in the same Runner (a
   * steps-only child is spliced into the parent stream; a child with its own source is
   * self-contained and leaves the parent stream untouched).
   *
   * Split form (`.subflow('<source>', pipeline)`): resolve the registered `Splitter` for
   * the source URI's scheme and fan the stream out 1 → N per envelope. For example
   * `.subflow('paragraphs://', pipe)` splits chunks into paragraphs and runs each one
   * through `pipe`. `'paragraphs://'` and `'#paragraphs'` are equivalent; a bare
   * `'paragraphs'` is rejected. The splitter receives the full Exchange. The child
   * pipeline runs synchronously and sequentially as a side branch — the PARENT stream
   * passes through unchanged, and the children of one envelope are fully processed
   * before the next parent envelope continues. A child with a target writes there
   * (e.g. `.to('chunks://ladder')` fills an entity buffer); a child without one gets
   * `void://` injected so the branch's side effects still run. Definition-time
   * validation: unknown splitter schemes throw, the second argument must be a pipeline,
   * and a child that declares its own source (`.from()`) is a TypeError.
   *
   * Batch form (`.subflow('batch://[tumbling|slide][?size=N][&slide=true|false]', pipeline)`):
   * group the parent stream into packages of `size` (default {@link DEFAULT_BATCH_SIZE}),
   * flushing the remainder at end of stream, and run the child ONCE per package — the fan-in
   * twin of the split form:
   *
   * - the package is ONE exchange (`id = batch-<...>`, `item` = the member payloads, `items`
   *   set, members carried in the ephemeral `batchMembers` variable) and it is handed to the
   *   child as its input stream, so a child that starts with `.use(...)` needs no `.from()`
   *   (or use `.subflow('batch://members', pipe)` to run the child once per member);
   * - a child without a target gets `batch://return` injected — it hands the patched package
   *   back to the scope;
   * - the parent stream continues with the ORIGINAL member envelopes (own id, meta, variables,
   *   order). Group output: its CHANGED variables are stamped on every member and, when the
   *   package payload is an array of the same length as the package, member `i` receives
   *   `items[i]` (an explicit member commit by id wins over that zip); member output replaces
   *   that member;
   * - a child with its own `.to(<uri>)` writes there and nothing flows back — a sink, same as a
   *   split child. The parent members still continue downstream (drained when the parent has no
   *   target);
   * - `slide` (`.subflow('batch://slide?size=3', pipe)`) moves one item per arrival, so
   *   consecutive packages overlap;
   * - `batch://members` in the subflow source position is shorthand for a member child: a
   *   source-less child gets `.from('batch://members')` injected, so its tool chain runs once
   *   per member. An explicit `batch://members` child source is accepted unchanged; a child
   *   starting from `batch://group` is a `TypeError`. `batch://group`/`batch://return` remain
   *   child-side only in the source position;
   * - the checkpoint node of one package is `<stepId>/batch-<n>`. Package grouping and scope
   *   state are in memory only: after a crash the package is re-formed from the source cursor
   *   and the child replays for it.
   *
   * Filter form (`.subflow('filter://<name>[/<params>][?query]')`): push one engine-internal
   * `filter` step — no child pipeline, no nested run, no checkpoint node. A named predicate
   * decides pass/drop per envelope: the stream shrinks, emitted envelopes keep their id/meta/
   * variables, and a dropped item is not an error. A code-registered filter resolves (and its
   * params validate) at definition time; an unknown name is deferred to step initialization,
   * where it may resolve from project config. Throwing inside the predicate is an item error
   * under the pipeline `onError` policy.
   *
   * `.fork()` is per-envelope branch nesting (parallel or via {@link forkSync}
   * sequential), not a split: it is too heavy for a plain 1 → N transformation.
   *
   * @example
   * .subflow('batch://?size=5', definePipeline({ id: 'translate-titles' })
   *   .use(extractTitles)     // env.item = unknown[], env.items = the same array
   *   .use(translateTitles)   // one call for the whole package
   *   .use(applyTitles))      // returns the patched package
   */
  subflow(pipeline: Pipeline<I, unknown>): PipelineBuilder<I, O>
  subflow(source: `batch://${string}`, pipeline: Pipeline<unknown, unknown>): PipelineBuilder<I, O>
  subflow(source: `filter://${string}`): PipelineBuilder<I, O>
  subflow(source: string, pipeline: Pipeline<unknown, unknown>): PipelineBuilder<unknown, O>
  subflow(
    arg: Pipeline<I, unknown> | string,
    maybePipeline?: Pipeline<unknown, unknown>,
  ): PipelineBuilder<unknown, O> {
    if (typeof arg === 'string') {
      if (registry.splitterScheme(arg) === 'batch') {
        return this.batchSubflow(arg, maybePipeline) as unknown as PipelineBuilder<unknown, O>
      }
      if (arg.startsWith('filter://')) {
        return this.filterStep(arg, maybePipeline) as unknown as PipelineBuilder<I, O>
      }
      const op = `.subflow('${arg}', pipeline)`
      assertNestedPipeline(op, 'pipeline', maybePipeline)
      const splitter = registry.resolveSplitter<unknown>(arg)
      this.pushStep({
        type: 'split',
        config: { splitter, splitterType: arg, pipeline: withVoidTarget(maybePipeline) },
      })
      return this as unknown as PipelineBuilder<unknown, O>
    }
    this.pushStep({ type: 'subflow', config: { pipeline: arg } })
    return this as unknown as PipelineBuilder<unknown, O>
  }

  /**
   * Push one `batch` step: the parsed `batch://` options plus the child pipeline that runs
   * once per package. The parent cardinality is unchanged — it continues with the members.
   */
  private batchSubflow(uri: string, pipeline: unknown): PipelineBuilder<I, O> {
    const op = batchOp(uri)
    const parsed = registry.parse(uri)
    const view = `${parsed.host}${parsed.path}`
    if (BATCH_CHILD_ONLY_VIEWS.has(view)) {
      throw new TypeError(
        `${op}: '${uri}' is a child-side batch view and only works INSIDE a batch child — use .subflow('batch://members', pipe) for a per-member child or .subflow('batch://', pipe) for the package`,
      )
    }
    const { size, slide } = parseBatchUri(uri)
    // A bare `batch://` defers the size to the run env (`MT_BATCH_SIZE`) and ultimately
    // DEFAULT_BATCH_SIZE; an explicit ?size= / ?batchSize= is resolved here and always wins.
    const explicitSize = parsed.query.size !== undefined || parsed.query.batchSize !== undefined
    assertBatchPipeline(op, pipeline)
    this.pushStep({
      type: 'batch',
      config: {
        size: explicitSize ? size : undefined,
        slide,
        pipeline: withBatchReturn(withBatchMemberSource(op, pipeline, view)),
      },
    })
    return this
  }

  /**
   * Push one engine-internal `filter` step: `.subflow('filter://<name>[/<params>][?query]')`.
   *
   * The URI is parsed here, at definition time, so grammar errors fail fast. A code-registered
   * filter (or alias resolving to one) is resolved and its params validated immediately; any
   * other name is stored as a pending ref and resolved at step initialization (it may be a
   * project `mt.json` declaration, which loads after the pipeline module). Takes no child
   * pipeline — the filter is a per-envelope pass/drop, not a nested run.
   */
  private filterStep(uri: string, child: unknown): PipelineBuilder<I, O> {
    const op = `.subflow('${uri}')`
    if (child !== undefined) {
      throw new TypeError(
        `${op}: the filter form takes no child pipeline — a filter is a per-envelope pass/drop`,
      )
    }
    const parsed = parseFilterUri(uri, op)
    const stepConfig: FilterStepConfig = {
      name: parsed.name,
      uri,
      ref: tryResolveFilter(parsed, op),
      params: parsed.params,
    }
    this.pushStep({ type: 'filter', config: { ...stepConfig } })
    return this
  }

  /**
   * Observe every envelope; the stream passes through unchanged.
   *
   * Synchronous callbacks are fine (the engine awaits the result, and `await`
   * on a non-promise is a no-op), so logging/metrics taps need no `async`.
   */
  tap(fn: (ex: Exchange<I>) => void | Promise<void>): PipelineBuilder<I, O> {
    this.pushStep({ type: 'tap', config: { fn } })
    return this
  }

  /**
   * Register a `before` interceptor: runs before every `.use()` tool invocation in this
   * pipeline (and its fork/subflow children, unless they register their own). May return a
   * (possibly modified) exchange to feed the tool instead of the incoming one, or void to
   * keep it. Throwing skips the tool invoke; the error follows the step's retry/error policy.
   * Registrations stack and run in registration order.
   */
  before(fn: BeforeInterceptor): PipelineBuilder<I, O> {
    this._interceptors.push({ kind: 'before', fn })
    return this
  }

  /**
   * Register an `after` interceptor: runs after every successful `.use()` tool invocation
   * only — never when the tool (or a `before`/`around` interceptor) failed, including after
   * retries are exhausted. May return a (possibly modified) exchange to pass downstream,
   * or void to keep the tool's output. Registrations stack and run in registration order.
   */
  after(fn: AfterInterceptor): PipelineBuilder<I, O> {
    this._interceptors.push({ kind: 'after', fn })
    return this
  }

  /**
   * Register an `around` interceptor: middleware-style wrapper around every `.use()` tool
   * invocation. `next` invokes the remaining around interceptors (onion-nested, the
   * first-registered is outermost) and finally the tool itself; the interceptor must return
   * the (possibly replaced) output exchange. Supports async work, timing, catching errors
   * and swapping exchanges. Registrations stack.
   */
  around(fn: AroundInterceptor): PipelineBuilder<I, O> {
    this._interceptors.push({ kind: 'around', fn })
    return this
  }

  /**
   * Log every envelope to the console; the stream passes through unchanged.
   *
   * Sugar over {@link tap} for debugging. Emits one standard log line per
   * envelope: `<ISO-ms> [<LEVEL>] [<label>] <exchange id> <item>`
   * (`label` defaults to the pipeline id; DSL level `log` maps to severity
   * `info`). Pass a string as shorthand for `{ label }`.
   */
  log(options?: string | LogOptions): PipelineBuilder<I, O> {
    const {
      label = this._id,
      level = 'log',
      truncate = true,
    } = typeof options === 'string' ? { label: options } : (options ?? {})
    const severity: LogSeverity = level === 'log' ? 'info' : level
    return this.tap((ex) => {
      log[severity](`[${label}] ${ex.id} ${renderLogItem(ex.item, truncate)}`)
    })
  }

  /**
   * Append one step, tagging it with the DSL call site that produced it. `callerLoc()` skips
   * this file (and the rest of `packages/core/src/dsl`), so the captured frame is the user's
   * `.from()` / `.use()` / `.subflow()` line in the pipeline module.
   */
  private pushStep(step: Omit<PipelineStep, 'loc'>): void {
    const loc = callerLoc()
    this._steps.push(loc ? { ...step, loc } : step)
  }

  /**
   * Resolve a Source/Target given as an instance or a URI string into a step config.
   * Shared by {@link from} and {@link to} — only the step type and the registry lookup differ.
   */
  private resolveEndpoint<T>(
    endpoint: Source<T> | Target<T> | string,
    resolve: (uri: string) => { uri: string },
  ): { uri: string; instance?: Source<T> | Target<T> } {
    if (typeof endpoint === 'string' && registry.isAliasCandidate(endpoint)) {
      // Named URI alias — needs mt.json settings, so the Runner resolves it at run time
      return { uri: endpoint }
    }
    if (typeof endpoint !== 'string') {
      // Keep the instance: the Runner uses it instead of re-resolving the URI from the registry
      // (this is what lets `defineWaypoint` wrappers and custom Sources/Targets reach the actual run).
      return { uri: endpoint.uri, instance: endpoint }
    }
    return { uri: resolve(endpoint).uri }
  }
}

/**
 * Render an envelope item as a deterministic single-line string: strings pass
 * through (truncated if `truncate`), primitives via `String()`, objects via
 * compact `JSON.stringify` with a `String()` fallback. Newlines stay in the
 * value — `formatLogLine` escapes them.
 */
function renderLogItem(item: unknown, truncate: boolean): string {
  if (typeof item === 'string') return truncate ? truncateText(item) : item
  if (item === null || item === undefined) return String(item)
  const type = typeof item
  if (type !== 'object' && type !== 'function') return String(item)
  try {
    const json = JSON.stringify(item)
    return json ?? String(item)
  } catch {
    return String(item)
  }
}

/** DSL level used by `.log()`; `'log'` maps to severity `info`. */
export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug'

/** Max text length (chars) for `.log()` truncation: cut center, concat start + "..." + end, show length. */
export const LOG_TEXT_MAX_LENGTH = 200

/** Truncate text for logging: cut the center, concat start + "..." + end, and report the original length.
 * For text longer than `maxLength`, returns `<start>...<end> (length: N chars)`; otherwise returns the text unchanged. */
export function truncateText(text: string, maxLength: number = LOG_TEXT_MAX_LENGTH): string {
  if (text.length <= maxLength) return text
  const ellipsis = '...'
  const available = maxLength - ellipsis.length
  const half = Math.floor(available / 2)
  const start = text.slice(0, half)
  const end = text.slice(-Math.ceil(available / 2))
  return `${start}${ellipsis}${end} (length: ${text.length} chars)`
}
