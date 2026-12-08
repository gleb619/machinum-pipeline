import { annotate, useCase } from '../../annotation.js'
import type { ErrorPolicy } from '../../contexts.js'
import { carrySourceSpan, createExchange, sourceSpanOf, toExchange } from '../../exchange.js'
import { resolveFilter } from '../../filters.js'
import type {
  Envelope,
  FilterContext,
  FilterDecision,
  FilterPredicate,
  FilterPrepare,
  FilterRef,
  FilterStepStats,
  InlineFilterPredicate,
  Logger,
  ParsedUri,
  Pipeline,
  PipelineInterceptor,
  PipelineStep,
  RetryPolicy,
  RunContext,
  SourceSpan,
  StepInfo,
  Target,
  Tool,
  ToolContext,
  ToolParams,
} from '../../types.js'
import { registry } from '../../uri.js'
import { writeDeadLetter } from '../dead-letter.js'
import { isInplaceGitUri } from '../git-inplace.js'
import { autoCommit } from '../git.js'
import { invokeWithInterceptors } from '../interceptors.js'
import type { PartialRetryPolicy } from '../retry.js'
import { resolveRetryPolicy, withRetry } from '../retry.js'
import { mapConcurrent } from '../stream.js'
import { RunnerNested } from './nested.js'
import { cacheInput, decodeFilterDecision, teeForPrepare } from './streams-helpers.js'
import type { EnvelopeStream, OpenTarget, SourceCursor } from './types.js'

/**
 * Step execution: tool invocation (cache -> retry -> invoke -> error policy), filters and
 * target writes.
 */
export abstract class RunnerTools extends RunnerNested {
  /**
   * Execute a single tool envelope: cache lookup → retry → invoke → cache store → error policy.
   */
  protected async runToolItem<I, O>(
    tool: Tool<I, O>,
    env: Envelope<I>,
    stepId: string,
    runContext: RunContext,
    toolContext: Record<string, unknown> | undefined,
    retryPolicy: RetryPolicy,
    onError: ErrorPolicy,
    interceptors: readonly PipelineInterceptor[],
    params: ToolParams | undefined,
  ): Promise<Envelope<O> | undefined> {
    const stepInfo: StepInfo = { stepId, name: tool.name, type: 'tool', index: 0 }
    const cache = this.cache
    const logger = this.logger(stepId)
    const store = this.store

    const { key: cacheKey, value: cached } = await this.tryCacheGet(tool, env, toolContext, logger)
    if (cached !== undefined) {
      logger.debug(`Cache hit for tool ${tool.name}`)
      return { ...(cached as Envelope<O>), id: env.id }
    }

    let output: Envelope<O> | undefined
    const startedAt = new Date()
    try {
      output = await withRetry(
        async () => {
          const toolCtx: ToolContext = { run: runContext, step: stepInfo }
          // Params first, then the interceptor chain: a transformed exchange feeds the tool.
          let incoming = env
          if (params) {
            const transformed = await params(env, toolCtx)
            if (transformed !== undefined && transformed !== null) {
              incoming = transformed as Envelope<I>
            }
          }
          return toExchange(
            await invokeWithInterceptors(tool, incoming, toolCtx, interceptors),
          ) as Envelope<O>
        },
        retryPolicy,
        (err, attempt) => {
          logger.warn(`Tool ${tool.name} failed (attempt ${attempt + 1}): ${err}`)
        },
      )
    } catch (error) {
      this.recordToolMetric(runContext, stepId, tool.name, env.id, startedAt, 'error', error)
      logger.error(`Tool ${tool.name} failed after retries: ${error}`)
      if (onError === 'fail-run') {
        throw error
      }
      if (onError === 'dead-letter') {
        await writeDeadLetter(store, runContext.runId, env, error as Error, stepId)
        logger.warn(`Tool ${tool.name} failed, written to dead-letter queue: ${error}`)
      }
      if (onError === 'skip-item') {
        logger.warn(`Tool ${tool.name} failed, skipping item: ${error}`)
      }
      return undefined
    }

    this.recordToolMetric(runContext, stepId, tool.name, env.id, startedAt, 'ok')

    if (cacheKey && output !== undefined) {
      try {
        await cache.set(
          cacheKey,
          {
            toolName: tool.name,
            version: tool.version,
            input: cacheInput(env),
            context: toolContext,
          },
          output,
        )
      } catch (error) {
        logger.warn(`Cache write failed for tool ${tool.name}, result stays uncached: ${error}`)
      }
    }
    return output
  }

