import type {
  DebugExchange,
  DebugSnapshot,
  DebugStepInfo,
  Exchange,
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
    item: exchange.item,
    meta: exchange.meta,
    variables: exchange.variables,
  }
}

/**
 * Replay-to-step machinery, split out of `state.ts` to keep the file-size gate happy.
 *
 * A replay pauses the run right after the selected engine step, persists the exchange that
 * entered and left that step to `.mt/runs/<runId>/debug.json`, and leaves the run resumable.
 * Tool steps are intercepted through the pipeline interceptor chain; other steps use the
 * generic first-envelope seam in `streams.ts`.
 */
export abstract class RunnerDebug extends RunnerState {
  /**
   * Replay-to-step: set once the selected step finished. Suppresses run completion so the
   * run stays `paused` and resumable instead of being finalized as `done`.
   */
  protected debugStopReached = false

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
   * Pause the run after the selected step and persist the exchange pair.
   *
   * The claim is synchronous so concurrent envelopes and interceptor retries cannot record
   * twice; subsequent calls are no-ops.
   */
  protected async stopForDebug(
    stepIndex: number,
    step: DebugStepInfo,
    before: Exchange<unknown>,
    after: Exchange<unknown>,
    durationMs: number,
  ): Promise<void> {
    if (this.debugStopReached) return
    this.debugStopReached = true
    this.checkpointAtReplayStop(step)
    await this.recordDebugSnapshot(stepIndex, step, before, after, durationMs)
    await this.pauseForDebug()
  }

  /**
   * Replay boundary checkpoint: the selected step gets its (in-progress) node, and every
   * earlier root-level step still marked in-progress is marked done — its envelopes already
   * reached the selected step, so the persisted tree shows `reached steps done + current step`.
   */
  private checkpointAtReplayStop(step: DebugStepInfo): void {
    this.checkpointForStep(step.stepId, step.type ?? 'tool', this.checkpoint)
    for (const child of this.checkpoint.children ?? []) {
      if (child.stepId === step.stepId || child.stepId.includes('/')) continue
      if (child.state === 'in-progress') markDone(child)
    }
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

  /**
   * Generic post-step seam for steps without a tool interceptor (source/flatMap/tap/…):
   * after the first envelope leaves the step, snapshot it, pause and halt.
   *
   * A non-tool step has no separate input stream, so `before` and `after` are the envelope
   * this step yielded. `durationMs` measures from the first pull of the step stream to that
   * envelope.
   */
  protected debugStepSeam(
    stepIndex: number,
    step: DebugStepInfo,
    stream: EnvelopeStream,
  ): EnvelopeStream {
    const runner = this
    return (async function* () {
      const started = performance.now()
      let recorded = false
      for await (const env of stream) {
        if (!recorded) {
          recorded = true
          await runner.stopForDebug(
            stepIndex,
            step,
            env,
            env,
            Math.max(0, Math.round(performance.now() - started)),
          )
        }
        if (runner.debugStopReached) return
        yield env
      }
    })()
  }
}
