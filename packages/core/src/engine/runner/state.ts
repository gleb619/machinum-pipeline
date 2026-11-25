import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { publishBusEvent } from '../../event-bus.js'
import { formatJsonLogLine, formatLogLine } from '../../logging.js'
import {
  type MetricsRecorder,
  createMetricsRecorder,
  defaultMetricsDbPath,
  metricsEnabled,
} from '../../metrics.js'
import { getSetting } from '../../settings.js'
import { Store } from '../../store.js'
import type {
  CheckpointNode,
  DebugSnapshot,
  Envelope,
  Exchange,
  FilterStepStats,
  GlobalContext,
  Logger,
  ParsedUri,
  Pipeline,
  PipelineInterceptor,
  RunContext,
  RunEvent,
  RunEventListener,
  RunEventType,
  RunEvents,
  RunState,
  RunStateData,
  RunnerOptions,
  Target,
} from '../../types.js'
import { Cache } from '../cache.js'
import {
  addChild,
  createRootCheckpoint,
  findNode,
  markDone,
  markFailed,
  markInProgress,
  serializeTree,
} from '../checkpoint.js'
import type { RunLockHandle } from '../run-lock.js'
import { RunStateMachine } from '../state-machine.js'
import { applyEnvDefaults } from './streams-helpers.js'
import type { EnvelopeStream } from './types.js'

/** One tracked open target, with the cursor state a durable commit may clamp. */
interface OpenTarget {
  target: Target<unknown>
  node: CheckpointNode
  baseCursor: number
  stepId: string
}

/**
 * Runner state and shared engine plumbing: run state machine, persistence, metrics, events,
 * logging and checkpoint-tree bookkeeping. Stream building and step execution live in the
 * derived classes (`streams.ts`, `nested.ts`, `tools.ts`, `lifecycle.ts`).
 */
