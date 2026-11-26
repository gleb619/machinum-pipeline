import type {
  DebugExchange,
  Exchange,
  PipelineInterceptor,
  PipelineStep,
  RunStepTrace,
} from '../../types.js'
import { RunnerDebug, toDebugExchange } from './debug.js'

/** In-flight trace record for one step; keyed by the runner's unique step id. */
interface TraceRecord {
  stepId: string
  name: string
  index: number
  type: string
  startedWallMs: number
  startedMonoMs: number
  before?: DebugExchange
  after?: DebugExchange
}

/**
 * Opt-in per-step execution trace (`RunnerOptions.traceSteps`).
 *
 * Every executed step appends one JSON line to `.mt/runs/<runId>/steps.jsonl` with its state,
 * timings and the representative before/after exchange. The write is best-effort: a failure
 * is warned once and the run continues.
 *
 * Stream-shaped steps are observed by `trackStep` (first yielded envelope = both sides); tool
 * steps get the real input/output pair from an around interceptor; a target reports the last
 * envelope it wrote. Split out of `streams.ts` to keep the file-size gate happy.
 */
export abstract class RunnerTrace extends RunnerDebug {
  private readonly traceRecords = new Map<string, TraceRecord>()
  private traceWriteWarned = false

  /** Whether per-step tracing was requested for this run. */
  protected get traceEnabled(): boolean {
    return this.options.traceSteps === true
  }

  /**
   * Start (or re-use) the trace record for a step. Idempotent: the first call wins, so a
   * retried tool attempt does not reset the step's start time.
   */
  protected traceBegin(step: PipelineStep, stepId: string, index: number): void {
    if (!this.traceEnabled || this.traceRecords.has(stepId)) return
    this.traceRecords.set(stepId, {
      stepId,
      name: (step.config.name as string | undefined) ?? step.type,
      index,
      type: step.type,
      startedWallMs: Date.now(),
      startedMonoMs: performance.now(),
    })
  }

  /**
   * Record the first observed exchange pair for a step. Later calls are ignored, so the
   * trace keeps the first envelope a step processed.
   */
  protected traceObserve(
    step: PipelineStep,
    stepId: string,
    index: number,
    before: Exchange<unknown>,
    after: Exchange<unknown> = before,
  ): void {
    if (!this.traceEnabled) return
    this.traceBegin(step, stepId, index)
    const record = this.traceRecords.get(stepId)
    if (!record || record.after) return
    record.before ??= toDebugExchange(before)
    record.after = toDebugExchange(after)
  }

  /** Keep the input side of a failed invocation even when the step never produced an output. */
  protected traceMarkBefore(stepId: string, before: Exchange<unknown>): void {
    if (!this.traceEnabled) return
    const record = this.traceRecords.get(stepId)
    if (!record || record.before) return
    record.before = toDebugExchange(before)
  }

  /**
   * Around interceptor for tool steps: captures the exchange entering the invoke and the one
   * it returned, without affecting retries or error policy (only a successful call samples).
   */
  protected traceInterceptor(
    step: PipelineStep,
    stepId: string,
    index: number,
  ): PipelineInterceptor {
    return {
      kind: 'around',
      fn: async (ex, _ctx, next) => {
        this.traceBegin(step, stepId, index)
        try {
          const output = await next(ex)
          this.traceObserve(step, stepId, index, ex, output)
          return output
        } catch (error) {
          this.traceMarkBefore(stepId, ex)
          throw error
        }
      },
    }
  }

  /**
   * Finish the trace record and append its line. Best-effort: a step that never began (the
   * stream was never pulled) is a no-op, and a write error is warned once.
   */
  protected async traceEnd(
    stepId: string,
    state: 'done' | 'failed',
    error?: string,
  ): Promise<void> {
    if (!this.traceEnabled) return
    const record = this.traceRecords.get(stepId)
    if (!record) return
    this.traceRecords.delete(stepId)

    const durationMs = Math.max(0, Math.round(performance.now() - record.startedMonoMs))
    const endedWallMs = record.startedWallMs + durationMs
    const line: RunStepTrace = {
      stepId: record.stepId,
      name: record.name,
      index: record.index,
      type: record.type,
      state,
      startedAt: new Date(record.startedWallMs).toISOString(),
      endedAt: new Date(endedWallMs).toISOString(),
      durationMs,
      ...(record.before ? { before: record.before } : {}),
      ...(record.after ? { after: record.after } : {}),
      ...(state === 'failed' && error ? { error } : {}),
    }

    if (!this.runId) return
    try {
      await this.store.ensureDir('runs', this.runId)
      // One `append` per line: a single write keeps concurrent readers from seeing a torn JSON row.
      await this.store.append(`${JSON.stringify(line)}\n`, 'runs', this.runId, 'steps.jsonl')
    } catch (writeError) {
      if (this.traceWriteWarned) return
      this.traceWriteWarned = true
      this.logger().warn(`Failed to append the step trace, run continues: ${writeError}`)
    }
  }
}
