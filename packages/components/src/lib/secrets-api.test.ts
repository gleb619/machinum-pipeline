import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSecrets } from './secrets-api'

const fetchMock = vi.fn()

function response(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('fetchSecrets', () => {
  it('loads the inventory from /api/secrets', async () => {
    const inventory = { schemaVersion: 1, backends: [], plaintext: [], warnings: [] }
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockResolvedValue(response(inventory))

    await expect(fetchSecrets()).resolves.toEqual(inventory)
    expect(fetchMock).toHaveBeenCalledWith('/api/secrets')
  })

  it('surfaces the server error message', async () => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockResolvedValue(response({ error: 'config is invalid' }, false))

    await expect(fetchSecrets()).rejects.toThrow('config is invalid')
  })

  it('falls back to the HTTP status for a non-JSON error body', async () => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => {
        throw new Error('not json')
      },
    } as unknown as Response)

    await expect(fetchSecrets()).rejects.toThrow('HTTP 503')
  })
})
