import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LiveFetch, type LiveStorage, type LiveTimings, createLiveTransport } from './live'

/** Let queued promise callbacks run under fake timers. */
async function settle(ticks = 12): Promise<void> {
  for (let tick = 0; tick < ticks; tick += 1) await Promise.resolve()
}

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

function snapshotFrame(
  id: number,
  runs: Array<{ id: string; state: string; rev: string }>,
): string {
  const event = {
    id,
    topic: 'runs',
    type: 'snapshot',
    data: { runs },
    ts: '2026-11-26T00:00:00.000Z',
  }
  return `id: ${id}\nevent: snapshot\ndata: ${JSON.stringify(event)}\n\n`
}

function streamOf(chunks: string[], { close = true } = {}): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encode(chunk))
      if (close) controller.close()
    },
  })
}

interface Call {
  url: URL
  init: RequestInit
}

interface FakeServer {
  calls: Call[]
  fetchImpl: LiveFetch
}

function fakeServer(
  handler: (url: URL, init: RequestInit, call: number) => Promise<Response>,
): FakeServer {
  const calls: Call[] = []
  return {
    calls,
    fetchImpl: async (input, init) => {
      calls.push({ url: new URL(input, 'http://localhost/'), init })
      return handler(new URL(input, 'http://localhost/'), init, calls.length)
    },
  }
}

function memoryStorage(
  initial: Record<string, string> = {},
): LiveStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

const TIMINGS: Partial<LiveTimings> = {
  retryMs: 100,
  upgradeMs: 1_000,
  offlineRetryMs: 5_000,
  sseFirstByteMs: 500,
  probeFirstByteMs: 200,
  pollTimeoutMs: 2_000,
  pollWaitSec: 1,
  failureThreshold: 2,
}

