import { createError, defineEventHandler, getHeader, getQuery } from 'h3'
import type { LiveEvent } from '../../../utils/live-events.js'
import {
  liveHeartbeatMs,
  requestedSince,
  requestedTopics,
  subscribeLiveRuns,
} from '../../../utils/live-runs.js'
import { serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/live/events` — multiplexed SSE feed of run snapshots (T441).
 *
 * First frame is the current snapshot (or the ring replay after `Last-Event-ID` / `?since=`), then
 * live snapshots. `: heartbeat` comments every `MT_LIVE_SSE_HEARTBEAT_MS` keep proxies from idling
 * the stream out; `no-transform` + `X-Accel-Buffering: no` keep compression/buffering middleware
 * from holding frames back. The stream never ends on its own — the client closes it.
 */
export default defineEventHandler((event) => {
  if (event.method !== 'GET') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  const res = event.node.res
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders?.()

  const query = getQuery(event)
  const topics = requestedTopics(query.topics)
  const since = requestedSince(getHeader(event, 'last-event-id'), query.since)

  let lastSent = -1
  let closed = false
  const write = (chunk: string): void => {
    if (closed || res.writableEnded || res.destroyed) return
    res.write(chunk)
  }
  const send = (entry: LiveEvent): void => {
    // The initial snapshot may repeat a replayed id; every id is written at most once.
    if (entry.id <= lastSent) return
    lastSent = entry.id
    write(`id: ${entry.id}\nevent: ${entry.type}\ndata: ${JSON.stringify(entry)}\n\n`)
  }

  const subscription = subscribeLiveRuns(serveRootOf(event), topics, send)
  const missed = subscription.hasGap(since) ? [] : subscription.after(since)
  for (const entry of missed) send(entry)
  if (missed.length === 0 && subscription.snapshot) send(subscription.snapshot)

  const heartbeat = setInterval(() => write(': heartbeat\n\n'), liveHeartbeatMs())
  heartbeat.unref?.()

  const finish = (): void => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    subscription.stop()
    if (!res.writableEnded && !res.destroyed) res.end()
  }

  event.node.req.on('close', finish)
  res.on('close', finish)
})