export abstract class RunnerState {
  protected readonly pipeline: Pipeline
  protected readonly globalContext: GlobalContext
  protected readonly store: Store
  protected readonly stateMachine: RunStateMachine
  protected readonly cache: Cache
  protected runId: string | null = null
  protected runContext: RunContext | null = null
  protected checkpoint = createRootCheckpoint('root')
  protected stepSeq = 0
  protected readonly options: RunnerOptions
  protected readonly eventListeners = new Set<RunEventListener>()
  /**
   * Open targets tracked for durable-cursor clamping: the target plus the checkpoint
   * node of its pipeline level and that node's cursor value when the target opened
   * (envelopes written before this session are already covered by prior commits).
   */
  protected readonly openTargets: OpenTarget[] = []
  /** Single in-flight mid-run persist; re-armed by the dirty flag while writes continue. */
  protected persistInFlight: Promise<void> | null = null
  protected persistDirty = false
  /**
   * Ordered write chain for `state.json`/`context.json` snapshots. Every persist
   * is queued here, so snapshots reach the disk in call order and never overlap.
   */
  protected persistChain: Promise<void> = Promise.resolve()
  protected writesSincePersist = 0
  /** Target writes between mid-run persists — `runner.persist.every` in mt.json, default 50. */
  protected readonly persistEvery: number
  /** Active run lock handle, released on terminal states (done/failed). */
  protected runLock: RunLockHandle | null = null
  /**
   * Replay-to-step: set once the selected step finished. Suppresses run completion so the
   * run stays `paused` and resumable instead of being finalized as `done`.
   */
  protected debugStopReached = false
  /** Per-run metrics recorder; `null` when disabled (`MT_METRICS=false`) or the DB failed to open. */
  protected metrics: MetricsRecorder | null = null
  /**
   * Read-only subscription facade handed to source/target contexts — exposes `subscribe`
   * only, never the Runner itself.
   */
  protected readonly eventsFacade: RunEvents = {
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
   * Create the per-run metrics recorder. Disabled by `MT_METRICS=false`; the DB
   * path is `MT_METRICS_DB` or `<root>/.mt/metrics.db`. A failure to open the DB
   * is logged once by the factory and the run continues without metrics.
   */
  protected async setupMetrics(runId: string): Promise<void> {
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
  protected async closeMetrics(): Promise<void> {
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
  protected recordToolMetric(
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
   * Persist the current run state to disk.
   *
   * The snapshot is queued behind every earlier persist, so writes reach the disk
   * in call order and never overlap. Without the queue an in-flight `running`
   * snapshot could land on top of the terminal `done`/`failed` one and make a
   * finished run observable as still running.
   */
  protected persistState(): Promise<void> {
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
  protected schedulePersist(): void {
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
  protected async flushPersists(): Promise<void> {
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
   * Build the around interceptor that stops the run after the selected step.
   *
   * The interceptor snapshots the exchange returned by `next(ex)` (the tool output), writes
   * `.mt/runs/<runId>/debug.json`, then transitions the run to `paused` through the normal
   * pause machinery. It never throws: a debug-write or pause failure is logged and the run
   * still stops, so a replay problem can not fail the pipeline.
   */
  protected debugInterceptor(stepIndex: number): PipelineInterceptor {
    const runner = this
    return {
      kind: 'around',
      fn: async (ex, _ctx, next) => {
        const output = await next(ex)
        if (!runner.debugStopReached) {
          // Claim the stop synchronously so concurrent envelopes do not double-record.
          runner.debugStopReached = true
          await runner.recordDebugSnapshot(stepIndex, output)
          await runner.pauseForDebug()
        }
        return output
      },
    }
  }

  /**
   * Persist the exchange that just left the selected step. A write failure is a warning,
   * never a run failure.
   */
  private async recordDebugSnapshot(
    stepIndex: number,
    exchange: Exchange<unknown>,
  ): Promise<void> {
    if (!this.runId) return
    const snapshot: DebugSnapshot = {
      runId: this.runId,
      pipelineId: this.pipeline.id,
      stepIndex,
      exchange: {
        id: exchange.id,
        item: exchange.item,
        meta: exchange.meta,
        variables: exchange.variables,
      },
      at: new Date().toISOString(),
    }
    try {
      await this.store.ensureDir('runs', this.runId)
      await this.store.writeJson(snapshot, 'runs', this.runId, 'debug.json')
    } catch (error) {
      this.logger().warn(`Failed to write debug snapshot, run continues: ${error}`)
    }
  }

  /**
   * Transition to `paused` from the replay-to-step interceptor using the same persistence
   * and event path as `Runner.pause()`. Never throws into the stream.
   */
  protected async pauseForDebug(): Promise<void> {
    try {
      if (!this.stateMachine.canTransition('paused')) return
      this.stateMachine.transition('paused')
      await this.persistState()
      await this.emitEvent('paused')
    } catch (error) {
      this.logger().warn(`Failed to pause after the selected step: ${error}`)
    }
  }

  /**
   * Stop the stream right after the selected step: once the interceptor claimed the stop,
   * no further envelope may reach downstream steps or continue pulling the source.
   */
  protected haltAfterDebug(stream: EnvelopeStream): EnvelopeStream {
    const runner = this
    return (async function* () {
      for await (const env of stream) {
        if (runner.debugStopReached) return
        yield env
      }
    })()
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
  protected async emitEvent(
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
   * Checkpoint node carrying this pipeline level's source cursor — the nested node of a
   * fork/subflow child, the root for the top-level pipeline.
   */
  protected cursorNode(runContext: RunContext): CheckpointNode {
    return findNode(this.checkpoint, runContext.checkpoint.stepId) ?? this.checkpoint
  }

  /**
   * Register a nested checkpoint node and derive its run context (extended path, own logger).
   */
  protected enterNested(runContext: RunContext, nodeId: string, pipelineId: string): RunContext {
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
  protected async completeNested(nodeId: string): Promise<void> {
    const node = findNode(this.checkpoint, nodeId)
    if (node) markDone(node)
    await this.emitEvent('step-done', nodeId)
    this.schedulePersist()
  }

  /**
   * Mark a nested node failed when its stream throws.
   */
  protected failNested(nodeId: string, error: Error): void {
    const node = findNode(this.checkpoint, nodeId)
    if (node) markFailed(node, error.message)
  }

  /**
   * Pass a nested stream through, marking its checkpoint node done/failed as it completes.
   */
  protected async *trackNested(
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
  protected nextStepId(step: Pipeline['steps'][number]): string {
    const name = (step.config.name as string | undefined) ?? step.type
    return `${step.type}-${name}-${++this.stepSeq}`
  }

  /**
   * Output path of a target URI as a git pathspec relative to the project root.
   * Mirrors `resolveWaypointPath` in @mt/waypoint (core cannot import it):
   * raw URI path, with `waypoint.<scheme>.defaultFolder` prepended for bare filenames.
   * Directory targets (md/chapter-output) naturally match recursively as pathspecs.
   */
  protected targetOutputPath(parsed: ParsedUri): string {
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
   * Create a run context for this execution.
   *
   * Its logger is run-scoped: run-level lines (event-listener failures, persist
   * warnings) reach the console only. Steps get their own copy from
   * {@link stepRunContext}, whose logger persists to that step's log file.
   */
  protected createRunContext(): RunContext {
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
    const line = `${this.formatLine(level, message, meta)}\n`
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
        console.debug(this.formatLine('debug', `Failed to write run log: ${error}`))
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
  protected stepRunContext(runContext: RunContext, stepId: string): RunContext {
    return { ...runContext, logger: this.logger(stepId) }
  }

  /** Format one engine line for both the console and the per-step log file. */
  private formatLine(level: string, message: string, meta?: Record<string, unknown>): string {
    return this.options.logFormat === 'json'
      ? formatJsonLogLine(level, message, meta)
      : formatLogLine(level, message, meta)
  }

  /**
   * Get or create the logger.
   */
  protected logger(stepId?: string): Logger {
    // Default console logger
    return {
      info: (message: string, meta?: Record<string, unknown>) => {
        console.log(this.formatLine('info', message, meta))
        if (stepId) this.writeLog(stepId, 'info', message, meta)
      },
      warn: (message: string, meta?: Record<string, unknown>) => {
        console.warn(this.formatLine('warn', message, meta))
        if (stepId) this.writeLog(stepId, 'warn', message, meta)
      },
      error: (message: string, meta?: Record<string, unknown>) => {
        console.error(this.formatLine('error', message, meta))
        if (stepId) this.writeLog(stepId, 'error', message, meta)
      },
      debug: (message: string, meta?: Record<string, unknown>) => {
        if (process.env.MT_DEBUG) {
          console.debug(this.formatLine('debug', message, meta))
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
