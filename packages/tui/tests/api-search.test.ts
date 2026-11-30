import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSearch, rebuildSearchIndex } from '../src/api/search.js'

const BASE = 'http://127.0.0.1:3123'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchSearch', () => {
  it('queries the index with the query and limit', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        tookMs: 1,
        degraded: false,
        index: { version: 1, builtAt: '2026-01-01T00:00:00.000Z', docCount: 1 },
        results: [],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const outcome = await fetchSearch(BASE, 'salt', { limit: 5 })

    const url = fetchMock.mock.calls[0]?.[0] as URL
    expect(url.pathname).toBe('/api/search')
    expect(url.searchParams.get('q')).toBe('salt')
    expect(url.searchParams.get('limit')).toBe('5')
    expect(outcome.status).toBe('ok')
  })

  it('asks for recent documents without a blank q', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        tookMs: 0,
        degraded: false,
        index: { version: 1, builtAt: '2026-01-01T00:00:00.000Z', docCount: 0 },
        results: [],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await fetchSearch(BASE, '', { recent: true })

    const url = fetchMock.mock.calls[0]?.[0] as URL
    expect(url.searchParams.has('q')).toBe(false)
    expect(url.searchParams.get('recent')).toBe('1')
  })

  it('treats 404 as a missing index', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: 'Index not built' }, 404)),
    )
    expect(await fetchSearch(BASE, 'x')).toEqual({ status: 'not-built' })
  })

  it('reports an HTTP failure as an error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 500)))
    expect(await fetchSearch(BASE, 'x')).toEqual({
      status: 'error',
      message: 'Search failed (500)',
    })
  })

  it('reports a transport failure instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')))
    expect(await fetchSearch(BASE, 'x')).toEqual({
      status: 'error',
      message: 'ECONNREFUSED',
    })
  })
})

describe('rebuildSearchIndex', () => {
  it('posts the optional pipeline and returns the run id', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ runId: 'run-9' }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await rebuildSearchIndex(BASE, 'pipelines/search-index.ts')).toEqual({
      runId: 'run-9',
    })
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ pipeline: 'pipelines/search-index.ts' }))
  })

  it('throws when no index pipeline is declared', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 404)))
    await expect(rebuildSearchIndex(BASE)).rejects.toThrow('Rebuild failed (404)')
  })
})
