import type {
  DebugExchange,
  DebugStepInfo,
  Exchange,
  FilterStepStats,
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
  /** Steps whose line already reached `steps.jsonl`; a step is traced at most once. */
  private readonly traceWritten = new Set<string>()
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
    this.traceBeginRecord(
      stepId,
      (step.config.name as string | undefined) ?? step.type,
      index,
      step.type,
    )
  }

  /** Begin a record from already-extracted step metadata (replay stop knows only the info). */
  private traceBeginRecord(stepId: string, name: string, index: number, type: string): void {
    if (!this.traceEnabled || this.traceWritten.has(stepId) || this.traceRecords.has(stepId)) {
      return
    }
    this.traceRecords.set(stepId, {
      stepId,
      name,
      index,
      type,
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
    this.traceBegin(step, stepId, index)
    this.traceObserveRecord(stepId, before, after)
  }

  /** Record the first observed exchange pair for an already-begun step. */
  private traceObserveRecord(
    stepId: string,
    before: Exchange<unknown>,
    after: Exchange<unknown>,
  ): void {
    if (!this.traceEnabled || this.traceWritten.has(stepId)) return
    const record = this.traceRecords.get(stepId)
    if (!record || record.after) return
    record.before ??= toDebugExchange(before)
    record.after = toDebugExchange(after)
  }

  /**
   * Finalize a replay stop: the upstream steps are still suspended at `yield`, so their
   * normal drain never runs. Flush their open trace records first, then the paused step's own
   * line (same shape a normal run writes, including the real before/after pair and the
   * measured duration), then the matching `step-done` events in execution order. Events are
   * emitted even when tracing is off, so the checkpoint and the event log agree.
   */
  protected override async debugStopFinalize(
    upstreamSteps: readonly string[],
    step: DebugStepInfo,
    before: Exchange<unknown>,
    after: Exchange<unknown>,
    durationMs: number,
    stats?: FilterStepStats,
  ): Promise<void> {
    const earlier = upstreamSteps
      .map((stepId) => this.traceRecords.get(stepId))
      .filter((record): record is TraceRecord => record !== undefined)
      .sort((a, b) => a.index - b.index)
    for (const record of earlier) await this.traceEnd(record.stepId, 'done')
    if (this.traceEnabled) {
      this.traceBeginRecord(step.stepId, step.name, step.index, step.type ?? 'tool')
      this.traceObserveRecord(step.stepId, before, after)
      await this.traceEnd(step.stepId, 'done', undefined, durationMs)
    }
    for (const stepId of upstreamSteps) await this.emitEvent('step-done', stepId)
    await this.emitEvent('step-done', step.stepId, undefined, stats)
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
    measuredMs?: number,
  ): Promise<void> {
    if (!this.traceEnabled) return
    const record = this.traceRecords.get(stepId)
    if (!record) return
    this.traceRecords.delete(stepId)
    this.traceWritten.add(stepId)

    const durationMs =
      typeof measuredMs === 'number' && Number.isFinite(measuredMs)
        ? Math.max(0, Math.round(measuredMs))
        : Math.max(0, Math.round(performance.now() - record.startedMonoMs))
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