  /**
   * Best-effort cache lookup: the cache is an optimisation only, so any
   * key-computation or read error degrades to a cache miss (warn-logged)
   * instead of failing the item. Returns the key (when computable) and the
   * cached value, if any.
   */
  private async tryCacheGet(
    tool: Tool<unknown, unknown>,
    env: Envelope<unknown>,
    toolContext: Record<string, unknown> | undefined,
    logger: Logger,
  ): Promise<{ key: string | null; value: Envelope<unknown> | undefined }> {
    if (!tool.cacheable) return { key: null, value: undefined }

    let key: string
    try {
      key = this.cache.computeKey({
        toolName: tool.name,
        version: tool.version,
        input: cacheInput(env),
        context: toolContext,
      })
    } catch (error) {
      logger.warn(
        `Cache key computation failed for tool ${tool.name}, treating as cache miss: ${error}`,
      )
      return { key: null, value: undefined }
    }

    try {
      return { key, value: await this.cache.get<Envelope<unknown>>(key) }
    } catch (error) {
      logger.warn(`Cache read failed for tool ${tool.name}, treating as cache miss: ${error}`)
      return { key, value: undefined }
    }
  }

  /**
   * Run a tool step over a stream: concurrency-limited, retried, cached, error-policy aware.
   */
  protected runTool(
    step: PipelineStep,
    sourceStream: EnvelopeStream,
    stepId: string,
    pipeline: Pipeline,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const tool = step.config.tool as Tool<unknown, unknown> | undefined
    if (!tool) return sourceStream

    const concurrency = Number.parseInt(
      (step.config.concurrency as string) ?? this.globalContext.defaults.concurrency.toString(),
      10,
    )
    let retryPolicy: RetryPolicy
    try {
      retryPolicy = resolveRetryPolicy(
        step.config.retry as PartialRetryPolicy | undefined,
        pipeline.retry,
        this.globalContext.defaults.retry,
      )
    } catch (error) {
      throw new Error(`Step ${stepId} (tool '${tool.name}'): ${(error as Error).message}`, {
        cause: error,
      })
    }
    const onError =
      (step.config.onError as ErrorPolicy | undefined) ??
      pipeline.onError ??
      this.globalContext.defaults.onError
    const toolContext = step.config.context as Record<string, unknown> | undefined
    const params = step.config.params as ToolParams | undefined
    // The tool logs through `ctx.run.logger` — bind it to this step so those lines
    // land in the step's log file next to the engine's own lines.
    const stepRun = this.stepRunContext(runContext, stepId)

    return mapConcurrent(
      sourceStream,
      concurrency,
      async (env) => {
        const output = await this.runToolItem(
          tool,
          env,
          stepId,
          stepRun,
          toolContext,
          retryPolicy,
          onError,
          interceptors,
          params,
        )
        // A tool may rebuild the exchange (or replay a cache entry from another run position):
        // its output still covers the same source item, so the span travels with the item.
        return output === undefined ? undefined : carrySourceSpan(env, output)
      },
      { ordered: true },
    )
  }

