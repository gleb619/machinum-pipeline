import { stat } from 'node:fs/promises'
import { buildExplanation } from '@mt/core'
import { defineEventHandler } from 'h3'
import { resolveDeclaredPipeline, sendJsonError } from '../../../utils/declared-pipeline.js'

/**
 * `GET /api/pipelines/explain?declared=<declared>` → `{ declared, explanation }`.
 *
 * The same pure model `mt explain --json` prints, built without the CLI: the pipeline module is
 * imported (top-level code runs), but no Runner, source, tool, target or run directory is used.
 * Only paths listed in `mt.json -> pipelines` are reachable.
 */
export default defineEventHandler(async (event) => {
  try {
    const pipeline = await resolveDeclaredPipeline(event)
    // Node caches ESM modules; the mtime key makes an edited pipeline explain its new steps.
    const file = await stat(pipeline.path)
    const explanation = await buildExplanation(pipeline.declared, undefined, pipeline.projectRoot, {
      cacheBust: String(file.mtimeMs),
    })
    return { declared: pipeline.declared, explanation }
  } catch (error) {
    return sendJsonError(event, error)
  }
})
