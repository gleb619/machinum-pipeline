import { itemOf } from '../../exchange.js'
import type {
  DebugExchange,
  DebugSnapshot,
  DebugStepInfo,
  Exchange,
  FilterStepStats,
  PipelineInterceptor,
  PipelineStep,
} from '../../types.js'
import { markDone } from '../checkpoint.js'
import { RunnerState } from './state.js'
import type { EnvelopeStream } from './types.js'

/** Narrow an exchange to the persisted snapshot shape (drops `items` and in-flight fields). */
export function toDebugExchange(exchange: Exchange<unknown>): DebugExchange {
  return {
    id: exchange.id,
    item: itemOf(exchange),
    meta: exchange.meta,
    variables: exchange.variables,
  }
}

/**
 * Replay-to-step machinery, split out of `state.ts` to keep the file-size gate happy.
 *
 * A replay pauses the run right after the selected engine step, persists the exchange that
 * entered and left that step to `.mt/runs/<runId>/debug.json`, and leaves the run resumable.
 * Tool steps are intercepted through the pipeline interceptor chain; stream-shaped steps are
 * stopped by `trackStep` in `streams.ts` before their first envelope leaves. Either way the
 * paused step is finalized like a normal run (checkpoint done, trace line, `step-done`) and
 * every later step stays unstarted.
 */
export abstract class RunnerDebug extends RunnerState {
  /** Steps whose replay-stop finalization already ran (one trace line / step-done each). */
  private readonly debugFinalizedSteps = new Set<string>()

  /** Engine-step metadata recorded in the snapshot (matches the graph UI node info). */
  protected debugStepInfo(step: PipelineStep, stepId: string, index: number): DebugStepInfo {
    return {
      stepId,
      name: (step.config.name as string | undefined) ?? step.type,
      index,
      type: step.type,
    }
  }

  /**
   * Build the around interceptor that stops the run after the selected tool step.
   *
   * The interceptor captures the incoming exchange (`ex`), times `next(ex)`, snapshots both
   * sides, then transitions the run to `paused` through the normal pause machinery. It never
   * throws: a debug-write or pause failure is logged and the run still stops, so a replay
   * problem can not fail the pipeline.
   */
  protected debugInterceptor(stepIndex: number): PipelineInterceptor {
    return {
      kind: 'around',
      fn: async (ex, ctx, next) => {
        const started = performance.now()
        const output = await next(ex)
        const durationMs = Math.max(0, Math.round(performance.now() - started))
        await this.stopForDebug(
          stepIndex,
          {
            stepId: ctx.step.stepId,
            name: ctx.step.name,
            index: stepIndex,
            type: ctx.step.type,
          },
          ex,
          output,
          durationMs,
        )
        return output
      },
    }
  }

  /**
   * Finalize the selected step at a replay stop. Implemented by the trace layer: writes the
   * still-open upstream trace lines, then the paused step's line with its real before/after
   * pair (like a normal run), then emits the matching `step-done` events in execution order.
   *
   * `upstreamSteps` are the checkpoint children the stop closed — their streams are still
   * suspended at `yield`, so their normal drain (trace + `step-done`) never runs.
   */
  protected async debugStopFinalize(
    _upstreamSteps: readonly string[],
    _step: DebugStepInfo,
    _before: Exchange<unknown>,
    _after: Exchange<unknown>,
    _durationMs: number,
    _stats?: FilterStepStats,
  ): Promise<void> {}

  /** Whether the replay stop already finalized this step (trace + step-done). */
  protected isDebugStopFinalized(stepId: string): boolean {
    return this.debugFinalizedSteps.has(stepId)
  }

  /**
   * Pause the run after the selected step and persist the exchange pair.
   *
   * The claim is synchronous so concurrent envelopes and interceptor retries cannot record
   * twice; subsequent calls are no-ops. The selected step is finalized first — checkpoint
   * node done, trace line, `step-done` event — so a replay stop leaves the same evidence a
   * normal run would, with `steps 1..N done` and N+1 never started.
   */
  protected async stopForDebug(
    stepIndex: number,
    step: DebugStepInfo,
    before: Exchange<unknown>,
    after: Exchange<unknown>,
    durationMs: number,
    stats?: FilterStepStats,
  ): Promise<void> {
    if (this.debugStopReached) return
    this.debugStopReached = true
    this.debugFinalizedSteps.add(step.stepId)
    const upstream = this.checkpointAtReplayStop(step)
    for (const stepId of upstream) this.debugFinalizedSteps.add(stepId)
    await this.debugStopFinalize(upstream, step, before, after, durationMs, stats)
    await this.recordDebugSnapshot(stepIndex, step, before, after, durationMs)
    await this.pauseForDebug()
  }

  /**
   * Replay boundary checkpoint: the selected step is `done` (it ran to completion) and every
   * earlier root-level step still marked in-progress is marked done too — its envelopes
   * already reached the selected step. Later steps were never executed, so they stay absent.
   */
  private checkpointAtReplayStop(step: DebugStepInfo): string[] {
    const node = this.checkpointForStep(step.stepId, step.type ?? 'tool', this.checkpoint)
    if (node) markDone(node)
    const upstream: string[] = []
    for (const child of this.checkpoint.children ?? []) {
      if (child === node || child.stepId.includes('/')) continue
      if (child.state === 'in-progress') {
        markDone(child)
        upstream.push(child.stepId)
      }
    }
    return upstream
  }

  /**
   * Persist what entered and left the selected step. A write failure is a warning, never a
   * run failure.
   */
  private async recordDebugSnapshot(
    stepIndex: number,
    step: DebugStepInfo,
    before: Exchange<unknown>,
    after: Exchange<unknown>,
    durationMs: number,
  ): Promise<void> {
    if (!this.runId) return
    const afterExchange = toDebugExchange(after)
    const snapshot: DebugSnapshot = {
      runId: this.runId,
      pipelineId: this.pipeline.id,
      stepIndex,
      exchange: afterExchange,
      step,
      before: toDebugExchange(before),
      after: afterExchange,
      durationMs,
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
   * Transition to `paused` from the replay seam using the same persistence and event path as
   * `Runner.pause()`. Never throws into the stream.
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
   * Stop the stream right after the selected step: once the seam claimed the stop, no
   * further envelope may reach downstream steps or continue pulling the source.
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
}
