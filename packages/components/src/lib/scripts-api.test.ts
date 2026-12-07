import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SCRIPT_LIST_TIMEOUT_MS,
  type ScriptRunSnapshot,
  isScriptListTimeout,
  listScripts,
  readScriptRun,
  startScript,
  stopScript,
} from './scripts-api'

interface MockResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}

function response(body: unknown, init: { ok?: boolean; status?: number; text?: string } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
    text: async () => init.text ?? '',
  } satisfies MockResponse
}

function stubFetch(...responses: MockResponse[]) {
  const fetchMock = vi.fn()
  for (const res of responses) fetchMock.mockResolvedValueOnce(res)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** A fetch that never answers on its own and fails with the signal's reason on abort. */
function hangingFetch(): void {
  vi.stubGlobal(
    'fetch',
    (_input: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal
        signal?.addEventListener('abort', () => reject(signal.reason))
      }),
  )
}

describe('listScripts', () => {
  it('unwraps the scripts array', async () => {
    const scripts = [
      { name: 'build', command: 'tsc -p .' },
      { name: 'test', command: 'vitest run' },
    ]
    const fetchMock = stubFetch(response({ scripts }))

    await expect(listScripts()).resolves.toEqual(scripts)
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts', { signal: expect.any(AbortSignal) })
  })

  it('throws the HTTP status for a failed response', async () => {
    stubFetch(response(null, { ok: false, status: 500 }))

    await expect(listScripts()).rejects.toThrow('HTTP 500')
  })

  it('gives up after ten seconds with a timeout error', async () => {
    hangingFetch()
    vi.useFakeTimers()

    const rejected = expect(listScripts()).rejects.toSatisfy(isScriptListTimeout)
    await vi.advanceTimersByTimeAsync(SCRIPT_LIST_TIMEOUT_MS)
    await rejected
  })

  it('forwards a caller abort to the request', async () => {
    hangingFetch()
    const controller = new AbortController()

    const pending = listScripts(controller.signal)
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('startScript', () => {
  const started = {
    id: 's1',
    name: 'build',
    command: 'pnpm run build',
    startedAt: '2026-11-27T10:00:00.000Z',
    status: 'running',
  }

  it('POSTs the script name', async () => {
    const fetchMock = stubFetch(response(started))

    await expect(startScript('build')).resolves.toEqual(started)
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'build' }),
    })
  })

  it('surfaces the 409 statusMessage', async () => {
    stubFetch(
      response(null, {
        ok: false,
        status: 409,
        text: JSON.stringify({
          statusCode: 409,
          statusMessage: "Script 'build' is already running",
        }),
      }),
    )

    await expect(startScript('build')).rejects.toThrow("Script 'build' is already running")
  })
})

describe('readScriptRun', () => {
  const snapshot: ScriptRunSnapshot = {
    id: 's1',
    name: 'build',
    command: 'pnpm run build',
    status: 'running',
    exitCode: null,
    startedAt: '2026-11-27T10:00:00.000Z',
    lines: [{ seq: 1, stream: 'stdout', text: 'hi', at: '2026-11-27T10:00:01.000Z' }],
    nextSince: 1,
  }

  it('reads the snapshot without a cursor', async () => {
    const fetchMock = stubFetch(response(snapshot))

    await expect(readScriptRun('s1')).resolves.toEqual(snapshot)
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts/s1')
  })

  it('adds the since cursor and encodes the id', async () => {
    const fetchMock = stubFetch(response(snapshot))

    await readScriptRun('s 1', 7)
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts/s%201?since=7')
  })

  it('surfaces a 404 statusMessage', async () => {
    stubFetch(
      response(null, {
        ok: false,
        status: 404,
        text: JSON.stringify({ statusCode: 404, statusMessage: 'Script run not found' }),
      }),
    )

    await expect(readScriptRun('nope')).rejects.toThrow('Script run not found')
  })
})

describe('stopScript', () => {
  it('POSTs to the stop route and returns the final snapshot', async () => {
    const stopped: ScriptRunSnapshot = {
      id: 's1',
      name: 'build',
      command: 'pnpm run build',
      status: 'stopped',
      exitCode: null,
      startedAt: '2026-11-27T10:00:00.000Z',
      endedAt: '2026-11-27T10:00:05.000Z',
      lines: [],
      nextSince: 3,
    }
    const fetchMock = stubFetch(response(stopped))

    await expect(stopScript('s1')).resolves.toEqual(stopped)
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts/s1/stop', { method: 'POST' })
  })

  it('throws the server message on failure', async () => {
    stubFetch(response(null, { ok: false, status: 500, text: 'boom' }))

    await expect(stopScript('s1')).rejects.toThrow('boom')
  })
})
