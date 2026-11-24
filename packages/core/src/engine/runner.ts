import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { annotate, useCase } from '../annotation.js'
import { createBatchScope } from '../batch-scope.js'
import { DEFAULT_BATCH_SIZE } from '../constants.js'
import type { ErrorPolicy } from '../contexts.js'
import { closeBusRun, openBusRun, publishBusEvent, withRunContext } from '../event-bus.js'
import {
  BATCH_MEMBERS_VARIABLE,
  ITEM_VARIABLE,
  batchMembersOf,
  createExchange,
  hashableVariables,
  mergeVariables,
  newExchangeId,
  toExchange,
  withBatchMembers,
} from '../exchange.js'
import { resolveFilter } from '../filters.js'
import { formatLogLine } from '../logging.js'
import {
  type MetricsRecorder,
  createMetricsRecorder,
  defaultMetricsDbPath,
  metricsEnabled,
} from '../metrics.js'
import { getSetting } from '../settings.js'
import { Store } from '../store.js'
import type {
  CheckpointNode,
  Envelope,
  ExchangeInput,
  FilterContext,
  FilterDecision,
  FilterPredicate,
  FilterPrepare,
  FilterRef,
  FilterStepStats,
  GlobalContext,
  InlineFilterPredicate,
  Logger,
  ParsedUri,
  Pipeline,
  PipelineInterceptor,
  PipelineStep,
  RetryPolicy,
  RunContext,
  RunEvent,
  RunEventListener,
  RunEventType,
  RunEvents,
  RunState,
  RunStateData,
  RunnerOptions,
  Source,
  Splitter,
  StepInfo,
  Target,
  Tool,
  ToolContext,
  ToolParams,
} from '../types.js'
import { registry } from '../uri.js'
import { createCoreVoidTarget } from '../void-target.js'
import { Cache } from './cache.js'
import {
  addChild,
  createRootCheckpoint,
  findFirstNonDone,
  findNode,
  markDone,
  markFailed,
  markInProgress,
  serializeTree,
} from './checkpoint.js'
import { writeDeadLetter } from './dead-letter.js'
import { autoCommit } from './git.js'
import { invokeWithInterceptors } from './interceptors.js'
import type { PartialRetryPolicy } from './retry.js'
import { resolveRetryPolicy, withRetry } from './retry.js'
import { type RunLockHandle, acquireRunLock } from './run-lock.js'
import { RunStateMachine } from './state-machine.js'
import { mapConcurrent } from './stream.js'

/**
 * A stream of envelopes flowing through pipeline steps.
 */
type EnvelopeStream = AsyncIterable<Envelope<unknown>>

/**
 * Stream of a single envelope — the input handed to a forked child pipeline.
 */
async function* singleEnvelope(env: Envelope<unknown>): EnvelopeStream {
  yield env
}

/**
 * Clone a parent envelope for one parallel fork branch.
 *
 * `structuredClone` preserves the object graph, but relinking `item` to the cloned `new`
 * `ITEM_VARIABLE` value makes the payload/variable contract explicit: `Object.is(ex.item,
 * itemVariable.value)` stays true, so `toExchange` sees no payload edit. Branches therefore
 * cannot observe each other's in-place mutations.
 */
function cloneEnvelopeForFork(env: Envelope<unknown>): Envelope<unknown> {
  const clone = structuredClone(env)
  const itemVariable = clone.variables.find(
    (variable) => variable.name === ITEM_VARIABLE && variable.qualifier === 'new',
  )
  if (itemVariable) clone.item = itemVariable.value
  return clone
}

/**
 * Stream of one empty envelope — lets tool-only pipelines run without a source.
 */
async function* emptyEnvelope(): EnvelopeStream {
  yield createExchange({})
}

/**
 * Drain a stream without emitting its envelopes (targets already consumed it).
 */
async function drainStream(stream: EnvelopeStream): Promise<void> {
  for await (const _ of stream) {
    // no-op
  }
}

/**
 * Fold a group of envelopes into a single batched envelope.
 * `item` holds the array too, so plain (non-batch-aware) tools and `flatMap` see the group.
 * The member envelopes ride along in the ephemeral `batchMembers` variable so a batch scope
 * can restore each one with its own `meta` + variables.
 */
function toBatchEnvelope(group: Envelope<unknown>[]): Envelope<unknown> {
  const items = group.map((env) => env.item)
  // Variables merge across the group (later wins on name+qualifier clash); meta is the first item's.
  return withBatchMembers(
    createExchange(items, {
      id: newExchangeId('batch-'),
      items,
      meta: group[0]?.meta ?? {},
      variables: mergeVariables(group),
    }),
    group,
  )
}

/**
 * Normalize every exchange of a stream (loose Source/tool output -> full Exchange) so the engine
 * always sees `id`, `meta` and `variables`.
 */
async function* normalizeStream(source: AsyncIterable<ExchangeInput<unknown>>): EnvelopeStream {
  for await (const raw of source) yield toExchange(raw)
}

/** Replayable view of an upstream stream, handed to a stateful filter's `prepare` hook. */
interface PreparedInput {
  /** Envelopes pulled by the hook; every one is buffered for replay. */
  readonly input: AsyncIterable<Envelope<unknown>>
  /** Buffered prefix followed by the live tail; what the filter loop consumes. */
  replay(): AsyncIterable<Envelope<unknown>>
}

/**
 * Tee an upstream stream so a `prepare` hook can consume it and the filter loop still sees
 * every envelope, in order. Nothing is pulled until the hook (or the replay loop, when the
 * hook consumes nothing) asks for it, so a hook that ignores its input costs nothing.
 *
 * The hook's iterator is detached: ending it early (a `break` in `for await`) never closes
 * the upstream, it just stops the pre-pass.
 */
function teeForPrepare(source: AsyncIterable<Envelope<unknown>>): PreparedInput {
  const iterator = source[Symbol.asyncIterator]()
  const buffered: Envelope<unknown>[] = []
  let sourceDone = false

  const pull = async (): Promise<IteratorResult<Envelope<unknown>>> => {
    if (sourceDone) return { done: true, value: undefined }
    const next = await iterator.next()
    if (next.done) sourceDone = true
    return next
  }

  const input: AsyncIterable<Envelope<unknown>> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        const next = await pull()
        if (next.done) return
        buffered.push(next.value)
        yield next.value
      }
    },
  }

  return {
    input,
    async *replay() {
      for (const env of buffered) yield env
      buffered.length = 0
      while (true) {
        const next = await pull()
        if (next.done) return
        yield next.value
      }
    },
  }
}

/** Validate a filter decision; a non-boolean result is an item error. */
function decodeFilterDecision(
  decision: FilterDecision,
  filterName: string,
): { keep: boolean; reason?: string } {
  if (typeof decision === 'boolean') return { keep: decision }
  if (decision !== null && typeof decision === 'object' && typeof decision.keep === 'boolean') {
    return decision.reason === undefined
      ? { keep: decision.keep }
      : { keep: decision.keep, reason: decision.reason }
  }
  throw new TypeError(`filter '${filterName}' returned a non-boolean decision: ${String(decision)}`)
}

