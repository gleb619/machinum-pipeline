import { readFile } from 'node:fs/promises'
import { defineEventHandler } from 'h3'
import { resolveDeclaredPipeline, sendJsonError } from '../../../utils/declared-pipeline.js'

/**
 * `GET /api/pipelines/source?declared=<declared>` → `{ declared, path, text }`.
 *
 * Reads one declared pipeline file: no module import, no execution. Not cached — the editor must
 * always see the current text.
 */
export default defineEventHandler(async (event) => {
  try {
    const pipeline = await resolveDeclaredPipeline(event)
    const text = await readFile(pipeline.path, 'utf8')
    return { declared: pipeline.declared, path: pipeline.path, text }
  } catch (error) {
    return sendJsonError(event, error)
  }
})
