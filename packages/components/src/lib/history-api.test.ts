import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearHistoryCache,
  fetchHistoryCommits,
  fetchHistoryDiff,
  fetchHistoryStatus,
  fetchSnapshotDiff,
  fetchSnapshots,
  restoreSnapshot,
} from './history-api'

function jsonResponse(body: unknown, init: { status?: number; etag?: string } = {}): Response {
  const status = init.status ?? 200
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'etag' ? (init.etag ?? null) : null),
    },
  } as unknown as Response
}

beforeEach(() => clearHistoryCache())
afterEach(() => vi.unstubAllGlobals())

describe('history-api', () => {
  it('builds query strings and returns the parsed body', async () => {
    const body = { available: true, head: 'abc', unborn: false, hasMore: false, commits: [] }
    const fetchMock = vi.fn(async () => jsonResponse(body))
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchHistoryCommits({ declared: 'pipelines/a.ts', limit: 30 })
    expect(result).toEqual(body)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/history/commits?declared=pipelines%2Fa.ts&limit=30',
      expect.objectContaining({ headers: {} }),
    )
  })

  it('omits empty params so the whole-project request stays bare', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ available: true }))
    vi.stubGlobal('fetch', fetchMock)

    await fetchHistoryDiff({ declared: null, to: 'abc' })
    expect(fetchMock).toHaveBeenCalledWith('/api/history/diff?to=abc', expect.anything())
  })

  it('revalidates with If-None-Match and reuses the cached body on 304', async () => {
    const body = { available: true, mode: 'git' }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(body, { etag: 'v1' }))
      .mockResolvedValueOnce(jsonResponse(null, { status: 304 }))
    vi.stubGlobal('fetch', fetchMock)

    const first = await fetchHistoryStatus()
    const second = await fetchHistoryStatus()
    expect(first).toEqual(body)
    expect(second).toEqual(body)
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/history/status',
      expect.objectContaining({ headers: { 'If-None-Match': 'v1' } }),
    )
  })

  it('resolves a 404 to a typed unavailable result instead of throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'no route' }, { status: 404 })),
    )
    const result = await fetchHistoryStatus()
    expect(result.available).toBe(false)
    if (!result.available) expect(result.reason).toBe('not-implemented')
  })

  it('passes an {available:false} body through unchanged', async () => {
    const body = { available: false, mode: 'off', reason: 'disabled', hint: 'MT_HISTORY=off' }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(body)),
    )
    await expect(fetchSnapshots({ declared: 'a.ts' })).resolves.toEqual(body)
  })

  it('throws the server error message on other non-OK statuses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'boom' }, { status: 500 })),
    )
    await expect(fetchHistoryStatus()).rejects.toThrow('boom')
  })

  it('forwards the abort signal to fetch', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ available: true }))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    await fetchSnapshotDiff({ declared: 'a.ts', id: 'x', against: 'prev' }, controller.signal)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/history/snapshots/diff?declared=a.ts&id=x&against=prev',
      expect.objectContaining({ signal: controller.signal }),
    )
  })

  it('posts a restore and maps a 409 to an inline-conflict result', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ ok: true, path: 'a.ts', id: 'new1', head: 'h2' }))
      .mockResolvedValueOnce(jsonResponse({ error: 'head moved', head: 'h3' }, { status: 409 }))
    vi.stubGlobal('fetch', fetchMock)

    const ok = await restoreSnapshot({ id: 's1', path: 'a.ts', expectedHead: 'h1' })
    expect(ok).toEqual({ ok: true, path: 'a.ts', id: 'new1', head: 'h2' })
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/history/snapshots/restore',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ id: 's1', path: 'a.ts', expectedHead: 'h1' }),
      }),
    )

    const conflict = await restoreSnapshot({ id: 's1', path: 'a.ts', expectedHead: 'h2' })
    expect(conflict).toEqual({ ok: false, error: 'head moved', head: 'h3' })
  })
})
