import { createSseParser } from './transport/sse-parser'

/**
 * `GET /api/runs/:id/events?stream=true` (layout.md §10.10).
 *
 * `EventSource` cannot set request headers, and this endpoint reads its resume cursor from
 * `Last-Event-ID` (byte offset into `events.jsonl`, see
 * `packages/webui/server/routes/api/runs/[id]/events.ts`), so the stream is a `fetch` + SSE-parse
 * loop instead — the same shape as the live transport in `./transport/live.ts`.
 *
 * Rules owned here: exactly one in-flight connection per subscription, the cursor only ever moves
 * forward, a dropped connection resumes from the last delivered line, and `close()` is final (no
 * retry is scheduled after it).
 */

export type StreamStatus = 'open' | 'error' | 'closed'

export interface StreamLine {
  /** Raw `data:` payload — one `events.jsonl` line. */
  raw: string
  /** Frame `id:` as a number, `null` when the server sent no id. */
  id: number | null
  /** SSE `event:` name (`started`, `step-done`, …, `end`). */
  event: string
}

export interface RunEventStreamHandlers {
  onLine: (line: StreamLine) => void
  onStatus: (status: StreamStatus, detail?: string) => void
}

export interface RunEventStreamOptions {
  fetchImpl?: typeof globalThis.fetch
  /** Base delay for the first reconnect; grows with the consecutive failure count. */
  retryMs?: number
  maxRetryMs?: number
  /** Injectable clock for the backoff test. */
  now?: () => number
}

export interface RunEventStream {
  close(): void
  /** Last delivered cursor; the value sent as `Last-Event-ID` on the next connect. */
  cursor(): number
  status(): StreamStatus
  /** Retry now instead of waiting for the backoff timer (the log's Retry row). */
  retry(): void
}

const DEFAULT_RETRY_MS = 1_000
const DEFAULT_MAX_RETRY_MS = 15_000

/** Server frames that mean "no more events": a finished run closes instead of reconnecting. */
const TERMINAL_EVENTS = new Set(['end', 'done'])

/** The cursor travels in the `Last-Event-ID` header only; the URL has no cursor parameter. */
export function runEventsUrl(runId: string): string {
  return `/api/runs/${encodeURIComponent(runId)}/events?stream=true`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function numericId(value: string | undefined): number | null {
  if (value === undefined) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

export function subscribeRunEvents(
  runId: string,
  handlers: RunEventStreamHandlers,
  options: RunEventStreamOptions = {},
): RunEventStream {
  const retryMs = options.retryMs ?? DEFAULT_RETRY_MS
  const maxRetryMs = options.maxRetryMs ?? DEFAULT_MAX_RETRY_MS
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))

  let cursor = 0
  let status: StreamStatus = 'open'
  let closed = false
  let started = false
  let failures = 0
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancelTimer(): void {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function report(next: StreamStatus, detail?: string): void {
    // `started` marks the first real connection: the optimistic initial `open` must still reach the
    // caller, but a successful reconnect only reports when the status actually left `open`.
    if (next === 'open') {
      if (started && status === 'open') return
      started = true
      status = 'open'
      handlers.onStatus('open')
      return
    }
    if (status === next && detail === undefined) return
    status = next
    handlers.onStatus(next, detail)
  }

  function scheduleReconnect(detail: string): void {
    if (closed) return
    failures += 1
    report('error', detail)
    const delay = Math.min(maxRetryMs, retryMs * failures)
    cancelTimer()
    timer = setTimeout(connect, delay)
    // Node timers must not hold the loop open; a no-op in the browser.
    if (typeof timer === 'object' && timer !== null) (timer as { unref?: () => void }).unref?.()
  }

  async function connect(): Promise<void> {
    if (closed) return
    controller?.abort()
    const local = new AbortController()
    controller = local
    try {
      const headers: Record<string, string> = { Accept: 'text/event-stream' }
      if (cursor > 0) headers['Last-Event-ID'] = String(cursor)
      const res = await fetchImpl(runEventsUrl(runId), {
        headers,
        cache: 'no-store',
        signal: local.signal,
      })
      if (!res.ok) {
        if (res.status === 404) {
          closed = true
          report('error', 'Run events not found')
          return
        }
        throw new Error(`HTTP ${res.status}`)
      }
      if (res.body === null) throw new Error('sse: no body')
      failures = 0
      report('open')

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      const parser = createSseParser()
      while (!closed) {
        const { done, value } = await reader.read()
        if (done) break
        for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
          const id = numericId(frame.id)
          if (id !== null && id > cursor) cursor = id
          const event = frame.event ?? 'message'
          // A terminal frame is still an event: deliver it, then stop reconnecting. The
          // non-stream tail sends `event: done` with an empty body, so skip that one.
          const terminal = TERMINAL_EVENTS.has(event)
          if (frame.data.length > 0) handlers.onLine({ raw: frame.data, id, event })
          if (terminal) {
            closed = true
            report('closed')
            return
          }
        }
      }
      if (!closed) scheduleReconnect('sse: stream ended')
    } catch (error) {
      if (closed || local.signal.aborted) return
      scheduleReconnect(`sse: ${messageOf(error)}`)
    }
  }

  void connect()

  return {
    close() {
      closed = true
      cancelTimer()
      controller?.abort()
      controller = null
      if (status !== 'closed') report('closed')
    },
    cursor: () => cursor,
    status: () => status,
    retry() {
      if (closed) return
      cancelTimer()
      failures = 0
      void connect()
    },
  }
}