/**
 * Fan one exchange out into child envelopes. Used by both `flatmap` and `split`: children inherit
 * the parent's meta + variables (minus the parent item and batch members) and get a fresh id.
 */
function* fanOut(env: Envelope<unknown>, items: readonly unknown[]): Generator<Envelope<unknown>> {
  const variables = env.variables.filter(
    (v) => v.name !== ITEM_VARIABLE && v.name !== BATCH_MEMBERS_VARIABLE,
  )
  let n = 0
  for (const item of items) {
    yield createExchange(item, {
      id: `${env.id}.${n++}`,
      meta: { ...env.meta, parentId: env.id },
      variables,
    })
  }
}

/** Cache-key view of an exchange: volatile `id` and ephemeral variables are excluded. */
function cacheInput(ex: Envelope<unknown>): unknown {
  // Batch members are an ephemeral variable, so hash them explicitly: batch-aware tools read
  // per-member meta/variables and must not hit another group's cache entry.
  const members = batchMembersOf(ex)?.map((member) => ({
    id: member.id,
    meta: member.meta,
    variables: hashableVariables(member),
  }))
  return {
    item: ex.item,
    items: ex.items,
    meta: ex.meta,
    variables: hashableVariables(ex),
    ...(members ? { members } : {}),
  }
}

/**
 * Resolve a batch step's package size. An explicit `?size=` from the DSL wins; a bare
 * `batch://` defers to the run env `MT_BATCH_SIZE` (process.env > mt.json env >
 * `defineProcess().config({ env })`), then DEFAULT_BATCH_SIZE. A present but invalid env
 * value fails the step loudly instead of silently grouping by 1.
 */
function resolveBatchSize(raw: unknown, env: Record<string, string> | undefined): number {
  if (raw !== undefined && raw !== null) {
    const size = Number(raw)
    return Number.isFinite(size) && size > 0 ? Math.floor(size) : 1
  }
  const fromEnv = env?.MT_BATCH_SIZE
  if (fromEnv === undefined || fromEnv === '') return DEFAULT_BATCH_SIZE
  const size = Number(fromEnv)
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(
      `batch step: env MT_BATCH_SIZE must be a positive integer, got ${JSON.stringify(fromEnv)}`,
    )
  }
  return size
}

/**
 * Group envelopes by cardinality: tumbling by default (flushes the remainder at end of
 * stream); `slide` moves one item at a time so consecutive groups overlap.
 */
function groupStream(source: EnvelopeStream, size: number, slide: boolean): EnvelopeStream {
  const groupSize = Number.isFinite(size) && size > 0 ? Math.floor(size) : 1

  return (async function* () {
    let group: Envelope<unknown>[] = []

    for await (const env of source) {
      group.push(env)
      if (group.length < groupSize) continue

      yield toBatchEnvelope(group)
      group = slide ? group.slice(1) : []
    }

    if (!slide && group.length > 0) {
      yield toBatchEnvelope(group)
    }
  })()
}

/**
 * Overlay pipeline-scoped env defaults onto the global context: a default is added to
 * `env` only when the key is absent from both `process.env` and the mt.json env, so
 * real environment variables always win. Returns the input unchanged when there are
 * no defaults. The vault is re-attached non-enumerably (spread alone would drop it).
 */
function applyEnvDefaults(
  globalContext: GlobalContext,
  envDefaults: Record<string, string> | undefined,
): GlobalContext {
  if (!envDefaults) return globalContext
  const env = { ...globalContext.env }
  for (const [key, value] of Object.entries(envDefaults)) {
    if (key in process.env || key in env) continue
    env[key] = value
  }
  const ctx: GlobalContext = { ...globalContext, env }
  Object.defineProperty(ctx, 'vault', {
    value: globalContext.vault,
    enumerable: false,
    writable: true,
    configurable: true,
  })
  return ctx
}

/**
 * Runner — executes a pipeline definition, manages state machine, checkpointing, and logging.
 */
export class Runner {
  private readonly pipeline: Pipeline
  private readonly globalContext: GlobalContext
  private readonly store: Store
  private readonly stateMachine: RunStateMachine
  private readonly cache: Cache
  private runId: string | null = null
  private runContext: RunContext | null = null
  private checkpoint = createRootCheckpoint('root')
  private stepSeq = 0
  private readonly options: RunnerOptions
  private readonly eventListeners = new Set<RunEventListener>()
  /**
   * Open targets tracked for durable-cursor clamping: the target plus the checkpoint
   * node of its pipeline level and that node's cursor value when the target opened
   * (envelopes written before this session are already covered by prior commits).
   */
  private readonly openTargets: Array<{
    target: Target<unknown>
    node: CheckpointNode
    baseCursor: number
    stepId: string
  }> = []
  /** Single in-flight mid-run persist; re-armed by the dirty flag while writes continue. */
  private persistInFlight: Promise<void> | null = null
  private persistDirty = false
  /**
   * Ordered write chain for `state.json`/`context.json` snapshots. Every persist
   * is queued here, so snapshots reach the disk in call order and never overlap.
   */
  private persistChain: Promise<void> = Promise.resolve()
  private writesSincePersist = 0
  /** Target writes between mid-run persists — `runner.persist.every` in mt.json, default 50. */
  private readonly persistEvery: number
  /** Active run lock handle, released on terminal states (done/failed). */
  private runLock: RunLockHandle | null = null
  /** Per-run metrics recorder; `null` when disabled (`MT_METRICS=false`) or the DB failed to open. */
  private metrics: MetricsRecorder | null = null
  /**
   * Read-only subscription facade handed to source/target contexts — exposes `subscribe`
   * only, never the Runner itself.
   */
  private readonly eventsFacade: RunEvents = {
    subscribe: (listener) => this.subscribeEvents(listener),
  }

  constructor(pipeline: Pipeline, globalContext: GlobalContext, options?: RunnerOptions) {
    this.pipeline = pipeline
    this.globalContext = applyEnvDefaults(globalContext, pipeline.envDefaults)
    this.options = options ?? {}
    for (const listener of this.options.events ?? []) this.eventListeners.add(listener)
    const mtRoot = join(globalContext.project.root, '.mt')
    this.store = new Store(mtRoot)
    this.cache = new Cache(mtRoot)
    this.stateMachine = new RunStateMachine()
    const every = getSetting<number>(globalContext.settings, 'runner', 'persist', 'every')
    this.persistEvery = typeof every === 'number' && every > 0 ? Math.floor(every) : 50
  }

  /**
   * Start executing the pipeline.
   */
  async start(): Promise<RunContext> {
    this.runId = this.options.runId ?? randomUUID()
    this.runLock = acquireRunLock({
      runId: this.runId,
      pipelineId: this.pipeline.id,
      projectRoot: this.globalContext.project.root,
      logger: this.logger(),
    })
    // Registered synchronously, before the first await: a sibling run of the same process
    // must already be live when another pipeline attaches its event subscription.
    openBusRun(this.runId)
    this.stateMachine.transition('running')

    const runContext = this.createRunContext()
    this.runContext = runContext
    await this.setupMetrics(this.runId)
    await this.persistState()
    await this.emitEvent('started')

    // Walk pipeline steps
    try {
      // The run context makes `emitEvent()` inside a step know its run id.
      await withRunContext(this.runId, () => this.executeSteps())
    } catch (error) {
      await this.failRun(error)
      throw error
    }

    // Mark done
    await this.markRunDone()

    return runContext
  }