  /**
   * Run an engine-internal `filter` step over a stream: one envelope at a time, strictly
   * sequential and order preserving — the predicate decides pass/drop, the stream shrinks.
   *
   * An envelope carrying `items[]` is a batch package: the predicate is applied to each member
   * as a read-only projection (`item` = the member, `items` = the full package, package
   * id/meta/variables). Non-matching members are removed and a package left with zero members
   * is dropped; otherwise the package is rebuilt once through the exchange helpers with its
   * id/meta/variables preserved. Plain envelopes are judged on `item`. One rule for both.
   *
   * A `filter` step is DSL-only (`.subflow('filter://…')`), like `batch`. Emitted envelopes
   * keep their id/meta/variables untouched; a drop is not an error. A resolved ref carries its
   * filter and coerced params from definition time; a pending ref (an unknown name at
   * definition) is resolved here, before the first pull — it may be a project declaration.
   * A throw or a non-boolean decision is an item error under the pipeline `onError` policy;
   * for a batch package the error applies to the whole package, never to one member.
   *
   * A stateful filter (`prepare`) runs its pre-pass lazily at the first pull, once per attempt,
   * over the current stream segment (the resumed tail after a crash). The upstream is teed:
   * the envelopes the hook pulls are buffered and replayed into the loop. The derived predicate
   * lives only in this attempt — nothing about `prepare` is checkpointed, so resume re-runs it.
   * A throw in `prepare` fails the step (never an item error: there is no item to skip).
   *
   * `stats` accumulates `kept`/`dropped` for this attempt. Batch packages count MEMBERS — the
   * package itself is only the transport. A dropped package contributes its dropped members and
   * nothing else; a package skipped by the error policy contributes nothing (an error is not a
   * filter drop). One INFO summary line is emitted when the stream drains.
   */
  protected filterStream(
    step: PipelineStep,
    sourceStream: EnvelopeStream,
    stepId: string,
    pipeline: Pipeline,
    runContext: RunContext,
    stats: FilterStepStats,
  ): EnvelopeStream {
    const uri = String(step.config.uri ?? '')
    const inline = step.config.predicate as InlineFilterPredicate | undefined
    const ref = step.config.ref as FilterRef | undefined
    const named =
      inline === undefined
        ? ref?.kind === 'filter'
          ? ref
          : resolveFilter(uri, undefined, this.globalContext.filters)
        : undefined
    const filterName = named ? named.filter.name : String(step.config.name ?? uri)
    const prepare: FilterPrepare | undefined =
      named && 'prepare' in named.filter ? named.filter.prepare : undefined
    const onError =
      (step.config.onError as ErrorPolicy | undefined) ??
      pipeline.onError ??
      this.globalContext.defaults.onError
    const stepInfo: StepInfo = { stepId, name: filterName, type: 'filter', index: 0 }
    const stepRun = this.stepRunContext(runContext, stepId)
    const filterCtx: FilterContext = { run: stepRun, step: stepInfo }
    const logger = this.logger(stepId)

    const fail = async (env: Envelope<unknown>, error: unknown): Promise<void> => {
      const failure = error instanceof Error ? error : new Error(String(error))
      if (onError === 'fail-run') throw failure
      if (onError === 'dead-letter') {
        await writeDeadLetter(this.store, runContext.runId, env, failure, stepId)
        logger.warn(`Filter ${filterName} failed, written to dead-letter queue: ${failure}`)
        return
      }
      logger.warn(`Filter ${filterName} failed, skipping item: ${failure}`)
    }

    const evaluate = (
      env: Envelope<unknown>,
      ctx: FilterContext,
      prepared: FilterPredicate | undefined,
    ): FilterDecision | Promise<FilterDecision> => {
      if (inline) return inline(env, ctx)
      if (!named) {
        throw new Error(`Step ${stepId}: filter step has neither a ref nor an inline predicate`)
      }
      if (prepared) return prepared(env, named.params, ctx)
      if ('when' in named.filter) return named.filter.when(env, named.params, ctx)
      throw new Error(`Step ${stepId}: filter '${filterName}' has no predicate to evaluate`)
    }

    return (async function* () {
      let stream: AsyncIterable<Envelope<unknown>> = sourceStream
      let prepared: FilterPredicate | undefined
      if (prepare && named) {
        const tee = teeForPrepare(sourceStream)
        try {
          const predicate = await prepare(tee.input, named.params, filterCtx)
          if (typeof predicate !== 'function') {
            throw new TypeError(
              `filter '${filterName}' prepare() must return a predicate function, got ${typeof predicate}`,
            )
          }
          prepared = predicate
        } catch (error) {
          throw error instanceof Error ? error : new Error(String(error))
        }
        stream = tee.replay()
      }

      for await (const env of stream) {
        const items = env.items
        // A package is judged per member; a plain envelope on its own `item`. One rule for both.
        if (items !== undefined) {
          const kept: unknown[] = []
          // Per-package counters: committed only when the package completes, so a package
          // skipped by the error policy does not leave a half-counted tally behind.
          let membersKept = 0
          let membersDropped = 0
          let failed = false
          for (const [index, member] of items.entries()) {
            try {
              const decision = await evaluate(
                toExchange({
                  id: env.id,
                  item: member,
                  items,
                  meta: env.meta,
                  variables: env.variables,
                }),
                filterCtx,
                prepared,
              )
              const { keep, reason } = decodeFilterDecision(decision, filterName)
              if (keep) {
                kept.push(member)
                membersKept += 1
              } else {
                membersDropped += 1
                logger.debug(
                  `filter '${uri}' dropped ${env.id} member ${index}`,
                  reason === undefined
                    ? { filter: uri, id: env.id, index }
                    : { filter: uri, id: env.id, index, reason },
                )
              }
            } catch (error) {
              // A member failure is an item error for the WHOLE package: one dead-letter entry,
              // whole envelope skipped. No per-member error policy.
              await fail(env, error)
              failed = true
              break
            }
          }
          if (failed) continue
          stats.kept += membersKept
          stats.dropped += membersDropped
          if (kept.length === 0) continue
          // Rebuilt through the exchange helpers once; id/meta/variables stay as they were.
          yield carrySourceSpan(
            env,
            createExchange(kept, {
              id: env.id,
              meta: env.meta,
              variables: env.variables,
              items: kept,
            }),
          )
          continue
        }

        let decision: FilterDecision
        try {
          decision = await evaluate(env, filterCtx, prepared)
        } catch (error) {
          await fail(env, error)
          continue
        }
        let outcome: { keep: boolean; reason?: string }
        try {
          outcome = decodeFilterDecision(decision, filterName)
        } catch (error) {
          await fail(env, error)
          continue
        }
        if (!outcome.keep) {
          stats.dropped += 1
          logger.debug(
            `filter '${uri}' dropped ${env.id}`,
            outcome.reason === undefined
              ? { filter: uri, id: env.id }
              : { filter: uri, id: env.id, reason: outcome.reason },
          )
          continue
        }
        stats.kept += 1
        yield env
      }

      logger.info(`filter '${uri}' kept ${stats.kept} dropped ${stats.dropped}`, {
        filter: uri,
        kept: stats.kept,
        dropped: stats.dropped,
      })
    })()
  }

