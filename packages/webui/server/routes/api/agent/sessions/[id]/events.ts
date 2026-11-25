import { createError, defineEventHandler, getHeader, getQuery, getRouterParam } from 'h3'
import {
  type SequencedAgentEvent,
  agentEventsAfter,
  agentSseHeartbeatMs,
  assertAgentWebEnabled,
  getAgentSession,
  isValidAgentSessionId,
  subscribeAgentSession,
} from '../../../../../utils/agent-sessions.js'

function requestedAfterId(header: string | undefined, query: unknown): number {
  const fromQuery = Number(query)
  if (Number.isSafeInteger(fromQuery) && fromQuery >= 0) return fromQuery
  const fromHeader = Number(header)
  return Number.isSafeInteger(fromHeader) && fromHeader >= 0 ? fromHeader : 0
}

/**
 * `GET /api/agent/sessions/:id/events` — SSE stream of `AgentEvent` (T394).
 *
 * Replays the session buffer from `Last-Event-ID` (or `?lastEventId=`), then forwards live
 * events. The stream ends after `agent_end`, when the client disconnects, or when the session
 * is disposed; idle connections get a `: heartbeat` comment.
 */
export default defineEventHandler((event) => {
  assertAgentWebEnabled()
  if (event.method !== 'GET') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }
  const id = getRouterParam(event, 'id')
  if (!id || !isValidAgentSessionId(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid agent session id' })
  }
  // 404 before any header is written, so a bad id stays a JSON error.
  getAgentSession(id)

  const res = event.node.res
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders?.()

  const afterId = requestedAfterId(getHeader(event, 'last-event-id'), getQuery(event).lastEventId)
  let lastSent = afterId
  let ended = false
  const cleanups: Array<() => void> = []

  const finish = (): void => {
    if (ended) return
    ended = true
    for (const stop of cleanups) stop()
    if (res.writableEnded || res.destroyed) return
    res.write('event: end\ndata: {}\n\n')
    res.end()
  }

  const send = (entry: SequencedAgentEvent): void => {
    if (ended || entry.id <= lastSent) return
    lastSent = entry.id
    const line = `id: ${entry.id}\nevent: ${entry.event.type}\ndata: ${JSON.stringify(entry.event)}\n\n`
    res.write(line)
    if (entry.event.type === 'agent_end') finish()
  }

  // Subscribe before replaying: an event appended between the snapshot read and the
  // subscription would otherwise be lost. The `id > lastSent` guard dedupes the overlap.
  cleanups.push(subscribeAgentSession(id, send, finish))
  for (const entry of agentEventsAfter(id, afterId)) send(entry)
  if (ended) return

  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(': heartbeat\n\n')
  }, agentSseHeartbeatMs())
  heartbeat.unref()
  cleanups.push(() => clearInterval(heartbeat))

  event.node.req.on('close', finish)
})
