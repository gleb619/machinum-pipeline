import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSource, sourceUrl } from './source'

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sourceUrl', () => {
  it('sends the declared path as one encoded query parameter', () => {
    expect(sourceUrl('pipelines/books.ts')).toBe(
      '/api/pipelines/source?declared=pipelines%2Fbooks.ts',
    )
    expect(sourceUrl('./a b/c.ts')).toBe('/api/pipelines/source?declared=.%2Fa%20b%2Fc.ts')
  })
})

describe('fetchSource', () => {
  it('returns the declared, path and text from the API', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        response({ declared: 'pipelines/a.ts', path: '/p/a.ts', text: 'definePipeline()' }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const source = await fetchSource('pipelines/a.ts')

    expect(fetchMock).toHaveBeenCalledWith('/api/pipelines/source?declared=pipelines%2Fa.ts')
    expect(source).toEqual({
      declared: 'pipelines/a.ts',
      path: '/p/a.ts',
      text: 'definePipeline()',
    })
  })

  it('surfaces the server error message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ error: 'Pipeline not declared: x' }, 404)),
    )

    await expect(fetchSource('x')).rejects.toThrow('Pipeline not declared: x')
  })

  it('falls back to the HTTP status when the body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => {
          throw new SyntaxError('not json')
        },
      } as unknown as Response),
    )

    await expect(fetchSource('x')).rejects.toThrow('HTTP 500')
  })
})
