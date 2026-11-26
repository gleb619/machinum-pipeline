import { defineEventHandler, getQuery, getRequestHeader, setHeader, setResponseStatus } from 'h3'
import { resolveDeclaredPipeline, sendJsonError } from '../../../utils/declared-pipeline.js'
import { pipelineGraphResultFor } from '../../../utils/pipeline-graph-cache.js'

/**
 * `GET /api/pipelines/graph?declared=<declared>` → `{ declared, pipelines: [{ name, nodes,
 * edges }] }`.
 *
 * Every pipeline in the declared runnable is returned: a plain pipeline yields one entry, a
 * `defineProcess([...])` yields one entry per child in declaration order. The module is imported
 * (top-level code runs, like `mt explain`) but nothing else executes: no Runner, no
 * source/tool/target, no run directory.
 *
 * Conditional requests: the response carries a source-fingerprint `ETag`, and the UI's
 * `If-None-Match` gets a bodyless `304`. Graphs come from the in-memory or the on-disk cache
 * (`.mt/cache/graph`, shared across server processes). After an edit the previous graphs are
 * served stale and rebuilt in the background; `?revalidate=sync` forces a blocking rebuild.
 */
export default defineEventHandler(async (event) => {
  try {
    const pipeline = await resolveDeclaredPipeline(event)
    const result = await pipelineGraphResultFor({
      projectRoot: pipeline.projectRoot,
      declared: pipeline.declared,
      path: pipeline.path,
      backgroundRevalidate: getQuery(event).revalidate !== 'sync',
    })
    setHeader(event, 'ETag', result.etag)
    setHeader(event, 'Cache-Control', 'private, max-age=0, must-revalidate')
    if (etagMatches(getRequestHeader(event, 'if-none-match'), result.etag)) {
      setResponseStatus(event, 304)
      return null
    }
    return { declared: pipeline.declared, pipelines: result.graphs }
  } catch (error) {
    return sendJsonError(event, error)
  }
})

/** Weak comparison (`W/"x"` == `"x"`), tolerant of a comma-separated validator list. */
function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false
  if (header.trim() === '*') return true
  for (const candidate of header.split(',')) {
    const normalized = candidate.trim().replace(/^W\//, '')
    if (normalized === etag) return true
  }
  return false
}
