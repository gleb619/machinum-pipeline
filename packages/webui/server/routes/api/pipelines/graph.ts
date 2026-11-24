import { defineEventHandler } from 'h3'
import { resolveDeclaredPipeline, sendJsonError } from '../../../utils/declared-pipeline.js'
import { pipelineGraphFor } from '../../../utils/pipeline-graph-cache.js'

/**
 * `GET /api/pipelines/graph?declared=<declared>` → `{ declared, pipelines: [{ name, nodes,
 * edges }] }`.
 *
 * v1 answers for the first declared pipeline only; `pipelines` stays an array so a selector can be
 * added without a breaking change. The module is imported (top-level code runs, like `mt explain`)
 * but nothing else executes: no Runner, no source/tool/target, no run directory.
 */
export default defineEventHandler(async (event) => {
  try {
    const pipeline = await resolveDeclaredPipeline(event)
    const graph = await pipelineGraphFor(pipeline)
    return { declared: pipeline.declared, pipelines: [graph] }
  } catch (error) {
    return sendJsonError(event, error)
  }
})