  /**
   * Pause the runner.
   */
  async pause(): Promise<void> {
    if (this.stateMachine.canTransition('paused')) {
      this.stateMachine.transition('paused')
      await this.persistState()
      await this.emitEvent('paused')
    }
  }

  /**
   * Unpause a paused runner (in-memory, without reloading state).
   * Transitions paused → resumed → running so the executeSteps loop continues.
   */
  async unpause(): Promise<void> {
    if (this.stateMachine.current !== 'paused') return
    if (this.stateMachine.canTransition('resumed')) {
      this.stateMachine.transition('resumed')
    }
    if (this.stateMachine.canTransition('running')) {
      this.stateMachine.transition('running')
    }
    await this.persistState()
    await this.emitEvent('resumed')
  }

  /**
   * Resume execution from a saved state.
   */
  async resume(runId: string): Promise<RunContext> {
    // Load state
    const stateData = await this.store.readJson<RunStateData>('runs', runId, 'state.json')
    if (stateData.state === 'done') {
      throw new Error(`Run '${runId}' is already done; nothing to resume`)
    }
    if (stateData.pipelineId !== this.pipeline.id) {
      const recorded = stateData.pipelineFile ? ` (${stateData.pipelineFile})` : ''
      throw new Error(
        `pipelineId mismatch: run '${runId}' was started with pipeline '${stateData.pipelineId}' but resume was given '${this.pipeline.id}'. Use the pipeline file recorded in .mt/runs/${runId}/state.json${recorded}.`,
      )
    }
    this.runId = runId
    this.runLock = acquireRunLock({
      runId: this.runId,
      pipelineId: this.pipeline.id,
      projectRoot: this.globalContext.project.root,
      logger: this.logger(),
    })
    openBusRun(runId)
    this.stateMachine.reset(stateData.state)
    this.checkpoint = stateData.checkpoint

    const runContext = this.createRunContext()
    this.runContext = runContext
    await this.setupMetrics(runId)

    // Transition to resumed
    if (this.stateMachine.canTransition('resumed')) {
      this.stateMachine.transition('resumed')
    }
    if (this.stateMachine.canTransition('running')) {
      this.stateMachine.transition('running')
    }
    await this.emitEvent('resumed')

    // Find first non-done node and continue
    const resumeNode = findFirstNonDone(this.checkpoint)
    if (resumeNode) {
      try {
        await withRunContext(this.runId, () => this.executeSteps())
      } catch (error) {
        await this.failRun(error)
        throw error
      }
    }

    await this.markRunDone()

    return runContext
  }

  /**
   * Drive the machine to `done` and record it.
   *
   * A `pause` that arrives after the stream drained but before this call is unraveled
   * rather than honoured: `paused → done` is not a legal transition, so a run that has
   * actually finished must not be stranded in `paused` (and must still emit its `done`
   * event, or the SSE stream never terminates).
   */
  private async markRunDone(): Promise<void> {
    if (this.stateMachine.current === 'paused') {
      this.stateMachine.transition('resumed')
      this.stateMachine.transition('running')
    }
    this.stateMachine.transition('done')
    await this.persistState()
    await this.flushPersists()
    await this.closeMetrics()
    await this.emitEvent('done')
    // The run is over: channels it was emitting on close once every emitter run ended.
    if (this.runId) closeBusRun(this.runId)
    this.runLock?.release()
    this.runLock = null
  }

  /**
   * Execute pipeline steps by streaming envelopes through them.
   * Entry point of the run: builds the top-level stream and drains it.
   */
  private async executeSteps(): Promise<void> {
    const runContext = this.runContext
    if (!runContext) throw new Error('Run not started')

    const stream = await this.buildStream(this.pipelineWithDefaultTarget(), null, runContext)

    // Drain stream if we ended without a target
    if (stream) {
      await drainStream(stream)
    }
  }

  /**
   * The root pipeline with an explicit `void://` target when it has a source but no target.
   *
   * Only the root pipeline: a fork/subflow/batch child returns through its own path
   * (`batch://return`, the parent stream), so a target there would swallow the results.
   * The target is resolved at run time — `void://` is registered by `@mt/waypoint`, and a
   * core-only setup falls back to the built-in discard target.
   */
  private pipelineWithDefaultTarget(): Pipeline {
    const pipeline = this.pipeline
    const hasSource = pipeline.steps.some((step) => step.type === 'source')
    const hasTarget = pipeline.steps.some((step) => step.type === 'target')
    if (!hasSource || hasTarget) return pipeline
    const target = registry.hasTarget('void')
      ? registry.resolveTarget('void://')
      : createCoreVoidTarget()
    return {
      id: pipeline.id,
      retry: pipeline.retry,
      onError: pipeline.onError,
      steps: [...pipeline.steps, { type: 'target', config: { uri: 'void://', instance: target } }],
      interceptors: pipeline.interceptors,
      envDefaults: pipeline.envDefaults,
    }
  }

