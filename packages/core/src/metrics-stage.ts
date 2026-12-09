import type { MetricsEvent, MetricsRecorder } from './metrics.js'
import type { StageHookEvent, StageInterceptor, StageResultEvent } from './wrap.js'
import { StageError as StageErrorClass } from './wrap.js'

/**
 * Identity of the pipeline step owning a `wrap()` chain. The converter needs it
 * because stage hook payloads are deliberately pipeline-agnostic.
 */
export interface StageMetricInfo {
  readonly runId: string
  readonly pipelineId: string
  /** Engine step id (`tool-echo-1`), the same value tool metrics carry. */
  readonly stepName: string
  /** Tool (or other owner) that runs the chain. */
  readonly toolName: string
  /** Exchange being processed, when the caller knows it. */
  readonly exchangeId?: string
}

/** Stage path of a hook event, including the stage that produced it. */
export function stagePathOf(event: StageHookEvent | StageResultEvent): string[] {
  return [...event.path, event.stage]
}

/** Convert a successful stage result into the exporter-facing event shape. */
export function stageResultToMetrics(event: StageResultEvent, info: StageMetricInfo): MetricsEvent {
  return {
    runId: info.runId,
    pipelineId: info.pipelineId,
    stepType: 'stage',
    stepName: info.stepName,
    toolName: info.toolName,
    exchangeId: info.exchangeId ?? '',
    startedAt: event.startedAt,
    durationMs: event.durationMs,
    outcome: 'ok',
    stagePath: stagePathOf(event),
  }
}

/**
 * Convert a failed stage invocation into a metric event. `StageError` carries
 * its own (deeper) path, so a nested chain is attributed to the stage that
 * actually threw rather than to its caller.
 */
export function stageErrorToMetrics(
  error: unknown,
  event: StageHookEvent | StageResultEvent,
  info: StageMetricInfo,
  timing: { startedAt: string; durationMs: number },
): MetricsEvent {
  const path = error instanceof StageErrorClass ? [...error.path, error.stage] : stagePathOf(event)
  return {
    runId: info.runId,
    pipelineId: info.pipelineId,
    stepType: 'stage',
    stepName: info.stepName,
    toolName: info.toolName,
    exchangeId: info.exchangeId ?? '',
    startedAt: timing.startedAt,
    durationMs: timing.durationMs,
    outcome: 'error',
    errorMessage: error instanceof Error ? error.message : String(error),
    stagePath: path,
  }
}

/** LLM request accounting observed inside one stage path. */
export interface StageLlmUsage {
  /** Requests actually sent. */
  readonly calls: number
  /** Requests avoided by a memo or prompt cache. */
  readonly cacheHits: number
}

/**
 * Record LLM request accounting for one stage path as a `stepType: 'usage'` event.
 * A tool whose stage loop sends prompts (the chapter body translator) reports here: its
 * requests have no `wrap()` hook to carry the counters, and a dedicated row keeps the
 * request rollup independent of stage timings. No-op when metrics are off or nothing ran.
 */
export function recordStageLlmUsage(
  recorder: MetricsRecorder | undefined,
  stagePath: readonly string[],
  usage: StageLlmUsage,
  info: StageMetricInfo,
): void {
  if (!recorder || (usage.calls === 0 && usage.cacheHits === 0)) return
  recorder.record({
    runId: info.runId,
    pipelineId: info.pipelineId,
    stepType: 'usage',
    stepName: info.stepName,
    toolName: info.toolName,
    exchangeId: info.exchangeId ?? '',
    startedAt: new Date().toISOString(),
    durationMs: 0,
    outcome: 'ok',
    stagePath,
    llmCalls: usage.calls,
    llmCacheHits: usage.cacheHits,
  })
}

/** Record one successful stage result on a recorder (no-op when metrics are off). */
export function recordStageResult(
  recorder: MetricsRecorder | undefined,
  event: StageResultEvent,
  info: StageMetricInfo,
): void {
  recorder?.record(stageResultToMetrics(event, info))
}

/**
 * Build an `around` interceptor that records every stage invocation (ok and
 * error) on `emit`. Register it on a `wrap()` chain:
 *
 * ```ts
 * const chain = wrap('doc', stageA, stageB).intercept(
 *   stageMetricsInterceptor((event) => ctx.run.metrics?.record(event), info),
 * )
 * ```
 *
 * The converter lives here, not inside `wrap.ts`: the chain stays payload-only
 * and a caller can feed the same sink bus or any other recorder.
 */
export function stageMetricsInterceptor(
  emit: (event: MetricsEvent) => void,
  info: StageMetricInfo,
): StageInterceptor {
  return {
    kind: 'around',
    async fn(event, next) {
      const startedAt = new Date().toISOString()
      const started = performance.now()
      try {
        const output = await next()
        emit(
          stageResultToMetrics(
            {
              ...event,
              outcome: 'ok',
              output,
              startedAt,
              durationMs: performance.now() - started,
            },
            info,
          ),
        )
        return output
      } catch (error) {
        emit(
          stageErrorToMetrics(error, event, info, {
            startedAt,
            durationMs: performance.now() - started,
          }),
        )
        throw error
      }
    },
  }
}
