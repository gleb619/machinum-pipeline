import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { resetLiveRuns } from '../../server/utils/live-runs.js'

/**
 * T441 live transport: one multiplexed SSE feed and its long-poll twin, both driven by the same
 * event cursor over `.mt/runs` snapshots.
 */

interface LiveBody {
  events: Array<{ id: number; topic: string; type: string; data?: unknown }>
  since: number
}

interface Stream {
  received(): string
  until(needle: string, timeoutMs?: number): Promise<string>
  close(): Promise<void>
}

/** Keeps one SSE connection open so a test can wait for several successive frames. */
function openStream(response: Response): Stream {
  if (!response.body) throw new Error('response has no body')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  return {
    received: () => text,
    async until(needle, timeoutMs = 5_000) {
      const deadline = Date.now() + timeoutMs
      while (!text.includes(needle)) {
        const remaining = deadline - Date.now()
        if (remaining <= 0)
          throw new Error(`timed out waiting for ${needle}; got ${text.slice(-400)}`)
        const chunk = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`timed out waiting for ${needle}`)), remaining),
          ),
        ])
        if (chunk.done) throw new Error(`stream closed before ${needle}`)
        text += decoder.decode(chunk.value, { stream: true })
      }
      return text
    },
    async close() {
      await reader.cancel().catch(() => {})
    },
  }
}

async function writeRun(root: string, id: string, state: string): Promise<void> {
  const dir = join(root, '.mt', 'runs', id)
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'state.json'),
    JSON.stringify({ state, startedAt: '2026-11-26T00:00:00.000Z' }),
  )
}

async function poll(url: string): Promise<LiveBody> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toContain('no-store')
  return (await res.json()) as LiveBody
}

describe('live feed (T441)', () => {
  let dir: string
  let previousCwd: string
  let handle: BackendHandle
  let ambientToken: string | undefined

  beforeAll(async () => {
    previousCwd = process.cwd()
    dir = await mkdtemp(join(tmpdir(), 'mt-live-t441-'))
    // The suite runs unauthenticated; a token in the ambient environment would 401 every call.
    ambientToken = process.env.MT_SERVE_TOKEN
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    process.env.MT_LIVE_WATCH_MS = '40'
    process.env.MT_LIVE_SSE_HEARTBEAT_MS = '60'
    process.env.MT_LIVE_POLL_WAIT_MS = '1500'
    await writeRun(dir, 'run-a', 'running')
    process.chdir(dir)
    handle = await startBackend({ port: 0, host: '127.0.0.1' })
  })

  afterAll(async () => {
    await handle.close()
    resetLiveRuns()
    process.chdir(previousCwd)
    Reflect.deleteProperty(process.env, 'MT_LIVE_WATCH_MS')
    Reflect.deleteProperty(process.env, 'MT_LIVE_SSE_HEARTBEAT_MS')
    Reflect.deleteProperty(process.env, 'MT_LIVE_POLL_WAIT_MS')
    if (ambientToken !== undefined) process.env.MT_SERVE_TOKEN = ambientToken
    await rm(dir, { recursive: true, force: true })
  })

  it('streams the current snapshot and pushes one when a run appears', async () => {
    const res = await fetch(`${handle.url}/api/live/events?topics=runs`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    expect(res.headers.get('x-accel-buffering')).toBe('no')
    expect(res.headers.get('cache-control')).toContain('no-transform')

    const stream = openStream(res)
    try {
      const first = await stream.until('"id":"run-a"')
      expect(first).toMatch(/id: \d+\nevent: snapshot\ndata: \{/)
      const frame = JSON.parse(
        first
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .at(-1)
          ?.slice('data: '.length) ?? '{}',
      ) as { topic: string; data: { runs: Array<{ id: string }> } }
      expect(frame.topic).toBe('runs')
      expect(frame.data.runs.map((row) => row.id)).toContain('run-a')

      await writeRun(dir, 'run-b', 'pending')
      await stream.until('"id":"run-b"')
    } finally {
      await stream.close()
    }
  })

  it('sends heartbeat comments so proxies do not idle the stream out', async () => {
    const res = await fetch(`${handle.url}/api/live/events`)
    const stream = openStream(res)
    try {
      await stream.until(': heartbeat')
    } finally {
      await stream.close()
    }
  })

  it('serves the same cursor over long-poll and delivers a new snapshot within the wait', async () => {
    await writeRun(dir, 'run-c', 'running')
    // Let the shared ticker publish run-c before the baseline cursor is taken.
    const warmup = openStream(await fetch(`${handle.url}/api/live/events`))
    await warmup.until('"id":"run-c"')
    await warmup.close()

    const first = await poll(`${handle.url}/api/live/poll?since=0&wait=1`)
    expect(first.events.length).toBeGreaterThan(0)
    expect(first.events.at(-1)?.topic).toBe('runs')
    expect(first.since).toBeGreaterThan(0)

    const pending = poll(`${handle.url}/api/live/poll?since=${first.since}&wait=1`)
    await writeRun(dir, 'run-d', 'running')
    const next = await pending

    const ids = next.events.map((event) => JSON.stringify(event.data))
    expect(ids.some((payload) => payload.includes('"id":"run-d"'))).toBe(true)
    expect(next.since).toBeGreaterThan(first.since)
  })

  it('filters by topic and returns an empty batch for an unknown one', async () => {
    const started = Date.now()
    const body = await poll(`${handle.url}/api/live/poll?topics=other&since=0&wait=1`)
    expect(body.events).toEqual([])
    expect(Date.now() - started).toBeGreaterThanOrEqual(900)
  })

  it('answers a cursor ahead of the ring with the current snapshot and the server cursor', async () => {
    const body = await poll(`${handle.url}/api/live/poll?since=999999&wait=1`)
    expect(body.events).toHaveLength(1)
    expect(body.since).toBeLessThan(999999)
  })

  it('rejects non-GET on both endpoints', async () => {
    const events = await fetch(`${handle.url}/api/live/events`, { method: 'POST' })
    const longPoll = await fetch(`${handle.url}/api/live/poll`, { method: 'POST' })
    expect(events.status).toBe(405)
    expect(longPoll.status).toBe(405)
  })
})
