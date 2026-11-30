import { createError, defineEventHandler, getQuery, setResponseStatus } from 'h3'
import { readSearchIndex } from '../../../utils/search-index.js'
import { querySearchIndex } from '../../../utils/search-score.js'
import { queryString, serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/search?q=&limit=&offset=` → ranked results from `.mt/index/search.json` (T423).
 *
 * Read-only: the route never writes `.mt/`; the index is built by a pipeline run. A missing,
 * corrupt or unknown-version index is a 404 with a stable `{ error }` body — never a throw —
 * so both skins can show the "index not built" hint. `?recent=1` returns recent documents for
 * an empty query.
 */
export default defineEventHandler(async (event) => {
  const projectRoot = serveRootOf(event)
  const params = getQuery(event)
  const query = queryString(params.q) ?? ''
  const recent = params.recent === '1' || params.recent === 'true'
  if (query.trim() === '' && !recent) {
    throw createError({
      statusCode: 400,
      statusMessage: 'q is required (use recent=1 for recent documents)',
    })
  }

  const limit = intParam(params.limit, 20, 1, 200)
  const offset = intParam(params.offset, 0, 0, Number.MAX_SAFE_INTEGER)

  try {
    const index = await readSearchIndex(projectRoot)
    if (index === null) {
      setResponseStatus(event, 404)
      return { error: 'Index not built' }
    }
    const outcome = querySearchIndex(index, query, { limit, offset })
    return {
      tookMs: outcome.tookMs,
      degraded: outcome.degraded,
      index: { version: index.version, builtAt: index.builtAt, docCount: outcome.docCount },
      results: outcome.results,
    }
  } catch {
    // Ranking must never take the API down: an unexpected failure is a stable 500 body.
    setResponseStatus(event, 500)
    return { error: 'Search failed' }
  }
})

function intParam(value: unknown, fallback: number, min: number, max: number): number {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || raw.trim() === '') return fallback
  const parsed = Number(raw)
  if (!Number.isInteger(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}
