import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RUN_LOG_LEVEL_STORAGE_KEY,
  type ToolRunResult,
  fetchRouterPanel,
  listPipelines,
  listRuns,
  listWorkers,
  pauseRun,
  readRunLogLevel,
  resumeRun,
  runTool,
  savePipelineSource,
  startRun,
  stopRun,
  writeRunLogLevel,
} from './api'
import { isOffline, resetOnlineState } from './online'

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
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('listPipelines', () => {
  it('returns the pipeline list', async () => {
    const pipelines = [{ path: 'pipelines/a.ts', declared: 'a' }]
    const fetchMock = stubFetch(response(pipelines))

    await expect(listPipelines()).resolves.toEqual(pipelines)
    expect(fetchMock).toHaveBeenCalledWith('/api/pipelines')
  })

  it('throws the HTTP status for a failed response', async () => {
    stubFetch(response(null, { ok: false, status: 500 }))

    await expect(listPipelines()).rejects.toThrow('HTTP 500')
  })

  it('rethrows a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    await expect(listPipelines()).rejects.toThrow('offline')
  })
})

describe('savePipelineSource', () => {
  const saved = { declared: 'pipelines/a.ts', path: '/p/a.ts', text: 'definePipeline()\n' }

  it('PUTs JSON text to the declared source route', async () => {
    const fetchMock = stubFetch(response(saved))

    await expect(savePipelineSource('pipelines/a.ts', 'definePipeline()\n')).resolves.toEqual(saved)
    expect(fetchMock).toHaveBeenCalledWith('/api/pipelines/source?declared=pipelines%2Fa.ts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'definePipeline()\n' }),
    })
  })

  it('surfaces the JSON error message', async () => {
    stubFetch(
      response({ error: 'Pipeline not declared: pipelines/x.ts' }, { ok: false, status: 404 }),
    )

    await expect(savePipelineSource('pipelines/x.ts', '')).rejects.toThrow(
      'Pipeline not declared: pipelines/x.ts',
    )
  })

  it('falls back to the HTTP status for a non-JSON error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => {
          throw new SyntaxError('not json')
        },
      }),
    )

    await expect(savePipelineSource('pipelines/a.ts', '')).rejects.toThrow('HTTP 500')
  })
})

describe('runTool', () => {
  const result: ToolRunResult = {
    id: 'tool-1',
    toolName: 'upper',
    pipelineId: 'demo',
    toolVersion: '1.0.0',
    output: { id: 'ex-1', variables: [] },
    durationMs: 4,
    inputBytes: 12,
    outputBytes: 30,
    logCount: 1,
    logs: ['[INFO] upper invoked'],
  }

  it('POSTs the declared/toolName/input envelope to /api/tools/run', async () => {
    const fetchMock = stubFetch(response(result))

    const body = await runTool({
      declared: 'samples/demo.ts',
      toolName: 'upper',
      input: { item: 'x' },
    })
    // The metrics the drawer's phase-2 summary reads survive the round-trip.
    expect(body).toEqual(result)
    expect(body.inputBytes).toBe(12)
    expect(body.outputBytes).toBe(30)
    expect(body.logCount).toBe(1)
    expect(body.toolVersion).toBe('1.0.0')
    expect(fetchMock).toHaveBeenCalledWith('/api/tools/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        declared: 'samples/demo.ts',
        toolName: 'upper',
        input: { item: 'x' },
      }),
    })
  })

  it('includes pipelineName only when it is non-empty', async () => {
    const fetchMock = stubFetch(response(result), response(result))

    await runTool({ declared: 'a.ts', pipelineName: 'stats', toolName: 'upper', input: {} })
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      declared: 'a.ts',
      pipelineName: 'stats',
      toolName: 'upper',
      input: {},
    })

    await runTool({ declared: 'a.ts', pipelineName: '   ', toolName: 'upper', input: {} })
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).not.toHaveProperty(
      'pipelineName',
    )
  })

  it('surfaces the precise server message on failure', async () => {
    stubFetch(
      response(null, {
        ok: false,
        status: 500,
        text: JSON.stringify({
          statusCode: 500,
          statusMessage: 'Server Error',
          message: "Tool 'upper' failed: kaboom",
        }),
      }),
    )

    await expect(runTool({ declared: 'a.ts', toolName: 'upper', input: {} })).rejects.toThrow(
      "Tool 'upper' failed: kaboom",
    )
  })
})

