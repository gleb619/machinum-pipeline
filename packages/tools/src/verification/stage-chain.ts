import { StageError, stageMetricsInterceptor, wrap } from '@mt/core'
import type { Stage, ToolContext } from '@mt/core'

/**
 * Intra-tool stage chains for the verification family (T227).
 *
 * A validator is a sequence of named checks; `runToolStages` runs them through `wrap()` so each
 * check is observable on its own: per-stage timing on the run's metrics bus, and a failing check
 * attributed to its stage name in `StageError`. The chain is built per invocation (metric identity
 * and interceptor belong to one exchange), so registrations never accumulate.
 *
 * Stages stay pure: the Exchange boundary (per-envelope config, variables, the report policy) is
 * the tool's `invoke`, so a chain is `data in, data out` over `ToolContext`.
 *
 * Internal to `@mt/tools`: not re-exported from `exports/verification.ts`.
 */

/** Identity of the tool invocation that owns a chain. */
export interface ChainOwner {
  ctx: ToolContext
  toolName: string
  /** Envelope id for the metric row; absent when no exchange is in flight. */
  exchangeId?: string
}

/**
 * True for the error types a verification tool reports as its result (`LineParityError`,
 * `StatProofreadError`, `LanguageToolError`): they carry `retryable`/`feedback`/`status` that the
 * engine retry policy and LLM-gate retry prompts read, so `StageError` must not replace them.
 */
function isDomainError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const e = error as { retryable?: unknown; feedback?: unknown; status?: unknown }
  return (
    typeof e.retryable === 'boolean' ||
    typeof e.feedback === 'string' ||
    typeof e.status === 'number'
  )
}

/**
 * Run `stages` over `input` as one named chain, recording every stage on `ctx.run.metrics` when
 * metrics are enabled (with no recorder there is no interceptor: no timing, no events).
 *
 * A stage that fails on a domain error rethrows that error unchanged; any other failure keeps the
 * `StageError` attribution (`Stage 'chain/stage' failed: ...`).
 */
export async function runToolStages<I, O>(
  owner: ChainOwner,
  chainName: string,
  input: I,
  ...stages: Stage<never, unknown, ToolContext>[]
): Promise<O> {
  const chain = wrap<I, O, ToolContext>(chainName, ...stages)
  const recorder = owner.ctx.run?.metrics
  if (recorder) {
    chain.intercept(
      stageMetricsInterceptor((event) => recorder.record(event), {
        runId: owner.ctx.run.runId,
        pipelineId: owner.ctx.run.pipelineId,
        stepName: owner.ctx.step?.stepId ?? owner.toolName,
        toolName: owner.toolName,
        exchangeId: owner.exchangeId,
      }),
    )
  }
  try {
    return await chain(input, owner.ctx)
  } catch (error) {
    if (error instanceof StageError && isDomainError(error.cause)) throw error.cause
    throw error
  }
}
