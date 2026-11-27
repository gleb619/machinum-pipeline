import { stat } from 'node:fs/promises'
import { buildExplanation } from '@mt/core'
import { defineEventHandler, getQuery } from 'h3'
import {
  DeclaredPipelineError,
  resolveDeclaredPipeline,
  sendJsonError,
} from '../../../utils/declared-pipeline.js'
import {
  ExplainTargetError,
  applyExplainTarget,
  parseExplainTarget,
} from '../../../utils/explain-target.js'

/**
 * `GET /api/pipelines/explain?declared=<declared>[&pipeline=<id>][&step=<n>]`
 * → `{ declared, explanation }`.
 *
 * The same pure model `mt explain --json` prints, built without the CLI: the pipeline module is
 * imported (top-level code runs), but no Runner, source, tool, target or run directory is used.
 * Only paths listed in `mt.json -> pipelines` are reachable.
 *
 * Additive target parameters trim the model for "explain up to here":
 * - `step` (positive integer) keeps steps `1..step` of the selected pipeline and sets
 *   `explanation.target = { pipelineId, stepIndex }` (clamped to the pipeline's `stepCount`).
 * - `pipeline` (id) selects a `defineProcess` child by id; without it the first top-level
 *   pipeline whose `stepCount >= step` is used.
 *
 * Omitting `step` keeps the exact full-model response (no `target`). An invalid `step` is a 400,
 * an unknown `pipeline` a 404, both through the shared `{ error }` body.
 */
export default defineEventHandler(async (event) => {
  try {
    const pipeline = await resolveDeclaredPipeline(event)
    const query = getQuery(event)
    const target = parseExplainTarget(query.step, query.pipeline)
    // Node caches ESM modules; the mtime key makes an edited pipeline explain its new steps.
    const file = await stat(pipeline.path)
    const explanation = await buildExplanation(pipeline.declared, undefined, pipeline.projectRoot, {
      cacheBust: String(file.mtimeMs),
    })
    return {
      declared: pipeline.declared,
      explanation: target ? applyExplainTarget(explanation, target) : explanation,
    }
  } catch (error) {
    if (error instanceof ExplainTargetError) {
      return sendJsonError(event, new DeclaredPipelineError(error.statusCode, error.message))
    }
    return sendJsonError(event, error)
  }
})