describe('listRuns', () => {
  it('returns the run list', async () => {
    const runs = [{ id: 'r1', state: 'running' }]
    stubFetch(response(runs))

    await expect(listRuns()).resolves.toEqual(runs)
  })

  it('returns null on a failed response so the caller keeps its list', async () => {
    stubFetch(response(null, { ok: false, status: 503 }))

    await expect(listRuns()).resolves.toBeNull()
  })

  it('returns null on a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    await expect(listRuns()).resolves.toBeNull()
  })
})

describe('run actions', () => {
  it('starts a run with the declared pipeline', async () => {
    const fetchMock = stubFetch(response({ runId: 'r7' }))

    await expect(startRun('pipeline.ts')).resolves.toEqual({ runId: 'r7' })
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipeline: 'pipeline.ts' }),
    })
  })

  it('selects one process child through pipelineName', async () => {
    const fetchMock = stubFetch(response({ runId: 'r8' }))

    await expect(startRun('pipeline.ts', { pipelineName: 'stats' })).resolves.toEqual({
      runId: 'r8',
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipeline: 'pipeline.ts', pipelineName: 'stats' }),
    })
  })

  it('passes through every process child id and the shared family', async () => {
    const started = {
      runId: 'dac5ffcf-20261127-blue-khec',
      runIds: ['dac5ffcf-20261127-blue-khec', 'dac5ffcf-20261127-red-abcd'],
      family: 'dac5ffcf',
      pipelineId: 'books',
      pipelineName: 'books',
    }
    stubFetch(response(started))

    await expect(startRun('process.ts')).resolves.toEqual(started)
  })

  it('omits an empty pipelineName so the body keeps its original shape', async () => {
    const fetchMock = stubFetch(response({ runId: 'r9' }))

    await startRun('pipeline.ts', { pipelineName: '  ' })
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipeline: 'pipeline.ts' }),
    })
  })

  it('surfaces the server error text', async () => {
    stubFetch(response(null, { ok: false, status: 409, text: 'run already active' }))

    await expect(startRun('pipeline.ts')).rejects.toThrow('run already active')
  })

  it('prefers a specific h3 message over the generic Server Error status', async () => {
    stubFetch(
      response(null, {
        ok: false,
        status: 500,
        text: JSON.stringify({
          statusCode: 500,
          statusMessage: 'Server Error',
          message: 'Vault entry "openrouter-loop": secrets store not found',
        }),
      }),
    )

    await expect(startRun('pipeline.ts')).rejects.toThrow('Vault entry "openrouter-loop"')
  })

  it('falls back to the HTTP status when the body is empty', async () => {
    stubFetch(response(null, { ok: false, status: 500 }))

    await expect(startRun('pipeline.ts')).rejects.toThrow('HTTP 500')
  })

  it('posts pause, resume and stop for the run id', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(null))
    vi.stubGlobal('fetch', fetchMock)

    await pauseRun('r1')
    await resumeRun('r1')
    await stopRun('r1')
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/runs/r1/pause', { method: 'POST' })
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/runs/r1/resume', { method: 'POST' })
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/runs/r1/stop', { method: 'POST' })
  })

  it('throws on a failed pause', async () => {
    stubFetch(response(null, { ok: false, status: 404, text: 'no such run' }))

    await expect(pauseRun('r1')).rejects.toThrow('no such run')
  })
})

describe('listWorkers', () => {
  const record = {
    id: 'w1',
    name: 'borispc3',
    tags: ['gpu'],
    status: 'online',
    registeredAt: '2026-01-02T03:04:05Z',
    lastSeen: '2026-01-02T03:05:05Z',
    runs: ['r1'],
  }

  it('returns the registered workers', async () => {
    const fetchMock = stubFetch(response([record]))

    await expect(listWorkers()).resolves.toEqual([record])
    expect(fetchMock).toHaveBeenCalledWith('/api/workers')
  })

  it('throws the HTTP status for a failed response', async () => {
    stubFetch(response(null, { ok: false, status: 503 }))

    await expect(listWorkers()).rejects.toThrow('HTTP 503')
  })
})

