import { afterEach, describe, expect, it, vi } from 'vitest'
import { type PipelineExplanation, fetchExplanation } from './explain-api'

const explanation: PipelineExplanation = {
  schemaVersion: 1,
  command: 'mt explain',
  file: 'pipelines/demo.ts',
  project: { name: 'demo', root: '/tmp/demo' },
  runnable: {
    kind: 'pipeline',
    id: 'demo',
    pipelineCount: 1,
    pipelines: [
      {
        id: 'demo',
        retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
        onError: 'fail-run',
        stepCount: 0,
        steps: [],
      },
    ],
  },
  defaults: {
    retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
    onError: 'fail-run',
    concurrency: 4,
  },
  defaultsNote: 'note',
  warnings: [],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchExplanation', () => {
  it('encodes the declared path and returns the explanation', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ declared: 'pipelines/demo.ts', explanation }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const response = await fetchExplanation('pipelines/demo.ts')
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/pipelines/explain?declared=${encodeURIComponent('pipelines/demo.ts')}`,
    )
    expect(response.explanation.runnable.id).toBe('demo')
  })

  it('surfaces the server error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({ error: 'Pipeline not declared: nope.ts' }),
      }),
    )
    await expect(fetchExplanation('nope.ts')).rejects.toThrow('Pipeline not declared: nope.ts')
  })

  it('falls back to the HTTP status when the body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => {
          throw new Error('not json')
        },
      }),
    )
    await expect(fetchExplanation('demo.ts')).rejects.toThrow('HTTP 500')
  })
})