  /**
   * Build the envelope stream for a pipeline's steps.
   *
   * Recursive: `fork` and `subflow` call this again with the child pipeline, so nested
   * pipelines support every DSL op (source/target/batch/flatMap/tap/fork/subflow)
   * instead of a tool-only subset. The incoming `input` stream is the head of the chain;
   * `null` means the pipeline must supply its own data via a `source` step.
   */
  private async buildStream(
    pipeline: Pipeline,
    input: EnvelopeStream | null,
    runContext: RunContext,
    inheritedInterceptors: readonly PipelineInterceptor[] = [],
  ): Promise<EnvelopeStream | null> {
    let stream = input
    let hasSourceStep = false
    // Interceptors wrapping every tool invoke of this pipeline level: the pipeline's own
    // registrations win; without any (`undefined`), the parent's are inherited — so
    // fork/subflow children (and nested pipelines) wrap tool steps with the parent chain.
    const interceptors = pipeline.interceptors ?? inheritedInterceptors
    // Source position of this pipeline level, kept on its own checkpoint node: the root for
    // the top-level pipeline, the nested node for a fork/subflow child.
    const cursorNode = this.cursorNode(runContext)
    let sourceStart = 0
    let envelopesWritten = 0

    /**
     * Move the persisted cursor past the envelope the target just accepted. Sources are
     * asked for work ahead of the target (tool concurrency), so only a target write proves
     * an envelope finished — counting pulls instead would let a resume skip in-flight items.
     */
    const recordCursor = (): void => {
      cursorNode.cursor = sourceStart + ++envelopesWritten
    }

    for (const step of pipeline.steps) {
      // Pause if signaled
      while (this.stateMachine.current === 'paused') {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }

      if (this.stateMachine.current !== 'running') break

      const stepId = this.nextStepId(step)

      this.logger(stepId).debug(`Configuring pipeline stream for step: ${step.type} (${stepId})`)

      const upstream = stream

      // Set by a `filter` step so its drained stream can report counters on `step-done`.
      let stepStats: FilterStepStats | undefined

      switch (step.type) {
        case 'source': {
          hasSourceStep = true
          const rawUri = step.config.uri as string
          const uri = registry.expandAliases(rawUri, this.globalContext.settings)
          if (uri !== rawUri) this.logger(stepId).debug(`Resolved URI alias '${rawUri}' → '${uri}'`)
          const source =
            (step.config.instance as Source<unknown> | undefined) ?? registry.resolveSource(uri)
          const cursor = typeof cursorNode.cursor === 'number' ? cursorNode.cursor : undefined
          envelopesWritten = 0
          // The source logs through `ctx.run.logger` — bind it to this step so those
          // lines land in the step's log file next to the engine's own lines.
          const stepRun = this.stepRunContext(runContext, stepId)
          if (cursor !== undefined && source.resume) {
            this.logger(stepId).debug(`Resuming source '${uri}' from cursor ${cursor}`)
            sourceStart = cursor
            stream = normalizeStream(
              source.resume({ run: stepRun, events: this.eventsFacade }, cursor),
            )
          } else {
            if (cursor !== undefined) {
              this.logger(stepId).debug(
                `Source '${uri}' has no resume() — replaying it from the start`,
              )
            }
            // A replay from item 0 re-derives every position, so the old cursor is dropped.
            sourceStart = 0
            cursorNode.cursor = undefined
            stream = normalizeStream(source.start({ run: stepRun, events: this.eventsFacade }))
          }
          break
        }
        case 'tool': {
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Tool step requires a preceding stream or source step')
          }
          stream = this.runTool(step, stream, stepId, pipeline, runContext, interceptors)
          break
        }
        case 'target': {
          await this.writeTarget(step, stepId, stream, runContext, cursorNode, recordCursor)
          await this.emitEvent('step-done', stepId)
          this.schedulePersist()
          break
        }
        case 'batch': {
          const size = resolveBatchSize(step.config.size, runContext.global.env)
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Batch step requires a preceding stream or source step')
          }
          const nested = step.config.pipeline as Pipeline | undefined
          const grouped = groupStream(stream, size, step.config.slide === true)
          stream = nested
            ? this.batchScopeStream(nested, grouped, stepId, runContext, interceptors)
            : grouped
          break
        }
        case 'flatmap': {
          const fn = step.config.fn as (item: unknown) => Promise<unknown[]>
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('FlatMap step requires a preceding stream or source step')
          }
          const sourceStream = stream
          stream = (async function* () {
            for await (const env of sourceStream) {
              const items = await fn(env.item)
              yield* fanOut(env, items)
            }
          })()
          break
        }
        case 'split': {
          const splitter = step.config.splitter as Splitter<unknown>
          const subPipeline = step.config.pipeline as Pipeline | undefined
          if (!subPipeline) {
            throw new Error(
              `Step ${stepId}: split step requires a nested pipeline — use .subflow('<source>', pipeline)`,
            )
          }
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Split step requires a preceding stream or source step')
          }
          stream = this.splitSubflowStream(
            splitter,
            subPipeline,
            stream,
            stepId,
            runContext,
            interceptors,
          )
          break
        }
        case 'tap': {
          const fn = step.config.fn as (env: Envelope<unknown>) => void | Promise<void>
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Tap step requires a preceding stream or source step')
          }
          const sourceStream = stream
          stream = (async function* () {
            for await (const env of sourceStream) {
              await fn(env)
              yield env
            }
          })()
          break
        }
        case 'filter': {
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Filter step requires a preceding stream or source step')
          }
          stepStats = { filter: String(step.config.uri ?? ''), kept: 0, dropped: 0 }
          stream = this.filterStream(step, stream, stepId, pipeline, runContext, stepStats)
          break
        }
        case 'fork': {
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Fork step requires a preceding stream or source step')
          }
          stream =
            step.config.parallel === true && Array.isArray(step.config.pipelines)
              ? this.parallelForkStream(
                  step.config.pipelines as Pipeline[],
                  stream,
                  stepId,
                  runContext,
                  interceptors,
                )
              : this.forkStream(step, stream, stepId, runContext, interceptors)
          break
        }
        case 'subflow': {
          stream = await this.subflowStream(step, stream, stepId, runContext, interceptors)
          break
        }
        default:
          this.logger(stepId).warn(`Unsupported pipeline step type in stream: ${step.type}`)
      }

      // A stream-shaped step ends where its consumer stops pulling, so the boundary is
      // only observable on the stream itself — record it as the envelopes run out.
      if (stream && stream !== upstream) {
        stream = this.trackStep(stepId, stream, stepStats)
      }
    }

    return stream
  }

  /**
   * Batch scope — run the nested pipeline once per package, then continue the outer stream with
   * the ORIGINAL member envelopes (patched by whatever the child committed through
   * `batch://return`: group variable edits reach every member, a group payload array of the same
   * length zips back onto them by index, an explicit member commit wins). The package envelope is
   * the child's INPUT stream, so a child that starts with `.use(...)` needs no `.from()`;
   * `batch://group` / `batch://members` are the optional explicit views for multi-stage work.
   *
   * The scope state is in-memory only: after a crash the package is re-formed from the outer
   * source cursor and the nested pipeline runs again for it. Each package gets its own checkpoint
   * node like a fork.
   */
  private batchScopeStream(
    nested: Pipeline,
    grouped: EnvelopeStream,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const runner = this
    let groupIndex = 0

    return (async function* () {
      for await (const folded of grouped) {
        const nodeId = `${stepId}/batch-${groupIndex++}`
        const scope = createBatchScope(folded)
        const childContext: RunContext = {
          ...runner.enterNested(runContext, nodeId, nested.id),
          batchScope: scope,
        }
        try {
          const childStream = await runner.buildStream(
            nested,
            singleEnvelope(folded),
            childContext,
            interceptors,
          )
          if (childStream) await drainStream(childStream)
          if (scope.commits === 0) {
            runner
              .logger(nodeId)
              .warn(`Batch scope '${nested.id}' never wrote to batch://return - members unchanged`)
          }
          await runner.completeNested(nodeId)
        } catch (error) {
          runner.failNested(nodeId, error as Error)
          throw error
        }
        for (const member of scope.result()) yield member as Envelope<unknown>
      }
    })()
  }

  /**
   * Sequential fork — run the child pipeline per parent envelope and merge results back
   * into the parent stream. Each envelope gets its own checkpoint node.
   */
  private forkStream(
    step: PipelineStep,
    sourceStream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const subPipeline = step.config.pipeline as Pipeline
    const runner = this
    let forkIndex = 0

    return (async function* () {
      if (!sourceStream) return
      for await (const env of sourceStream) {
        const nodeId = `${stepId}/fork-${forkIndex++}`
        const childContext = runner.enterNested(runContext, nodeId, subPipeline.id)

        try {
          const childStream = await runner.buildStream(
            subPipeline,
            singleEnvelope(env),
            childContext,
            interceptors,
          )
          if (childStream) {
            for await (const out of childStream) {
              yield out
            }
          }
          await runner.completeNested(nodeId)
        } catch (error) {
          runner.failNested(nodeId, error as Error)
          throw error
        }
      }
    })()
  }

  /**
   * Split subflow — fan the parent stream out 1 → N through a registered splitter and run
   * the child pipeline synchronously as a side branch.
   *
   * For every parent envelope the splitter produces child envelopes; the child pipeline
   * consumes them completely before the parent envelope is yielded downstream UNCHANGED
   * (the split is a synchronous side branch — the parent's cardinality is preserved).
   * One nested child run spans the whole step, fed by a lockstep queue: a buffer target
   * inside the child therefore opens exactly once per stage (reset at stage start, append
   * per envelope), and a single checkpoint node (`<stepId>/split-branch`) covers the
   * branch, like a self-contained subflow. A child failure fails the run.
   */
  private splitSubflowStream(
    splitter: Splitter<unknown>,
    subPipeline: Pipeline,
    sourceStream: EnvelopeStream,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const runner = this
    const stepRun = this.stepRunContext(runContext, stepId)
    return (async function* () {
      const nodeId = `${stepId}/split-branch`
      const childContext = runner.enterNested(runContext, nodeId, subPipeline.id)
      const queue: Envelope<unknown>[] = []
      let producerDone = false
      let childError: { error: unknown } | null = null
      let wakeConsumer: (() => void) | null = null
      let wakeProducer: (() => void) | null = null

      // Accessor indirection: reading the failure through a function call stops TypeScript
      // from narrowing the closure-captured `childError` to `never`.
      const failure = (): { error: unknown } | null => childError
      const fail = (error: unknown): void => {
        childError = { error }
        wakeProducer = nudge(wakeProducer)
        wakeConsumer = nudge(wakeConsumer)
      }

      const wait = (register: (wake: () => void) => void): Promise<void> =>
        new Promise<void>((resolve) => register(() => resolve()))
      const nudge = (slot: (() => void) | null): (() => void) | null => {
        slot?.()
        return null
      }

      /**
       * The child pipeline's input: queued child envelopes in parent order until the
       * producer finishes (or the branch fails, which surfaces as a throw here).
       */
      async function* childInput(): EnvelopeStream {
        while (true) {
          const next = queue.shift()
          if (next) {
            if (queue.length === 0) wakeProducer = nudge(wakeProducer)
            yield next
            continue
          }
          const failed = failure()
          if (producerDone || failed) {
            if (failed) throw failed.error
            return
          }
          await wait((wake) => {
            wakeConsumer = wake
          })
        }
      }

      const pumping = (async () => {
        const childStream = await runner.buildStream(
          subPipeline,
          childInput(),
          childContext,
          interceptors,
        )
        if (childStream) await drainStream(childStream)
      })()
      pumping.catch((error: unknown) => {
        fail(error)
      })

      try {
        for await (const env of sourceStream) {
          const items = await splitter.split(env, { run: stepRun })
          for (const child of fanOut(env, items)) queue.push(child)
          wakeConsumer = nudge(wakeConsumer)
          // Lockstep: hold the parent envelope until the branch processed its children.
          while (queue.length > 0 && !failure()) {
            await wait((wake) => {
              wakeProducer = wake
            })
          }
          const failed = failure()
          if (failed) throw failed.error
          yield env
        }
        producerDone = true
        wakeConsumer = nudge(wakeConsumer)
        await pumping
        await runner.completeNested(nodeId)
      } catch (error) {
        producerDone = true
        // Record the failure (even if the branch already failed with the same error) so the
        // consumer's input stream stops instead of waiting forever.
        fail(error)
        runner.failNested(nodeId, error instanceof Error ? error : new Error(String(error)))
        throw error
      }
    })()
  }

  /**
   * Parallel fork — run every branch concurrently for each parent envelope.
   *
   * - Concurrency: branch tasks start together and each drains its own branch stream;
   *   `Promise.allSettled` waits for every branch before the parent continues or fails.
   * - Isolation: every branch receives its own deep-cloned envelope (payload and item
   *   variable relinked), so in-place mutations stay branch-local.
   * - Checkpoints: one nested node per parent/branch is created up front in declaration
   *   order (`<stepId>/fork-<parent>/branch-<branch>`), then marked done/failed after all
   *   branches settle.
   * - Merge: outputs are buffered per branch and emitted in declaration order (parent 0's
   *   branches, then parent 1's, ...), independent of branch completion timing.
   * - Errors: all branches are accounted for before the first rejection (declaration order)
   *   is rethrown, so a failed branch can never be silently swallowed.
   */
  private parallelForkStream(
    branches: readonly Pipeline[],
    sourceStream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const runner = this
    let parentIndex = 0

    return (async function* () {
      if (!sourceStream) return

      for await (const env of sourceStream) {
        const currentParentIndex = parentIndex++

        // Create all checkpoint nodes before any concurrent work starts. `enterNested`
        // mutates the shared checkpoint tree synchronously, so declaration order wins.
        const prepared = branches.map((branch, branchIndex) => {
          const nodeId = `${stepId}/fork-${currentParentIndex}/branch-${branchIndex}`
          return {
            branch,
            nodeId,
            childContext: runner.enterNested(runContext, nodeId, branch.id),
          }
        })

        const drainBranch = async (
          branch: (typeof prepared)[number],
        ): Promise<Envelope<unknown>[]> => {
          const isolatedEnvelope = cloneEnvelopeForFork(env)
          const outputs: Envelope<unknown>[] = []
          const childStream = await runner.buildStream(
            branch.branch,
            singleEnvelope(isolatedEnvelope),
            branch.childContext,
            interceptors,
          )
          if (childStream) {
            for await (const output of childStream) outputs.push(output)
          }
          return outputs
        }

        const settlements = await Promise.allSettled(prepared.map((branch) => drainBranch(branch)))

        // Mark every branch after all of them settled, then surface the first failure in
        // declaration order. Successful branch output is buffered, never partially merged.
        for (const [branchIndex, settlement] of settlements.entries()) {
          const branch = prepared[branchIndex]
          if (!branch) continue
          if (settlement.status === 'fulfilled') {
            await runner.completeNested(branch.nodeId)
          } else {
            runner.failNested(
              branch.nodeId,
              settlement.reason instanceof Error
                ? settlement.reason
                : new Error(String(settlement.reason)),
            )
          }
        }
        for (const settlement of settlements) {
          if (settlement.status === 'rejected') throw settlement.reason
        }

        for (const settlement of settlements) {
          if (settlement.status !== 'fulfilled') continue
          for (const output of settlement.value) yield output
        }
      }
    })()
  }

  /**
   * Subflow — run a child pipeline inside the parent's stream.
   *
   * A sub-pipeline that declares its own `source` is self-contained: it runs as a nested
   * orchestration step and leaves the parent stream untouched. A steps-only sub-pipeline
   * is an inline transform: its steps are spliced into the parent stream.
   */
  private async subflowStream(
    step: PipelineStep,
    upstream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): Promise<EnvelopeStream | null> {
    const subPipeline = step.config.pipeline as Pipeline
    const nodeId = `${stepId}/subflow`
    const selfContained = subPipeline.steps.some((s) => s.type === 'source')

    if (!selfContained) {
      const childContext = this.enterNested(runContext, nodeId, subPipeline.id)
      const childStream = await this.buildStream(subPipeline, upstream, childContext, interceptors)
      return this.trackNested(nodeId, childStream)
    }

    this.logger(stepId).debug(
      `Running self-contained sub-pipeline: ${subPipeline.id} (parent stream unchanged)`,
    )

    const runner = this
    return (async function* () {
      // Upstream first: the nested run happens once the preceding stream is consumed,
      // so side effects land in declaration order — not while the stream is being built.
      if (upstream) {
        for await (const env of upstream) {
          yield env
        }
      }

      const childContext = runner.enterNested(runContext, nodeId, subPipeline.id)
      try {
        const childStream = await runner.buildStream(subPipeline, null, childContext, interceptors)
        if (childStream) {
          await drainStream(childStream)
        }
        await runner.completeNested(nodeId)
      } catch (error) {
        runner.failNested(nodeId, error as Error)
        throw error
      }
    })()
  }

  /**
   * Execute a single tool envelope: cache lookup → retry → invoke → cache store → error policy.
   */
  private async runToolItem<I, O>(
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
   * Create the per-run metrics recorder. Disabled by `MT_METRICS=false`; the DB
   * path is `MT_METRICS_DB` or `<root>/.mt/metrics.db`. A failure to open the DB
   * is logged once by the factory and the run continues without metrics.
   */
  private async setupMetrics(runId: string): Promise<void> {
    const env: Record<string, string | undefined> = { ...this.globalContext.env, ...process.env }
    if (!metricsEnabled(env)) return
    const dbPath = env.MT_METRICS_DB ?? defaultMetricsDbPath(this.globalContext.project.root)
    this.metrics = await createMetricsRecorder({
      runId,
      pipelineId: this.pipeline.id,
      dbPath,
      logger: this.logger(),
    })
  }

  /**
   * Flush and close the metrics recorder. Never fails the run.
   */
  private async closeMetrics(): Promise<void> {
    const metrics = this.metrics
    this.metrics = null
    if (!metrics) return
    try {
      await metrics.close()
    } catch (error) {
      this.logger().warn(`Failed to flush metrics, run state is unaffected: ${error}`)
    }
  }

  /**
   * Record one tool-invocation metric event. No-op when metrics are disabled.
   * Cached invocations return before timing, so only real invokes are measured.
   */
  private recordToolMetric(
    runContext: RunContext,
    stepId: string,
    toolName: string,
    exchangeId: string,
    startedAt: Date,
    outcome: 'ok' | 'error',
    error?: unknown,
  ): void {
    if (!this.metrics) return
    const errorMessage =
      error === undefined ? undefined : error instanceof Error ? error.message : String(error)
    this.metrics.record({
      runId: runContext.runId,
      pipelineId: runContext.pipelineId,
      stepType: 'tool',
      stepName: stepId,
      toolName,
      exchangeId,
      startedAt: startedAt.toISOString(),
      durationMs: Date.now() - startedAt.getTime(),
      outcome,
      ...(errorMessage !== undefined ? { errorMessage } : {}),
    })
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
  private runTool(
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
      async (env) =>
        this.runToolItem(
          tool,
          env,
          stepId,
          stepRun,
          toolContext,
          retryPolicy,
          onError,
          interceptors,
          params,
        ),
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
  private filterStream(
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
      inline === undefined ? (ref?.kind === 'filter' ? ref : resolveFilter(uri)) : undefined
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
                { id: env.id, item: member, items, meta: env.meta, variables: env.variables },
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
          yield createExchange(kept, {
            id: env.id,
            meta: env.meta,
            variables: env.variables,
            items: kept,
          })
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
   */
  private async writeTarget(
    step: PipelineStep,
    stepId: string,
    stream: EnvelopeStream | null,
    runContext: RunContext,
    cursorNode: CheckpointNode,
    onEnvelopeWritten: () => void,
  ): Promise<void> {
    const rawUri = step.config.uri as string
    const uri = registry.expandAliases(rawUri, this.globalContext.settings)
    if (uri !== rawUri) this.logger(stepId).info(`Resolved URI alias '${rawUri}' → '${uri}'`)
    const target =
      (step.config.instance as Target<unknown> | undefined) ??
      (registry.resolveTarget(uri) as Target<unknown>)
    if (!stream) throw new Error('Target step requires a preceding stream or source step')

    const entry = {
      target,
      node: cursorNode,
      baseCursor: typeof cursorNode.cursor === 'number' ? cursorNode.cursor : 0,
      stepId,
    }
    this.openTargets.push(entry)
    // The target logs through `ctx.run.logger` — bind it to this step so those lines
    // land in the step's log file next to the engine's own lines.
    const stepRun = this.stepRunContext(runContext, stepId)
    const resumeCursor = typeof cursorNode.cursor === 'number' ? cursorNode.cursor : undefined
    await target.open({
      run: stepRun,
      events: this.eventsFacade,
      ...(resumeCursor === undefined ? {} : { resumeCursor }),
    })
    try {
      for await (const env of stream) {
        await target.write(env, { run: stepRun, events: this.eventsFacade })
        onEnvelopeWritten()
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
      const idx = this.openTargets.indexOf(entry)
      if (idx >= 0) this.openTargets.splice(idx, 1)
    }

    // Check for auto-commit on close: stage only the target's output path,
    // never the whole project (T169 — `git add -A` swept WIP edits and
    // untracked secrets like `.env` into the commit).
    const parsed = registry.parse(uri)
    if (parsed.query.commit === 'on-close') {
      const outputPath = this.targetOutputPath(parsed)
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
   * Output path of a target URI as a git pathspec relative to the project root.
   * Mirrors `resolveWaypointPath` in @mt/waypoint (core cannot import it):
   * raw URI path, with `waypoint.<scheme>.defaultFolder` prepended for bare filenames.
   * Directory targets (md/chapter-output) naturally match recursively as pathspecs.
   */
  private targetOutputPath(parsed: ParsedUri): string {
    const rawPath = parsed.path || parsed.host
    const defaultFolder = getSetting<string>(
      this.globalContext.settings,
      'waypoint',
      parsed.scheme,
      'defaultFolder',
    )
    if (!defaultFolder) return rawPath
    if (rawPath.includes('/') || rawPath.includes('\\')) return rawPath
    if (rawPath.includes('*') || rawPath.includes('?') || rawPath.includes('[')) return rawPath
    if (rawPath.length > 0 && rawPath[0] === '/') return rawPath
    return join(defaultFolder, rawPath)
  }

  /**
   * Checkpoint node carrying this pipeline level's source cursor — the nested node of a
   * fork/subflow child, the root for the top-level pipeline.
   */
  private cursorNode(runContext: RunContext): CheckpointNode {
    return findNode(this.checkpoint, runContext.checkpoint.stepId) ?? this.checkpoint
  }

  /**
   * Register a nested checkpoint node and derive its run context (extended path, own logger).
   */
  private enterNested(runContext: RunContext, nodeId: string, pipelineId: string): RunContext {
    const node = createRootCheckpoint(nodeId)
    addChild(this.checkpoint, node)
    markInProgress(node)

    return {
      ...runContext,
      pipelineId,
      checkpoint: {
        stepId: nodeId,
        depth: runContext.checkpoint.depth + 1,
        path: [...runContext.checkpoint.path, nodeId],
      },
      logger: this.logger(nodeId),
    }
  }

  /**
   * Mark a nested node done once its stream is exhausted.
   */
  private async completeNested(nodeId: string): Promise<void> {
    const node = findNode(this.checkpoint, nodeId)
    if (node) markDone(node)
    await this.emitEvent('step-done', nodeId)
    this.schedulePersist()
  }

  /**
   * Mark a nested node failed when its stream throws.
   */
  private failNested(nodeId: string, error: Error): void {
    const node = findNode(this.checkpoint, nodeId)
    if (node) markFailed(node, error.message)
  }

  /**
   * Pass a nested stream through, marking its checkpoint node done/failed as it completes.
   */
  private async *trackNested(
    nodeId: string,
    stream: EnvelopeStream | null,
  ): AsyncGenerator<Envelope<unknown>> {
    if (!stream) {
      await this.completeNested(nodeId)
      return
    }
    try {
      for await (const env of stream) {
        yield env
      }
      await this.completeNested(nodeId)
    } catch (error) {
      this.failNested(nodeId, error as Error)
      throw error
    }
  }

  /**
   * Generate a unique, filesystem-safe step id for logging and checkpointing.
   */
  private nextStepId(step: PipelineStep): string {
    const name = (step.config.name as string | undefined) ?? step.type
    return `${step.type}-${name}-${++this.stepSeq}`
  }

  /**
   * Append one line to `.mt/runs/<runId>/events.jsonl` — the append-only event log the
   * backend tails for SSE (UC015/UC029). Called after the matching state.json write, so a
   * reader never sees an event that runs ahead of the persisted state.
   *
   * The same event goes to the process-wide bus, so an `events://` subscriber can watch the
   * lifecycle of every run of the process. Lifecycle events never register the publishing
   * run as an emitter of their channel.
   */
  private async emitEvent(
    type: RunEventType,
    stepId?: string,
    error?: string,
    stats?: FilterStepStats,
  ): Promise<void> {
    if (!this.runId) return
    const event: RunEvent = { type, ts: new Date().toISOString(), runId: this.runId }
    if (stepId) event.stepId = stepId
    if (error) event.error = error
    if (stats) event.stats = { ...stats }
    await this.store.append(`${JSON.stringify(event)}\n`, 'runs', this.runId, 'events.jsonl')
    this.publishEvent(event)
    publishBusEvent(event)
  }

  /**
   * Notify in-process listeners, fire-and-forget: called only after the event line hit the
   * file, and never awaited, so listener latency cannot stall the state machine. Listener
   * failures (throws and rejections alike) are logged via the run logger and swallowed.
   */
  private publishEvent(event: RunEvent): void {
    for (const listener of this.eventListeners) {
      try {
        const result = listener(event)
        if (result instanceof Promise) {
          result.catch((error: unknown) => this.logEventListenerError(event, error))
        }
      } catch (error) {
        this.logEventListenerError(event, error)
      }
    }
  }

  private logEventListenerError(event: RunEvent, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    const logger = this.runContext?.logger ?? this.logger()
    logger.warn('run event listener failed', {
      eventType: event.type,
      stepId: event.stepId,
      error: message,
    })
  }

  /**
   * Pass a step's stream through unchanged, recording a `step-done` event once it runs dry.
   * The event is skipped when the consumer abandons the stream early (a throw upstream),
   * so a step never reports completion it did not reach.
   */
  private trackStep(
    stepId: string,
    stream: EnvelopeStream,
    stats?: FilterStepStats,
  ): EnvelopeStream {
    const runner = this
    return (async function* () {
      for await (const env of stream) {
        yield env
      }
      await runner.emitEvent('step-done', stepId, undefined, stats)
      // No persist here: intermediate streams drain inside the target's write loop,
      // before the target closes — a persist at this point would clamp the cursor
      // to not-yet-committed output. The target step's step-done persist covers it.
    })()
  }

  /**
   * Record a run-level failure: mark the root checkpoint and transition to `failed`,
   * so a run that throws never lands as `done` (or a stale `running`).
   */
  private async failRun(error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    markFailed(this.checkpoint, message)
    if (this.stateMachine.canTransition('failed')) {
      this.stateMachine.transition('failed')
    }
    try {
      await this.persistState()
      await this.emitEvent('failed', undefined, message)
    } catch (persistError) {
      // A storage failure must not mask the error that actually failed the run.
      console.error(formatLogLine('error', `Failed to persist failed run state: ${persistError}`))
    }
    await this.closeMetrics()
    // A failed run is over as well — its channels close like a finished run's.
    if (this.runId) closeBusRun(this.runId)
    this.runLock?.release()
    this.runLock = null
  }

  /**
   * Persist the current run state to disk.
   *
   * The snapshot is queued behind every earlier persist, so writes reach the disk
   * in call order and never overlap. Without the queue an in-flight `running`
   * snapshot could land on top of the terminal `done`/`failed` one and make a
   * finished run observable as still running.
   */
  private persistState(): Promise<void> {
    const state = this.stateMachine.current
    const write = this.persistChain.then(() => this.writeState(state))
    // The queue must survive a failed write — the next persist still has to run.
    this.persistChain = write.then(
      () => undefined,
      () => undefined,
    )
    return write
  }

  /**
   * Write one state snapshot to disk. Runs on the persist chain, one at a time.
   */
  private async writeState(state: RunState): Promise<void> {
    if (!this.runId) return

    await this.clampCursorsToCommitted()

    const stateData: RunStateData = {
      runId: this.runId,
      pipelineId: this.pipeline.id,
      pipelineFile: this.options.pipelineFile,
      pipelineName: this.options.pipelineName,
      state,
      startedAt: this.runContext?.startedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      checkpoint: serializeTree(this.checkpoint),
      contextRef: `runs/${this.runId}/context.json`,
    }

    await this.store.ensureDir('runs', this.runId)
    await this.store.ensureDir('runs', this.runId, 'artifacts')
    await this.store.writeJson(stateData, 'runs', this.runId, 'state.json')
    await this.store.writeJson(this.runContext ?? {}, 'runs', this.runId, 'context.json')
  }

  /**
   * Clamp every tracked source cursor to the output its target has durably committed
   * (UC015/UC016): a persisted cursor ahead of durable target output would make a
   * crash resume skip items whose output never reached disk. Append-style targets
   * checkpoint each flushed write and align their staging to `resumeCursor` on
   * resume; targets that only publish on `close()` omit `checkpoint()`, so their
   * cursors stay at the value they had when the target opened and resume replays.
   */
  private async clampCursorsToCommitted(): Promise<void> {
    const runContext = this.runContext
    if (!runContext) return
    for (const { target, node, baseCursor, stepId } of this.openTargets) {
      let committed = 0
      try {
        committed =
          (await target.checkpoint?.({
            run: this.stepRunContext(runContext, stepId),
            events: this.eventsFacade,
          })) ?? 0
      } catch (error) {
        this.logger().warn(`Target checkpoint() failed, cursor not advanced: ${error}`)
        committed = 0
      }
      const safe = baseCursor + Math.max(0, committed)
      if (typeof node.cursor === 'number' && node.cursor > safe) node.cursor = safe
    }
  }

  /**
   * Schedule a mid-run persist: a single in-flight `persistState()` at a time, with a
   * dirty flag so a persist triggered while one is running is re-executed afterwards.
   * Snapshots are written on the ordered persist chain, so an older snapshot can
   * never overwrite a newer one.
   */
  private schedulePersist(): void {
    this.persistDirty = true
    if (this.persistInFlight) return
    this.persistInFlight = this.drainPersists()
  }

  private async drainPersists(): Promise<void> {
    try {
      while (this.persistDirty) {
        this.persistDirty = false
        await this.persistState()
      }
    } catch (error) {
      // Mid-run persistence is an optimisation over crash recovery — it must not fail the run.
      this.logger().warn(`Mid-run persist failed: ${error}`)
    } finally {
      this.persistInFlight = null
    }
  }

  /**
   * Wait for any in-flight scheduled persist to finish, then drain one final
   * time if another schedule arrived during it. This prevents a fire-and-forget
   * mid-run snapshot from overwriting the terminal `done`/`failed` state.
   */
  private async flushPersists(): Promise<void> {
    if (this.persistInFlight) {
      await this.persistInFlight
    }
    if (this.persistDirty) {
      this.persistDirty = false
      try {
        await this.persistState()
      } catch (error) {
        // Terminal flush is best-effort: a storage failure must not mask run completion.
        this.logger().warn(`Final persist flush failed: ${error}`)
      }
    }
  }

  /**
   * Create a run context for this execution.
   *
   * Its logger is run-scoped: run-level lines (event-listener failures, persist
   * warnings) reach the console only. Steps get their own copy from
   * {@link stepRunContext}, whose logger persists to that step's log file.
   */
  private createRunContext(): RunContext {
    const runId = this.runId ?? randomUUID()
    return {
      runId,
      pipelineId: this.pipeline.id,
      startedAt: new Date().toISOString(),
      global: this.globalContext,
      checkpoint: {
        stepId: this.checkpoint.stepId,
        depth: 0,
        path: [this.checkpoint.stepId],
      },
      logger: this.logger(),
      artifactsDir: join(this.globalContext.project.root, '.mt', 'runs', runId, 'artifacts'),
    }
  }

  /**
   * Write a log entry to the per-step log file.
   */
  private async logStep(
    stepId: string,
    level: string,
    message: string,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    if (!this.runId) return
    const line = `${formatLogLine(level, message, meta)}\n`
    // Nested checkpoint ids carry path separators — keep log file names flat.
    const file = `${stepId.replace(/[^a-zA-Z0-9._-]/g, '_')}.log`
    await this.store.ensureDir('runs', this.runId, 'logs')
    await this.store.append(line, 'runs', this.runId, 'logs', file)
  }

  /**
   * Write a log line to the per-step log file, fire-and-forget.
   *
   * The log file is best-effort: a failed write (ENOSPC, EACCES, a run dir removed
   * mid-run) is swallowed here, so it can never surface as an unhandled rejection
   * and kill the process. The console copy of the message is unaffected.
   */
  private writeLog(
    stepId: string,
    level: string,
    message: string,
    meta?: Record<string, unknown>,
  ): void {
    void this.logStep(stepId, level, message, meta).catch((error: unknown) => {
      if (process.env.MT_DEBUG) {
        console.debug(formatLogLine('debug', `Failed to write run log: ${error}`))
      }
    })
  }

  /**
   * Run context scoped to one step.
   *
   * Attribution rule: `ctx.run.logger` lines belong to the step that produced
   * them — a tool, source or target logs into its own step log file
   * (`runs/<id>/logs/<step>.log`), next to the engine's lines for that step,
   * instead of only reaching the console. Everything else (run id, checkpoint,
   * globals, artifacts dir) stays the shared run context, so a step sees one
   * run, not a copy of it.
   */
  private stepRunContext(runContext: RunContext, stepId: string): RunContext {
    return { ...runContext, logger: this.logger(stepId) }
  }

  /**
   * Get or create the logger.
   */
  private logger(stepId?: string): Logger {
    // Default console logger
    return {
      info: (message: string, meta?: Record<string, unknown>) => {
        console.log(formatLogLine('info', message, meta))
        if (stepId) this.writeLog(stepId, 'info', message, meta)
      },
      warn: (message: string, meta?: Record<string, unknown>) => {
        console.warn(formatLogLine('warn', message, meta))
        if (stepId) this.writeLog(stepId, 'warn', message, meta)
      },
      error: (message: string, meta?: Record<string, unknown>) => {
        console.error(formatLogLine('error', message, meta))
        if (stepId) this.writeLog(stepId, 'error', message, meta)
      },
      debug: (message: string, meta?: Record<string, unknown>) => {
        if (process.env.MT_DEBUG) {
          console.debug(formatLogLine('debug', message, meta))
        }
        if (stepId) this.writeLog(stepId, 'debug', message, meta)
      },
    }
  }

  /**
   * Subscribe to run lifecycle events (in-process). Returns an unsubscribe function.
   * Listener errors are logged and never affect the run.
   */
  subscribeEvents(listener: RunEventListener): () => void {
    this.eventListeners.add(listener)
    return () => {
      this.eventListeners.delete(listener)
    }
  }

  /**
   * Get the current run ID.
   */
  getRunId(): string | null {
    return this.runId
  }
}

// Use-case annotations — metadata only, no runtime behavior.
annotate(
  Runner.prototype.start,
  useCase('UC005', {
    name: 'Run a pipeline (foreground)',
    description: 'Execute a pipeline from the CLI with live logs, writing artifacts and run state.',
  }),
)
annotate(
  Runner.prototype.resume,
  useCase('UC006', {
    name: 'Resume a paused/failed run',
    description:
      'Continue a run from the last completed checkpoint by walking the checkpoint tree.',
  }),
)
annotate(
  Runner.prototype.pause,
  useCase('UC007', {
    name: 'Pause a running run',
    description: 'Stop a run gracefully at the next step boundary and persist its state.',
  }),
)
annotate(
  Runner.prototype.unpause,
  useCase('UC031', {
    name: 'Pause/resume a run from the UI',
    description: 'Expose in-memory pause and unpause transitions for the admin UI/backend.',
  }),
)

const runnerPrivate = Runner.prototype as unknown as {
  batchScopeStream: object
  forkStream: object
  runToolItem: object
  tryCacheGet: object
  writeTarget: object
}
annotate(
  runnerPrivate.batchScopeStream,
  useCase('UC013', {
    name: 'Batch items (Item[])',
    description: 'Group envelopes so tools receive items[] for window operations.',
  }),
)
annotate(
  runnerPrivate.forkStream,
  useCase('UC014', {
    name: 'Fork into a nested pipeline',
    description: 'Run a sub-pipeline in a child Runner with a nested checkpoint subtree.',
  }),
)
annotate(
  runnerPrivate.runToolItem,
  useCase('UC017', {
    name: 'Retry a failing step',
    description: 'Re-attempt a failing tool item under the configured retry policy.',
  }),
)
annotate(
  runnerPrivate.tryCacheGet,
  useCase('UC020', {
    name: 'Cache tool outputs',
    description: 'Look up cached output by content hash before invoking a cacheable tool.',
  }),
)
annotate(
  runnerPrivate.writeTarget,
  useCase('UC022', {
    name: 'Write to a Target',
    description: 'Persist processed envelopes to the pipeline target.',
  }),
)
