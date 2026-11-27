import { randomUUID } from 'node:crypto'
import { annotate, useCase } from '../../annotation.js'
import { closeBusRun, openBusRun, withRunContext } from '../../event-bus.js'
import type {
  GlobalContext,
  Pipeline,
  RunContext,
  RunStateData,
  RunnerOptions,
} from '../../types.js'
import { registry } from '../../uri.js'
import { createCoreVoidTarget } from '../../void-target.js'
import { findFirstNonDone, markDone, markFailed } from '../checkpoint.js'
import { acquireRunLock } from '../run-lock.js'
import { drainStream } from './streams-helpers.js'
import { RunnerTools } from './tools.js'

/**
 * Runner — executes a pipeline definition, manages state machine, checkpointing, and logging.
 */
export class Runner extends RunnerTools {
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

    // Replay-to-step: the selected step paused the run on purpose. Finalize it as a
    // paused (resumable) run instead of driving it to `done`.
    if (this.debugStopReached) {
      await this.finalizeDebugStop()
      return runContext
    }

    // Mark done
    await this.markRunDone()

    return runContext
  }

  /**
   * Finish a replay-to-step execution that stopped on purpose: flush pending snapshots,
   * close per-run resources and release the run lock so `Runner.resume(runId)` can take
   * over. The persisted state stays `paused`.
   */
  private async finalizeDebugStop(): Promise<void> {
    await this.flushPersists()
    await this.closeMetrics()
    if (this.runId) closeBusRun(this.runId)
    this.runLock?.release()
    this.runLock = null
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
    // Resume must not erase the persisted family when the caller did not pass one.
    if (this.options.family === undefined && typeof stateData.family === 'string') {
      this.options.family = stateData.family
    }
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
    // Every step has drained: close the tree so the run detail shows a complete checkpoint
    // instead of a `pending` root. A replay-paused run returns before this (root stays
    // non-done, so `resume()` still finds work to do).
    markDone(this.checkpoint)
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
      this.logger().error(`Failed to persist failed run state: ${persistError}`)
    }
    await this.closeMetrics()
    // A failed run is over as well — its channels close like a finished run's.
    if (this.runId) closeBusRun(this.runId)
    this.runLock?.release()
    this.runLock = null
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
