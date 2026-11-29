import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  createError,
  defineEventHandler,
  getHeader,
  getQuery,
  getRouterParam,
  readRawBody,
} from 'h3'
import { readNewLines } from '../../../../utils/read-lines.js'
import { projectRootFor, runDirOf } from '../../../../utils/run-dir.js'
import { serveRootOf } from '../../../../utils/sync-root.js'
import { ingestRunEvents } from '../../../../utils/worker-run-record.js'
import { MAX_EVENT_BYTES } from '../../../../constants.js'




export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing run id' })
  }

  if (event.method === 'POST') {
    const declared = Number(event.node.req.headers['content-length'] ?? 0)
    if (Number.isFinite(declared) && declared > MAX_EVENT_BYTES) {
      throw createError({ statusCode: 413, statusMessage: 'Event batch exceeds 5 MB' })
    }
    const body = (await readRawBody(event, 'utf8')) ?? ''
    if (Buffer.byteLength(body, 'utf8') > MAX_EVENT_BYTES) {
      throw createError({ statusCode: 413, statusMessage: 'Event batch exceeds 5 MB' })
    }
    try {
      return await ingestRunEvents(serveRootOf(event), id, body)
    } catch (err) {
      throw createError({
        statusCode: 400,
        statusMessage: err instanceof Error ? err.message : 'Invalid event batch',
      })
    }
  }

  if (event.method !== 'GET') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  const query = getQuery(event)
  const streamMode = query.stream === 'true'
  const projectId = typeof query.projectId === 'string' ? query.projectId : undefined

  const eventsPath = join(runDirOf(id, projectRootFor(event, projectId)), 'events.jsonl')

  if (!existsSync(eventsPath)) {
    throw createError({ statusCode: 404, statusMessage: 'Run events not found' })
  }

  event.node.res.setHeader('Content-Type', 'text/event-stream')
  event.node.res.setHeader('Cache-Control', 'no-cache')
  event.node.res.setHeader('Connection', 'keep-alive')
  event.node.res.setHeader('X-Accel-Buffering', 'no')

  const sendEvent = (evt: unknown, offset: number) => {
    const data = JSON.stringify(evt)
    event.node.res.write(`id: ${offset}\n`)
    event.node.res.write(`event: ${(evt as { type?: string }).type || 'message'}\n`)
    event.node.res.write(`data: ${data}\n\n`)
  }

  let finished = false
  let ended = false

  const sendLines = (lines: string[], startOffset: number) => {
    let offset = startOffset
    for (const line of lines) {
      try {
        offset += Buffer.byteLength(line, 'utf8') + 1
        const evt = JSON.parse(line)
        sendEvent(evt, offset)
        const type = (evt as { type?: string }).type
        if (type === 'done' || type === 'failed') finished = true
      } catch {
        // skip invalid lines
      }
    }
    return offset
  }

  let timer: NodeJS.Timeout | undefined
  const endStream = () => {
    if (ended) return
    ended = true
    if (timer) clearTimeout(timer)
    if (event.node.res.writableEnded || event.node.res.destroyed) return
    event.node.res.write('event: end\ndata: {}\n\n')
    event.node.res.end()
  }

  const lastEventId = Number(getHeader(event, 'last-event-id'))
  const requestedOffset = Number.isSafeInteger(lastEventId) && lastEventId >= 0 ? lastEventId : 0

  // Replay everything written so far; the offset is byte-accurate, so a later
  // poll resumes exactly after the last complete line (multi-byte safe).
  const initial = await readNewLines(eventsPath, requestedOffset)
  let lastPosition = initial.nextOffset
  sendLines(initial.lines, requestedOffset)

  if (streamMode) {
    const pollInterval = 500

    const poll = async () => {
      if (event.node.req.closed || event.node.res.writableEnded || event.node.res.destroyed) return
      try {
        const { lines, nextOffset } = await readNewLines(eventsPath, lastPosition)
        sendLines(lines, lastPosition)
        lastPosition = nextOffset
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          endStream()
          return
        }
        // file may be mid-rename; retry on the next tick
      }
      if (finished) {
        endStream()
        return
      }
      timer = setTimeout(poll, pollInterval)
    }

    // A replayed finished run must close right away, like a live one.
    if (finished) {
      endStream()
      return
    }

    timer = setTimeout(poll, pollInterval)
    const stop = () => {
      if (timer) clearTimeout(timer)
    }
    event.node.req.on('close', stop)
    event.node.res.on('close', stop)
  } else {
    event.node.res.write('event: done\ndata: {}\n\n')
    event.node.res.end()
  }
})
