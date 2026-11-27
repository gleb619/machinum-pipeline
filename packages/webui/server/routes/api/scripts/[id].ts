import { createError, defineEventHandler, getQuery, getRouterParam } from 'h3'
import { scriptRunSnapshot } from '../../../utils/script-run-registry.js'

/**
 * `GET /api/scripts/:id?since=<seq>` — incremental output read. Only lines newer than `since`
 * are returned; `nextSince` is the cursor for the next poll.
 */
export default defineEventHandler((event) => {
  if (event.method !== 'GET') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing script run id' })
  }

  const query = getQuery(event)
  const sinceRaw = typeof query.since === 'string' ? Number(query.since) : 0
  const since = Number.isSafeInteger(sinceRaw) && sinceRaw >= 0 ? sinceRaw : 0

  const snapshot = scriptRunSnapshot(id, since)
  if (snapshot === undefined) {
    throw createError({ statusCode: 404, statusMessage: 'Script run not found' })
  }
  return snapshot
})