  /**
   * Write a stream into a target, then close it (with optional auto-commit).
   * A target is a sink — the stream it consumed stays exhausted for downstream steps.
   *
   * The cursor counts SOURCE ITEMS. Every envelope carries a source span: pulling one proves the
   * items before its `from` are complete (their outputs were all written), and writing one with a
   * `through` completes that item — the last output of a fan-out. A successful drain completes
   * every item the source handed out.
   */
  protected async writeTarget(
    step: PipelineStep,
    stepId: string,
    stream: EnvelopeStream | null,
    runContext: RunContext,
    cursor: SourceCursor,
  ): Promise<void> {
    // A replay stop upstream already ended the run: a later target must not even open, its
    // stream is empty and the step never ran.
    if (this.debugStopReached) return
    const rawUri = step.config.uri as string
    const uri = registry.expandAliases(rawUri, this.globalContext.settings)
    if (uri !== rawUri) this.logger(stepId).info(`Resolved URI alias '${rawUri}' → '${uri}'`)
    const target =
      (step.config.instance as Target<unknown> | undefined) ??
      (registry.resolveTarget(uri) as Target<unknown>)
    if (!stream) throw new Error('Target step requires a preceding stream or source step')

    // Only a target with checkpoint() reports durable progress mid-run. Without it nothing is
    // committed before close(), so the clamp holds the cursor at the open position and resume
    // replays — no span map is needed.
    const tracksSpans = typeof target.checkpoint === 'function'
    const entry: OpenTarget = {
      target,
      node: cursor.node,
      stepId,
      sourceStart: cursor.start,
      baseWrites: cursor.node.cursorWrites ?? 0,
      writes: 0,
      spans: [],
      trimmed: 0,
    }
    if (tracksSpans) cursor.node.cursorSpans = entry.spans
    this.openTargets.push(entry)
    // The target logs through `ctx.run.logger` — bind it to this step so those lines
    // land in the step's log file next to the engine's own lines.
    const stepRun = this.stepRunContext(runContext, stepId)
    const resumeCursor = typeof cursor.node.cursor === 'number' ? cursor.node.cursor : undefined
    const resumeWrites = cursor.node.cursorWrites
    await target.open({
      run: stepRun,
      events: this.eventsFacade,
      ...(resumeCursor === undefined ? {} : { resumeCursor }),
      ...(resumeWrites === undefined ? {} : { resumeWrites }),
    })
    try {
      for await (const env of stream) {
        const span = cursor.active ? this.recordCursorPull(entry, env, tracksSpans) : undefined
        await target.write(env, { run: stepRun, events: this.eventsFacade })
        // A durable write is progress the write throttle snapshots on its own: it supersedes
        // the nested-completion budget, so one envelope never schedules two snapshots.
        this.completionsSincePersist = 0
        entry.writes += 1
        if (span) this.recordCursorWrite(entry, span)
        // Mid-run persist (UC015/UC016): throttled to every `persistEvery` target writes.
        if (++this.writesSincePersist >= this.persistEvery) {
          this.writesSincePersist = 0
          this.schedulePersist()
        }
      }
    } finally {
      // Close (commit) first, then untrack: a persist that runs any time after this
      // point either still sees the open target and clamps to the committed count,
      // or runs after the commit and may persist the full cursor — never a cursor
      // ahead of durable output.
      await target.close({ run: stepRun, events: this.eventsFacade })
      // close() published every accepted write: the absolute durable count is now known.
      cursor.node.cursorWrites = entry.baseWrites + entry.writes
      const idx = this.openTargets.indexOf(entry)
      if (idx >= 0) this.openTargets.splice(idx, 1)
    }
    // The stream drained and close() committed: every item the source handed out is complete.
    if (cursor.active) cursor.node.cursor = entry.sourceStart + cursor.pulled

    // Check for auto-commit on close: stage only the target's output path,
    // never the whole project (T169 — `git add -A` swept WIP edits and
    // untracked secrets like `.env` into the commit). The URI is already
    // alias-expanded above, so `@alias` targets resolve their query here too.
    // The in-place `git://?inner=` wrapper commits its own scoped pathspec on
    // close; committing here as well would double-commit (and, with an empty
    // path, sweep the whole repo).
    const parsed = registry.parse(uri)
    if (parsed.query.commit === 'on-close' && !isInplaceGitUri(parsed)) {
      const outputPath = this.targetOutputPath(parsed as ParsedUri)
      this.logger('commit').debug(
        `Auto-committing changes in: ${runContext.global.project.root} (${outputPath || 'whole repo'})`,
      )
      await autoCommit(
        runContext.global.project.root,
        undefined,
        outputPath ? [outputPath] : undefined,
      )
    }
  }

