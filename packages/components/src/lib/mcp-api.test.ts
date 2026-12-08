import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MCP_SURFACE_TIMEOUT_MESSAGE, type McpSurface, fetchMcpSurface } from './mcp-api'
import { isOffline, resetOnlineState } from './online'

function surface(overrides: Partial<McpSurface> = {}): McpSurface {
  return {
    schemaVersion: 1,
    server: { name: 'mt-mcp', version: '0.1.0', protocolVersion: '2024-11-05' },
    transports: [],
    capabilities: { tools: true, resources: true, prompts: false },
    methods: [],
    tools: [],
    resources: [],
    prompts: [],
    client: { path: '.mcp.json', config: '{}' },
    configured: false,
    configFiles: [],
    configWarnings: [],
    ...overrides,
  }
}

function stubFetch(response: unknown, init: { ok?: boolean; status?: number } = {}) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => response,
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  resetOnlineState()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetOnlineState()
})

describe('fetchMcpSurface', () => {
  it('reads the surface through apiFetch with a 10 s timeout', async () => {
    const fetchMock = stubFetch(surface())

    await expect(fetchMcpSurface()).resolves.toEqual(surface())
    expect(fetchMock).toHaveBeenCalledWith('/api/mcp', { signal: expect.any(AbortSignal) })
  })

  it('marks the API down when the network fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(fetchMcpSurface()).rejects.toThrow('Failed to fetch')
    expect(isOffline.value).toBe(true)
  })

  it('reports a timeout instead of hanging', async () => {
    const timeout = Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout))

    await expect(fetchMcpSurface()).rejects.toThrow(MCP_SURFACE_TIMEOUT_MESSAGE)
  })

  it('keeps the HTTP status as the error text', async () => {
    stubFetch(null, { ok: false, status: 503 })

    await expect(fetchMcpSurface()).rejects.toThrow('HTTP 503')
  })

  it('rejects a payload with an unknown schema version', async () => {
    stubFetch({ ...surface(), schemaVersion: 2 })

    await expect(fetchMcpSurface()).rejects.toThrow('Unsupported MCP schema version: 2')
  })
})
