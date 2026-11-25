import { defineEventHandler } from 'h3'
import { resolveDeclaredPipeline, sendJsonError } from '../../../utils/declared-pipeline.js'
import { pipelineGraphsFor } from '../../../utils/pipeline-graph-cache.js'

/**
 * `GET /api/pipelines/graph?declared=<declared>` → `{ declared, pipelines: [{ name, nodes,
 * edges }] }`.
 *
 * Every pipeline in the declared runnable is returned: a plain pipeline yields one entry, a
 * `defineProcess([...])` yields one entry per child in declaration order. The module is imported
 * (top-level code runs, like `mt explain`) but nothing else executes: no Runner, no
 * source/tool/target, no run directory.
 */
export default defineEventHandler(async (event) => {
  try {
    const pipeline = await resolveDeclaredPipeline(event)
    const pipelines = await pipelineGraphsFor(pipeline)
    return { declared: pipeline.declared, pipelines }
  } catch (error) {
    return sendJsonError(event, error)
  }
})
