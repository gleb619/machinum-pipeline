import type { ExplainedPipeline, PipelineExplanation } from '@mt/core'

/** Client-supplied target for a partial explanation (`?pipeline=…&step=…`). */
export interface ExplainTarget {
  /** Pipeline id to explain; inferred from `stepIndex` when absent. */
  pipelineId?: string
  /** 1-based step index; the explanation keeps steps `1..stepIndex`. */
  stepIndex: number
}

/** The target actually applied, echoed on the wire model. */
export interface ExplainTargetMarker {
  pipelineId: string
  stepIndex: number
}

/** `PipelineExplanation` plus the optional `target` marker of a partial explanation. */
export type TargetedPipelineExplanation = PipelineExplanation & {
  target?: ExplainTargetMarker
}

/**
 * A target that cannot be honoured. Carries an HTTP status so the route can render `{ error }`
 * through the shared `sendJsonError` helper (400 invalid input, 404 unknown pipeline).
 */
export class ExplainTargetError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
    this.name = 'ExplainTargetError'
  }
}

/**
 * Parse the additive `?step=` / `?pipeline=` query values.
 *
 * Returns `undefined` when `step` is absent, which is the backward-compatible full-model path.
 * `pipeline` without `step` is ignored for the same reason: there is nothing to trim by.
 */
export function parseExplainTarget(
  stepParam: unknown,
  pipelineParam: unknown,
): ExplainTarget | undefined {
  if (stepParam === undefined) return undefined
  const stepIndex = parseStepIndex(stepParam)
  const pipelineId = parsePipelineId(pipelineParam)
  return pipelineId === undefined ? { stepIndex } : { pipelineId, stepIndex }
}

function parseStepIndex(value: unknown): number {
  const invalid = () => new ExplainTargetError(400, 'step must be a positive integer')
  if (typeof value !== 'string') throw invalid()
  const trimmed = value.trim()
  if (!/^[1-9]\d*$/.test(trimmed)) throw invalid()
  const stepIndex = Number(trimmed)
  if (!Number.isSafeInteger(stepIndex)) throw invalid()
  return stepIndex
}

function parsePipelineId(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new ExplainTargetError(400, 'pipeline must be a single id')
  }
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Trim a full explanation down to one pipeline and its `1..stepIndex` steps.
 *
 * Selection: an explicit `pipelineId` wins (404 when unknown); otherwise the first pipeline in
 * declaration order with `stepCount >= stepIndex`. When the step is past every pipeline the last
 * non-empty pipeline is used and the index is clamped to its `stepCount`, so a stale UI selection
 * still explains the closest valid prefix. Nested step pipelines are copied untouched.
 */
export function applyExplainTarget(
  explanation: PipelineExplanation,
  target: ExplainTarget,
): TargetedPipelineExplanation {
  if (!Number.isSafeInteger(target.stepIndex) || target.stepIndex < 1) {
    throw new ExplainTargetError(400, 'step must be a positive integer')
  }
  const pipelines = explanation.runnable.pipelines
  const selected =
    target.pipelineId === undefined
      ? selectByStep(pipelines, target.stepIndex)
      : selectById(pipelines, target.pipelineId)
  const stepIndex = Math.min(target.stepIndex, selected.stepCount)
  const steps = selected.steps.filter((step) => step.index <= stepIndex)
  return {
    ...explanation,
    runnable: {
      ...explanation.runnable,
      pipelines: [{ ...selected, steps, stepCount: steps.length }],
    },
    target: { pipelineId: selected.id, stepIndex },
  }
}

function selectByStep(
  pipelines: readonly ExplainedPipeline[],
  stepIndex: number,
): ExplainedPipeline {
  const match = pipelines.find((pipeline) => pipeline.stepCount >= stepIndex)
  if (match) return match
  const fallback =
    [...pipelines].reverse().find((pipeline) => pipeline.stepCount > 0) ?? pipelines[0]
  if (!fallback) throw new ExplainTargetError(400, 'Declared runnable has no pipelines')
  return fallback
}

function selectById(
  pipelines: readonly ExplainedPipeline[],
  pipelineId: string,
): ExplainedPipeline {
  const match = pipelines.find((pipeline) => pipeline.id === pipelineId)
  if (!match) throw new ExplainTargetError(404, `Unknown pipeline: ${pipelineId}`)
  return match
}
