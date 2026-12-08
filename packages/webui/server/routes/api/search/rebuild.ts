import { createError, defineEventHandler, getMethod, readBody, setResponseHeader } from 'h3'
import { startSearchRebuild } from '../../../utils/search-rebuild.js'
import { serveRootOf } from '../../../utils/sync-root.js'

interface RebuildBody {
  /** Declared pipeline path; defaults to `pipelines/search-index.ts`. */
  pipeline?: unknown
  /** Named export inside that module. */
  pipelineName?: unknown
}

/**
 * `POST /api/search/rebuild` → `{ runId, … }`.
 *
 * Starts the search-index pipeline as a normal run (the Runner, not this route, writes `.mt/`).
 * Double clicks within a second coalesce onto the same run; a rebuild still running after that
 * is a 409.
 */
export default defineEventHandler(async (event) => {
  if (getMethod(event) !== 'POST') {
    setResponseHeader(event, 'Allow', 'POST')
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  const body = ((await readBody<RebuildBody>(event).catch(() => undefined)) ?? {}) as RebuildBody
  const pipeline = typeof body.pipeline === 'string' ? body.pipeline.trim() : ''
  const pipelineName = typeof body.pipelineName === 'string' ? body.pipelineName.trim() : ''
  return startSearchRebuild({
    projectRoot: serveRootOf(event),
    ...(pipeline === '' ? {} : { pipeline }),
    ...(pipelineName === '' ? {} : { pipelineName }),
  })
})
