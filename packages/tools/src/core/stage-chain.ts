import { StageError, stageMetricsInterceptor, wrap } from '@mt/core'
import type { MetricsRecorder, Stage, StageInterceptor, WrappedChain } from '@mt/core'

/**
 * The run/step fields a stage chain needs to label its metrics. Satisfied by `ToolContext`,
 * by a splitter's `SplitterContext` (no step) and by `undefined`, so every caller threads its
 * own context through the chain without casting.
 */
export interface StageRunView {
  run?: { runId?: string; pipelineId?: string; metrics?: MetricsRecorder }
  step?: { stepId?: string }
}

/**
 * Build one built-in tool's stage chain for a single invoke and wire its stage events to the
 * run's metrics recorder (one `stepType: 'stage'` event per stage).
 *
 * The chain is created per invoke on purpose: interceptors are registered on the chain object,
 * so a chain shared by every invoke of a tool would accumulate the identity of every run that
 * ever touched it. Stages themselves are immutable values and may be built once per tool.
 *
 * A context without a recorder (metrics off, or the partial contexts tests hand over) yields a
 * bare chain, so the stage fns run straight through.
 */
export function toolStageChain<I, O, C>(
  chainName: string,
  ctx: StageRunView | undefined,
  exchangeId: string,
  ...stages: Stage<never, unknown, C>[]
): WrappedChain<I, O, C> {
  const chain = wrap<I, O, C>(chainName, ...stages)
  const run = ctx?.run
  const metrics = run?.metrics
  if (run && metrics) {
    chain.intercept(
      stageMetricsInterceptor((event) => metrics.record(event), {
        runId: run.runId ?? '',
        pipelineId: run.pipelineId ?? '',
        stepName: ctx?.step?.stepId ?? '',
        toolName: chainName,
        exchangeId,
      }),
    )
  }
  return preserveDomainErrors(chain)
}

/**
 * True for errors the caller already handles by type: `retryable` / `feedback` / `status` carry
 * retry and correction data that the engine and the LLM gate read. `StageError` must not replace
 * them. Plain errors keep their stage attribution.
 */
function isDomainError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { retryable?: unknown; feedback?: unknown; status?: unknown }
  return (
    typeof candidate.retryable === 'boolean' ||
    typeof candidate.feedback === 'string' ||
    typeof candidate.status === 'number'
  )
}

/** Rethrow a failing stage's domain error unchanged; keep `StageError` for everything else. */
function preserveDomainErrors<I, O, C>(chain: WrappedChain<I, O, C>): WrappedChain<I, O, C> {
  const guarded = Object.assign(
    async (input: I, ctx: C): Promise<O> => {
      try {
        return await chain(input, ctx)
      } catch (error) {
        if (error instanceof StageError && isDomainError(error.cause)) throw error.cause
        throw error
      }
    },
    {
      stages: chain.stages,
      intercept(interceptor: StageInterceptor): WrappedChain<I, O, C> {
        chain.intercept(interceptor)
        return guarded
      },
    },
  )
  Object.defineProperty(guarded, 'name', { value: chain.name, configurable: true })
  return guarded as WrappedChain<I, O, C>
}

/**
 * Message of a failed chain run: the stage error unwrapped from the {@link StageError} that
 * `wrap()` puts around it. A tool that reports a failure into a variable instead of throwing
 * records the cause's message, so staging leaves its output unchanged.
 */
export function stageErrorMessage(error: unknown): string {
  const cause = error instanceof StageError ? error.cause : error
  return cause instanceof Error ? cause.message : String(cause)
}