describe('fetchRouterPanel', () => {
  const dashboard = {
    today: { calls: 1, totalCost: 0.5 },
    month: { calls: 10, totalCost: 5 },
    budgetRemaining: 4.5,
    budgetLimit: 5,
    clientBudgetLimit: null,
  }
  const pool = {
    mockMode: false,
    totalKeys: 2,
    activeKeys: 2,
    rateLimitedKeys: 0,
    blockedKeys: 0,
    upstreams: [],
  }
  const entries = [
    {
      timestamp: '2026-01-02T03:04:05Z',
      model: 'm',
      promptTokens: 1,
      completionTokens: 2,
      cost: 0.1,
    },
  ]

  it('returns dashboard, pool and logs', async () => {
    stubFetch(response(dashboard), response(pool), response({ entries }))

    await expect(fetchRouterPanel('secret')).resolves.toEqual({ dashboard, pool, logs: entries })
  })

  it('sends the bearer token on every request', async () => {
    const fetchMock = stubFetch(response(dashboard), response(pool), response({ entries }))

    await fetchRouterPanel(' secret ')
    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toEqual({ headers: { Authorization: 'Bearer secret' } })
    }
  })

  it('omits the Authorization header without a token', async () => {
    const fetchMock = stubFetch(response(dashboard), response(pool), response({ entries }))

    await fetchRouterPanel('  ')
    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toEqual({ headers: {} })
    }
  })

  it('maps a 401 to the router token error', async () => {
    stubFetch(response(null, { ok: false, status: 401 }), response(pool), response({ entries }))

    await expect(fetchRouterPanel('')).rejects.toThrow('Router token required or invalid')
  })

  it('throws the HTTP status for other failures', async () => {
    stubFetch(
      response(dashboard),
      response(null, { ok: false, status: 502 }),
      response({ entries }),
    )

    await expect(fetchRouterPanel('')).rejects.toThrow('HTTP 200')
  })

  it('rethrows a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    await expect(fetchRouterPanel('')).rejects.toThrow('offline')
  })
})

describe('next-run log level', () => {
  it('reads, validates and clears the stored level', () => {
    expect(readRunLogLevel()).toBeNull()
    writeRunLogLevel('debug')
    expect(readRunLogLevel()).toBe('debug')
    expect(localStorage.getItem(RUN_LOG_LEVEL_STORAGE_KEY)).toBe('debug')

    localStorage.setItem(RUN_LOG_LEVEL_STORAGE_KEY, 'verbose')
    expect(readRunLogLevel()).toBeNull()

    writeRunLogLevel(null)
    expect(localStorage.getItem(RUN_LOG_LEVEL_STORAGE_KEY)).toBeNull()
  })

  it('sends the stored level with every studio run', async () => {
    writeRunLogLevel('warn')
    const fetchMock = stubFetch(response({ runId: 'r10' }))

    await expect(startRun('pipeline.ts')).resolves.toEqual({ runId: 'r10' })
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipeline: 'pipeline.ts', logLevel: 'warn' }),
    })
  })

  it('lets an explicit caller override the stored level', async () => {
    writeRunLogLevel('warn')
    const fetchMock = stubFetch(response({ runId: 'r11' }))

    await startRun('pipeline.ts', { logLevel: 'silent' })
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipeline: 'pipeline.ts', logLevel: 'silent' }),
    })
  })

  it('keeps the request body unchanged when no level is stored', async () => {
    const fetchMock = stubFetch(response({ runId: 'r12' }))

    await startRun('pipeline.ts')
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipeline: 'pipeline.ts' }),
    })
  })
})

describe('offline signal (T401)', () => {
  beforeEach(() => {
    resetOnlineState()
  })

  afterEach(() => {
    resetOnlineState()
  })

  it('marks the API down on a 5xx and up again on the next success', async () => {
    stubFetch(response(null, { ok: false, status: 500 }))
    await expect(listPipelines()).rejects.toThrow('HTTP 500')
    expect(isOffline.value).toBe(true)

    stubFetch(response([]))
    await listPipelines()
    expect(isOffline.value).toBe(false)
  })

  it('stays online for a 4xx: the server answered, the caller shows the error', async () => {
    stubFetch(response(null, { ok: false, status: 404 }))
    await expect(listPipelines()).rejects.toThrow('HTTP 404')
    expect(isOffline.value).toBe(false)
  })

  it('marks the API down on a network failure and listRuns keeps its silent-null contract', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
    await expect(listRuns()).resolves.toBeNull()
    expect(isOffline.value).toBe(true)
  })
})
