import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { STEP_CHECKPOINT_TYPES } from '../../constants.js'
import { publishBusEvent } from '../../event-bus.js'
import {
  type MetricsRecorder,
  createMetricsRecorder,
  defaultMetricsDbPath,
  metricsEnabled,
  metricsSinksFromSettings,
} from '../../metrics.js'
import { getSetting } from '../../settings.js'
import { Store } from '../../store.js'
import type {
  CheckpointNode,
  Envelope,
  FilterStepStats,
  GlobalContext,
  Logger,
  ParsedUri,
  Pipeline,
  RunContext,
  RunEvent,
  RunEventListener,
  RunEventType,
  RunEvents,
  RunState,
  RunStateData,
  RunnerOptions,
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
import { createRunnerLogger, formatRunnerLine } from './logging.js'
import { persistedRunContext } from './persisted-context.js'
import { applyEnvDefaults } from './streams-helpers.js'
import type { EnvelopeStream, OpenTarget } from './types.js'

/** Step kinds that get their own flat checkpoint child (the nesting steps own nested nodes). */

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
  /**
   * Replay-to-step: set once the selected step finished. Suppresses run completion so the
   * run stays `paused` and resumable instead of being finalized as `done`; every later step
   * stays unstarted.
   */
  protected debugStopReached = false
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
  /** Nested completions since the last snapshot — coalesces one tree write per envelope. */
  protected completionsSincePersist = 0
  /** Target writes between mid-run persists — `runner.persist.every` in mt.json, default 50. */
  protected readonly persistEvery: number
  /** Active run lock handle, released on terminal states (done/failed). */
  protected runLock: RunLockHandle | null = null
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
      projectRoot: this.globalContext.project.root,
      env,
      sinks: metricsSinksFromSettings(this.globalContext.settings),
    })
    // Tools reach the same recorder through their RunContext (for wrap() stages).
    if (this.runContext && this.metrics) this.runContext.metrics = this.metrics
  }

  /**
   * Flush and close the metrics recorder. Never fails the run.
   */
  protected async closeMetrics(): Promise<void> {
    const metrics = this.metrics
    this.metrics = null
    if (!metrics) return
    this.logStageUsage(metrics)
    try {
      await metrics.close()
    } catch (error) {
      this.logger().warn(`Failed to flush metrics, run state is unaffected: ${error}`)
    }
  }

  /** Print the per-stage LLM request rollup as one line, so free-tier usage is one line away. */
  private logStageUsage(metrics: MetricsRecorder): void {
    const usage = metrics.usageByStage?.() ?? []
    if (usage.length === 0) return
    const stages = usage
      .map(
        (stage) =>
          `${stage.stagePath.join('/')} calls=${stage.llmCalls} cacheHits=${stage.llmCacheHits}`,
      )
      .join('; ')
    this.logger().info(`llm requests by stage ${stages}`)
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
    // This snapshot covers every completion so far: the next nested flush starts a fresh budget.
    this.completionsSincePersist = 0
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
      ...(this.options.family === undefined ? {} : { family: this.options.family }),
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
    await this.store.writeJson(
      this.runContext ? persistedRunContext(this.runContext) : {},
      'runs',
      this.runId,
      'context.json',
    )
  }

  /**
   * Clamp every tracked source cursor to the output its target has durably committed
   * (UC015/UC016): a persisted cursor ahead of durable target output would make a
   * crash resume skip items whose output never reached disk. The cursor counts SOURCE
   * ITEMS, so the committed write count is mapped through each write's source span —
   * a fan-out's outputs must all commit before their item counts as done. Append-style
   * targets checkpoint each flushed write and align their staging to `resumeCursor` on
   * resume; targets that only publish on `close()` omit `checkpoint()`, so their
   * cursors stay at the value they had when the target opened and resume replays.
   */
  private async clampCursorsToCommitted(): Promise<void> {
    const runContext = this.runContext
    if (!runContext) return
    for (const entry of this.openTargets) {
      let committed = 0
      try {
        committed =
          (await entry.target.checkpoint?.({
            run: this.stepRunContext(runContext, entry.stepId),
            events: this.eventsFacade,
          })) ?? 0
      } catch (error) {
        this.logger().warn(`Target checkpoint() failed, cursor not advanced: ${error}`)
        committed = 0
      }
      entry.node.cursorWrites = entry.baseWrites + committed
      const safe = entry.sourceStart + this.committedSourceItems(entry, committed)
      if (typeof entry.node.cursor === 'number' && entry.node.cursor > safe) {
        entry.node.cursor = safe
      }
    }
  }

  /**
   * Source items fully committed among the target's first `committed` writes.
   *
   * Writes are in source order, so the first uncommitted output's `from` is the frontier: every
   * item before it is complete, the item at it may still have output in flight. When all pulled
   * outputs are committed, the frontier is the highest item a written envelope completed (or,
   * without completion markers, the highest item an envelope covered). Committed spans are
   * dropped: no later write can refer back to them.
   */
  private committedSourceItems(entry: OpenTarget, committed: number): number {
    const written = Math.max(0, Math.floor(committed) - entry.trimmed)
    const committedEnd = Math.min(written, entry.spans.length)
    const next = entry.spans[written]
    let frontier = 0
    if (next) {
      frontier = next.from
    } else {
      // Every committed envelope is tagged nowhere near this write, or the whole prefix is
      // committed: fall back to what the committed spans themselves prove.
      for (let index = 0; index < committedEnd; index++) {
        const span = entry.spans[index]
        if (!span) continue
        frontier = Math.max(frontier, span.from)
        if (span.through !== null) frontier = Math.max(frontier, span.through + 1)
      }
    }
    if (committedEnd > 0) {
      entry.spans.splice(0, committedEnd)
      entry.trimmed += committedEnd
    }
    return frontier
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
   * Flush unpersisted target output at a step boundary. A boundary with no unpersisted target
   * write is skipped: the last snapshot already carries the tree, and every extra write
   * re-serializes the whole growing checkpoint. Nested completions stay bookkeeping — the
   * next target write, pause, fail or terminal persist covers them.
   */
  protected scheduleBoundaryPersist(): void {
    if (this.writesSincePersist === 0) return
    this.writesSincePersist = 0
    this.completionsSincePersist = 0
    this.schedulePersist()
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
   * Ordinal at which a nested stream starts: the durable cursor of this pipeline level.
   * A fresh run starts at 0; a resume restarts its source at the committed position, so
   * the same position keys the same nested node instead of minting a second `fork-0`.
   */
  protected nestedStart(runContext: RunContext): number {
    const cursor = this.cursorNode(runContext).cursor
    return typeof cursor === 'number' && cursor > 0 ? Math.floor(cursor) : 0
  }

  /**
   * Register a nested checkpoint node and derive its run context (extended path, own logger).
   * A resume re-enters the node recorded for that ordinal: the interrupted attempt's
   * subtree and error are dropped so the replay records its own children once.
   */
  protected enterNested(runContext: RunContext, nodeId: string, pipelineId: string): RunContext {
    const existing = findNode(this.checkpoint, nodeId)
    const node = existing ?? createRootCheckpoint(nodeId)
    if (existing) {
      existing.state = 'pending'
      existing.children = []
      existing.error = undefined
    } else {
      addChild(this.checkpoint, node)
    }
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
   * Ensure the flat checkpoint node for one executed pipeline step exists, attached to its
   * pipeline level (`parent` is the root for a top-level step, the nested node for a
   * fork/subflow/batch child). Steps that already own a nested node (`fork`, `batch`,
   * `subflow`, `split`) are skipped, so one step never shows up twice.
   */
  protected checkpointForStep(
    stepId: string,
    type: string,
    parent: CheckpointNode,
  ): CheckpointNode | undefined {
    if (!STEP_CHECKPOINT_TYPES.has(type)) return undefined
    const existing = findNode(parent, stepId)
    if (existing) {
      markInProgress(existing)
      return existing
    }
    const node = createRootCheckpoint(stepId)
    addChild(parent, node)
    markInProgress(node)
    return node
  }

  /**
   * Mark a nested node done once its stream is exhausted. The snapshot is coalesced: one
   * write per `persist.every` completions (and any target/terminal flush) instead of one
   * per envelope, which made a growing checkpoint tree serialize O(N^2) times.
   */
  protected async completeNested(nodeId: string): Promise<void> {
    const node = findNode(this.checkpoint, nodeId)
    if (node) markDone(node)
    await this.emitEvent('step-done', nodeId)
    if (++this.completionsSincePersist >= this.persistEvery) {
      this.completionsSincePersist = 0
      this.schedulePersist()
    }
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
    // A replay stop upstream ended the chain before this nested step was pulled: do not
    // mark it done or emit its `step-done`, it never ran.
    if (this.debugStopReached) return
    if (!stream) {
      await this.completeNested(nodeId)
      return
    }
    let sawEnvelope = false
    try {
      for await (const env of stream) {
        sawEnvelope = true
        yield env
      }
      if (this.debugStopReached && !sawEnvelope) return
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

  /** Format one engine line for both the console and the per-step log file. */
  private formatLine(level: string, message: string, meta?: Record<string, unknown>): string {
    return formatRunnerLine(
      { options: this.options, store: this.store, runId: this.runId },
      level,
      message,
      meta,
    )
  }

  /** Get or create the logger; with a `stepId` it also appends to that step's log file. */
  protected logger(stepId?: string): Logger {
    return createRunnerLogger(
      { options: this.options, store: this.store, runId: this.runId },
      stepId,
    )
  }

  /** Run context scoped to one step: its logger appends to `logs/<step>.log`. */
  protected stepRunContext(runContext: RunContext, stepId: string): RunContext {
    return { ...runContext, logger: this.logger(stepId) }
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
