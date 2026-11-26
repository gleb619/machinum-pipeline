import { createError, defineEventHandler, getHeader, getQuery, setResponseHeader } from 'h3'
import {
  livePollWaitMs,
  requestedSince,
  requestedTopics,
  subscribeLiveRuns,
} from '../../../utils/live-runs.js'
import { serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/live/poll?since=&wait=25` — long-poll twin of `/api/live/events` (T441).
 *
 * Same cursor, same events: a client that cannot hold an SSE stream (a proxy that buffers or
 * drops it) gets every snapshot within `wait` seconds. `wait` is clamped to
 * `MT_LIVE_POLL_WAIT_MS`. When `since` cannot be replayed (first poll, server restart, cursor
 * ahead of the ring) the response carries the current snapshot and the server's own cursor, which
 * may be lower than the client's — that backwards jump is how the client learns to resync.
 */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  const query = getQuery(event)
  const topics = requestedTopics(query.topics)
  const since = requestedSince(getHeader(event, 'last-event-id'), query.since)
  const maxWaitMs = livePollWaitMs()
  const requestedWait = Number(query.wait)
  const waitMs = Number.isFinite(requestedWait)
    ? Math.min(Math.max(requestedWait * 1000, 0), maxWaitMs)
    : maxWaitMs

  setResponseHeader(event, 'Cache-Control', 'no-store')

  const subscription = subscribeLiveRuns(serveRootOf(event), topics, () => {})
  try {
    if (subscription.hasGap(since)) {
      const snapshot = subscription.snapshot
      return { events: snapshot === null ? [] : [snapshot], since: subscription.lastId() }
    }

    const pending = subscription.after(since)
    if (pending.length > 0) return { events: pending, since: subscription.lastId() }

    const events = waitMs > 0 ? await subscription.wait(since, waitMs) : []
    return { events, since: subscription.lastId() }
  } finally {
    subscription.stop()
  }
})