describe('live transport ladder', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts on sse and applies the first snapshot', async () => {
    const server = fakeServer(
      async () =>
        new Response(streamOf([snapshotFrame(1, [{ id: 'r1', state: 'running', rev: 'a' }])]), {
          status: 200,
        }),
    )
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage(),
      topics: ['runs'],
      timings: TIMINGS,
    })
    const seen: string[] = []
    transport.subscribe('runs', (event) => seen.push(event.topic))
    transport.start()
    await settle()

    expect(transport.state().tier).toBe('sse')
    expect(seen).toEqual(['runs'])
    expect(transport.state().since).toBe(1)
    expect(server.calls[0]?.url.pathname).toBe('/api/live/events')
    expect(server.calls[0]?.url.searchParams.get('topics')).toBe('runs')
    transport.stop()
  })

  it('keeps the live endpoints at the origin root under a nested studio route', async () => {
    // Regression: a relative base resolved against `/mt/p/<project>/` produced
    // `/mt/p/<project>/api/live/events` and 404'd, so live updates never arrived.
    const base = document.createElement('base')
    base.href = 'http://localhost/mt/p/sample1-tutorial/'
    document.head.append(base)
    try {
      const server = fakeServer(async () => new Response(streamOf([]), { status: 200 }))
      const transport = createLiveTransport({
        fetchImpl: server.fetchImpl,
        storage: memoryStorage(),
        topics: ['runs'],
        timings: TIMINGS,
      })
      transport.start()
      await settle()

      expect(server.calls[0]?.url.pathname).toBe('/api/live/events')
      transport.stop()
    } finally {
      base.remove()
    }
  })

  it('treats an sse stream that dies mid-stream as a failure and downgrades to poll', async () => {
    let setups = 0
    const server = fakeServer(async () => {
      setups += 1
      // First connection delivers a snapshot then closes; proxy keeps killing the retries.
      if (setups === 1) {
        return new Response(
          streamOf([snapshotFrame(1, [{ id: 'r1', state: 'running', rev: 'a' }])]),
          {
            status: 200,
          },
        )
      }
      if (setups === 2) return new Response(streamOf([''], { close: true }), { status: 200 })
      return new Promise<Response>(() => {})
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage(),
      timings: TIMINGS,
    })
    const ids: number[] = []
    transport.subscribe('runs', (event) => ids.push(event.id))
    transport.start()
    await settle()
    expect(ids).toEqual([1])
    expect(transport.state().lastError).toContain('stream ended')

    await vi.advanceTimersByTimeAsync(100)
    await settle()
    expect(transport.state().tier).toBe('poll')
    transport.stop()
  })

  it('downgrades to poll after the failure threshold and retries with backoff', async () => {
    const server = fakeServer(async () => {
      throw new Error('upgrade blocked')
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage(),
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    expect(transport.state().tier).toBe('sse')
    expect(transport.state().failures).toBe(1)

    await vi.advanceTimersByTimeAsync(100)
    await settle()
    expect(transport.state().tier).toBe('poll')
    expect(transport.state().lastError).toContain('upgrade blocked')
    transport.stop()
  })

  it('treats a buffered stream (no first byte) as an sse failure', async () => {
    const server = fakeServer(
      async () =>
        new Response(new ReadableStream<Uint8Array>({ start: () => {} }), { status: 200 }),
    )
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage(),
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    expect(transport.state().tier).toBe('sse')

    await vi.advanceTimersByTimeAsync(500)
    await settle()
    expect(transport.state().lastError).toContain('no data')
    transport.stop()
  })

  it('resumes the sticky tier from storage', async () => {
    const server = fakeServer(
      async () => new Response(JSON.stringify({ events: [], since: 0 }), { status: 200 }),
    )
    const storage = memoryStorage({ 'mt-live-tier': 'poll' })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage,
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    expect(transport.state().tier).toBe('poll')
    expect(server.calls[0]?.url.pathname).toBe('/api/live/poll')
    transport.stop()
  })

  it('applies poll events once and carries the cursor into the next poll', async () => {
    const server = fakeServer(async (url) => {
      const since = Number(url.searchParams.get('since'))
      if (since === 0) {
        return new Response(
          `{"events":[${JSON.stringify({ id: 1, topic: 'runs', type: 'snapshot', data: { runs: [] }, ts: 't' })}],"since":1}`,
          { status: 200 },
        )
      }
      return new Promise<Response>(() => {})
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage({ 'mt-live-tier': 'poll' }),
      timings: TIMINGS,
    })
    const ids: number[] = []
    transport.subscribe('runs', (event) => ids.push(event.id))
    transport.start()
    await settle()

    expect(ids).toEqual([1])
    expect(transport.state().since).toBe(1)
    const second = server.calls.at(-1)
    expect(second?.url.searchParams.get('since')).toBe('1')
    expect(second?.url.searchParams.get('wait')).toBe('1')
    transport.stop()
  })

  it('drops a duplicate event at or below the cursor', async () => {
    const duplicate = {
      id: 3,
      topic: 'runs',
      type: 'snapshot',
      data: { runs: [] },
      ts: 't',
    }
    let polls = 0
    const server = fakeServer(async () => {
      polls += 1
      if (polls <= 2)
        return new Response(JSON.stringify({ events: [duplicate], since: 3 }), { status: 200 })
      return new Promise<Response>(() => {})
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage({ 'mt-live-tier': 'poll' }),
      timings: TIMINGS,
    })
    let applied = 0
    transport.subscribe('runs', () => {
      applied += 1
    })
    transport.start()
    await settle()

    expect(applied).toBe(1)
    expect(server.calls[1]?.url.searchParams.get('since')).toBe('3')
    transport.stop()
  })

  it('resyncs when the server cursor moves backwards', async () => {
    const event = { id: 2, topic: 'runs', type: 'snapshot', data: { runs: [] }, ts: 't' }
    let polls = 0
    const server = fakeServer(async () => {
      polls += 1
      if (polls === 1)
        return new Response(JSON.stringify({ events: [event], since: 9 }), { status: 200 })
      if (polls === 2)
        return new Response(JSON.stringify({ events: [], since: 1 }), { status: 200 })
      if (polls === 3)
        return new Response(JSON.stringify({ events: [event], since: 2 }), { status: 200 })
      // Idle long-poll: the server holds the request open, so the client loop parks here.
      return new Promise<Response>(() => {})
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage({ 'mt-live-tier': 'poll' }),
      timings: TIMINGS,
    })
    let applied = 0
    transport.subscribe('runs', () => {
      applied += 1
    })
    transport.start()
    await settle(40)

    // The third response replays id 2 because the backwards cursor reset our `since`.
    expect(applied).toBe(2)
    expect(server.calls[2]?.url.searchParams.get('since')).toBe('0')
    transport.stop()
  })

  it('falls back to offline after repeated poll failures and retries poll later', async () => {
    let fail = true
    const server = fakeServer(async () => {
      if (fail) throw new Error('server down')
      return new Promise<Response>(() => {})
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage({ 'mt-live-tier': 'poll' }),
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    await vi.advanceTimersByTimeAsync(100)
    await settle()

    expect(transport.state().tier).toBe('offline')
    const calls = server.calls.length

    fail = false
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect(transport.state().tier).toBe('poll')
    expect(server.calls.length).toBe(calls + 1)
    transport.stop()
  })

  it('upgrades back to sse when the probe streams a snapshot', async () => {
    const server = fakeServer(async (url) => {
      if (url.pathname.endsWith('/poll')) return new Promise<Response>(() => {})
      return new Response(streamOf([snapshotFrame(5, [{ id: 'r1', state: 'done', rev: 'b' }])]), {
        status: 200,
      })
    })
    const storage = memoryStorage({ 'mt-live-tier': 'poll' })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage,
      timings: TIMINGS,
    })
    const ids: number[] = []
    transport.subscribe('runs', (event) => ids.push(event.id))
    transport.start()
    await settle()
    expect(transport.state().tier).toBe('poll')
    expect(transport.state().nextUpgradeAt).not.toBeNull()

    await vi.advanceTimersByTimeAsync(1_000)
    await settle()

    expect(transport.state().tier).toBe('sse')
    expect(transport.state().nextUpgradeAt).toBeNull()
    expect(ids).toEqual([5])
    expect(storage.data.get('mt-live-tier')).toBe('sse')
    transport.stop()
  })

  it('stays on poll when the upgrade probe fails', async () => {
    const server = fakeServer(async (url) => {
      if (url.pathname.endsWith('/poll')) return new Promise<Response>(() => {})
      throw new Error('still blocked')
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage({ 'mt-live-tier': 'poll' }),
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    await vi.advanceTimersByTimeAsync(1_000)
    await settle()

    expect(transport.state().tier).toBe('poll')
    expect(transport.state().lastError).toContain('still blocked')
    expect(transport.state().nextUpgradeAt).not.toBeNull()
    transport.stop()
  })

  it('stamps the time of the last applied event and reports it through onState', async () => {
    let clock = 1_000
    const server = fakeServer(async () => {
      clock = 2_500
      return new Response(
        streamOf([snapshotFrame(3, [{ id: 'r1', state: 'running', rev: 'a' }])], { close: false }),
        { status: 200 },
      )
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage(),
      timings: TIMINGS,
      now: () => clock,
    })
    const stamps: Array<number | null> = []
    transport.onState((state) => stamps.push(state.lastEventAt))
    expect(transport.state().lastEventAt).toBeNull()

    transport.start()
    await settle()

    expect(transport.state().lastEventAt).toBe(2_500)
    expect(stamps).toEqual([2_500])
    transport.stop()
  })

  it('force restarts the ladder at the chosen tier and forgets the probe error', async () => {
    const server = fakeServer(async () => new Promise<Response>(() => {}))
    const storage = memoryStorage({ 'mt-live-tier': 'poll' })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage,
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    // Upgrade probe fires at 1_000, its first-byte guard at +200 (probeFirstByteMs).
    await vi.advanceTimersByTimeAsync(1_200)
    await settle(4)
    expect(transport.state().tier).toBe('poll')
    expect(transport.state().lastError).toContain('no data')

    transport.force('sse')
    await settle()

    expect(transport.state().tier).toBe('sse')
    expect(transport.state().lastError).toBeNull()
    expect(transport.state().failures).toBe(0)
    expect(transport.state().nextUpgradeAt).toBeNull()
    expect(storage.data.get('mt-live-tier')).toBe('sse')
    transport.stop()
  })

  it('force to poll keeps the shared cursor and schedules the upgrade probe', async () => {
    const server = fakeServer(async (url) => {
      if (url.pathname.endsWith('/poll')) return new Promise<Response>(() => {})
      return new Response(
        streamOf([snapshotFrame(1, [{ id: 'r1', state: 'running', rev: 'a' }])], { close: false }),
        { status: 200 },
      )
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage(),
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    expect(transport.state().since).toBe(1)

    transport.force('poll')
    await settle()

    expect(transport.state().tier).toBe('poll')
    expect(transport.state().nextUpgradeAt).not.toBeNull()
    const poll = server.calls.find((call) => call.url.pathname.endsWith('/poll'))
    expect(poll?.url.searchParams.get('since')).toBe('1')
    transport.stop()
  })

  it('retry leaves offline for poll without waiting for the offline timer', async () => {
    let down = true
    const server = fakeServer(async () => {
      if (down) throw new Error('server down')
      return new Promise<Response>(() => {})
    })
    const transport = createLiveTransport({
      fetchImpl: server.fetchImpl,
      storage: memoryStorage({ 'mt-live-tier': 'poll' }),
      timings: TIMINGS,
    })
    transport.start()
    await settle()
    await vi.advanceTimersByTimeAsync(100)
    await settle()
    expect(transport.state().tier).toBe('offline')
    expect(transport.state().lastError).toContain('server down')

    down = false
    const calls = server.calls.length
    transport.retry()
    await settle()

    expect(transport.state().tier).toBe('poll')
    expect(transport.state().lastError).toBeNull()
    expect(server.calls.length).toBe(calls + 1)
    transport.stop()
  })
})
