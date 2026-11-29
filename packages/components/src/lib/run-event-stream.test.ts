import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runEventsUrl, subscribeRunEvents } from './run-event-stream'

interface RecordedCall {
  url: string
  headers: Record<string, string>
  /** Fake-clock time of the attempt, so the reconnect schedule is assertable. */
  at: number
}

/** One SSE body: each chunk is flushed as a separate `read()`, so a frame may split mid-line. */
function fakeResponse(chunks: string[], init: { status?: number } = {}): Response {
  const status = init.status ?? 200
  const encoder = new TextEncoder()
  let index = 0
  return {
    ok: status >= 200 && status < 300,
    status,
    body: {
      getReader: () => ({
        read: async () =>
          index < chunks.length
            ? { done: false, value: encoder.encode(chunks[index++]) }
            : { done: true, value: undefined },
      }),
    },
  } as unknown as Response
}

function frame(id: number, type: string, payload: Record<string, unknown>): string {
  return `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(payload)}\n\n`
}

const calls: RecordedCall[] = []
let responses: Array<() => Response> = []

beforeEach(() => {
  calls.length = 0
  responses = []
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function installFetch(): void {
  vi.stubGlobal(
    'fetch',
    async (input: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url: String(input), headers, at: Date.now() })
      const next = responses.shift()
      return next ? next() : fakeResponse([])
    },
  )
}

const OPEN = { type: 'started', ts: '2026-11-29T12:00:00.000Z', runId: 'r1' }
const STEP = { type: 'step-done', ts: '2026-11-29T12:00:01.000Z', runId: 'r1', stepId: 'parse' }

describe('runEventsUrl', () => {
  it('asks the server to stream and encodes the run id', () => {
    expect(runEventsUrl('a/b')).toBe('/api/runs/a%2Fb/events?stream=true')
  })
})

describe('subscribeRunEvents', () => {
  it('delivers each frame and advances the cursor', async () => {
    installFetch()
    responses = [() => fakeResponse([frame(10, 'started', OPEN), frame(42, 'step-done', STEP)])]
    const lines: Array<{ raw: string; id: number | null }> = []
    const stream = subscribeRunEvents('r1', {
      onLine: (line) => lines.push({ raw: line.raw, id: line.id }),
      onStatus: () => {},
    })
    await vi.waitFor(() => expect(lines).toHaveLength(2))
    expect(stream.cursor()).toBe(42)
    expect(JSON.parse(lines[1]?.raw ?? '{}').stepId).toBe('parse')
    expect(calls[0]?.url).toBe('/api/runs/r1/events?stream=true')
    expect(calls[0]?.headers['Last-Event-ID']).toBeUndefined()
    stream.close()
  })

  it('resumes from the last delivered id after the stream drops', async () => {
    vi.useFakeTimers()
    installFetch()
    responses = [
      () => fakeResponse([frame(10, 'started', OPEN)]),
      () => fakeResponse([frame(77, 'step-done', STEP)]),
    ]
    const lines: string[] = []
    const statuses: string[] = []
    const stream = subscribeRunEvents(
      'r1',
      { onLine: (line) => lines.push(line.raw), onStatus: (status) => statuses.push(status) },
      { retryMs: 10 },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(lines).toHaveLength(1)
    expect(statuses[0]).toBe('open')
    // The connection ended without a terminal frame: the transport reports it and retries.
    expect(statuses).toContain('error')

    await vi.advanceTimersByTimeAsync(10)
    expect(calls).toHaveLength(2)
    expect(calls[1]?.headers['Last-Event-ID']).toBe('10')
    expect(lines).toHaveLength(2)
    expect(stream.cursor()).toBe(77)
    stream.close()
  })

  it('closes on a terminal frame without reconnecting', async () => {
    installFetch()
    const statuses: Array<[string, string | undefined]> = []
    const lines: string[] = []
    responses = [() => fakeResponse([frame(9, 'done', { type: 'done' }), frame(9, 'end', {})])]
    const stream = subscribeRunEvents(
      'r1',
      { onLine: (line) => lines.push(line.raw), onStatus: (s, d) => statuses.push([s, d]) },
      { retryMs: 5 },
    )
    await vi.waitFor(() => expect(stream.status()).toBe('closed'))
    // The `done` lifecycle event is still delivered before the stream stops.
    expect(lines).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls).toHaveLength(1)
    expect(stream.status()).toBe('closed')
  })

  it('reports a missing events file and stops instead of retrying forever', async () => {
    installFetch()
    responses = [() => fakeResponse([], { status: 404 })]
    const statuses: string[] = []
    const stream = subscribeRunEvents(
      'r1',
      { onLine: () => {}, onStatus: (status) => statuses.push(status) },
      { retryMs: 5 },
    )
    await vi.waitFor(() => expect(statuses).toContain('error'))
    expect(calls).toHaveLength(1)
    expect(stream.status()).toBe('error')
    stream.close()
  })

  it('retries a failed connect with growing backoff and stops when closed', async () => {
    vi.useFakeTimers()
    installFetch()
    // Every attempt fails, so the gaps between attempts are 10, 20, then the 25 ms cap.
    responses = Array.from({ length: 12 }, () => () => {
      throw new Error('network down')
    })
    const statuses: Array<[string, string | undefined]> = []
    const stream = subscribeRunEvents(
      'r1',
      {
        onLine: () => {},
        onStatus: (status, detail) => statuses.push([status, detail]),
      },
      { retryMs: 10, maxRetryMs: 25 },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveLength(1)
    expect(statuses).toEqual([['error', 'sse: network down']])
    await vi.advanceTimersByTimeAsync(200)
    const gaps = calls.slice(1).map((call, index) => call.at - (calls[index]?.at ?? call.at))
    expect(gaps.slice(0, 3)).toEqual([10, 20, 25])
    expect(Math.max(...gaps)).toBe(25)
    // One error per attempt, and never a false `open`.
    expect(statuses.filter(([status]) => status === 'error')).toHaveLength(calls.length)
    expect(statuses.filter(([status]) => status === 'open')).toHaveLength(0)

    stream.close()
    const settled = calls.length
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls.length).toBe(settled)
    expect(statuses.at(-1)?.[0]).toBe('closed')
  })

  it('resets the backoff after a connect that actually opened', async () => {
    vi.useFakeTimers()
    installFetch()
    responses = [
      () => {
        throw new Error('network down')
      },
      // Opens, delivers one frame, then the body ends: a fresh failure, so the wait is the base
      // delay again instead of the grown one.
      () => fakeResponse([frame(11, 'started', OPEN)]),
    ]
    const stream = subscribeRunEvents(
      'r1',
      { onLine: () => {}, onStatus: () => {} },
      { retryMs: 10, maxRetryMs: 25 },
    )
    await vi.advanceTimersByTimeAsync(10)
    expect(calls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(10)
    expect(calls).toHaveLength(3)
    expect(stream.cursor()).toBe(11)
    stream.close()
  })

  it('retry() reconnects immediately', async () => {
    vi.useFakeTimers()
    installFetch()
    responses = [
      () => {
        throw new Error('network down')
      },
      () => fakeResponse([frame(3, 'started', OPEN)]),
    ]
    const stream = subscribeRunEvents(
      'r1',
      { onLine: () => {}, onStatus: () => {} },
      { retryMs: 5000 },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveLength(1)
    stream.retry()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveLength(2)
    stream.close()
  })
})