  /**
   * Record the source span of the envelope about to be written. Pulling it proves that every
   * output of the items before `span.from` already reached the target (streams keep source
   * order), so the cursor may move there even if this write fails.
   */
  private recordCursorPull(
    entry: OpenTarget,
    env: Envelope<unknown>,
    keepSpan: boolean,
  ): SourceSpan | undefined {
    const span = sourceSpanOf(env)
    if (keepSpan) entry.spans.push(span ?? null)
    if (!span) return undefined
    entry.node.cursor = entry.sourceStart + span.from
    return span
  }

  /** Mark the item the written envelope completes; a fan-out's earlier outputs carry no `through`. */
  private recordCursorWrite(entry: OpenTarget, span: SourceSpan): void {
    if (span.through === null) return
    entry.node.cursor = entry.sourceStart + span.through + 1
  }
}

// Use-case annotations — metadata only, no runtime behavior. Both DSL spellings of a filter
// (`.subflow('filter://…')` and `.filter(predicate)`) reach this one engine node, so the step
// implementation is what registers UC087 in docs/guiding/uc.md.
const toolsPrivate = RunnerTools.prototype as unknown as { filterStream: object }
annotate(
  toolsPrivate.filterStream,
  useCase('UC087', {
    name: 'Drop items with filters',
    description:
      'Keep or drop envelopes in one order-preserving pass: named filter:// steps and inline predicates.',
  }),
)
