import type { MetricsEvent, MetricsRunSummary } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { createLangfuseSink } from '../src/langfuse.js'

function event(overrides: Partial<MetricsEvent> = {}): MetricsEvent {
  return {
    runId: 'run-1',
    pipelineId: 'pipe',
    stepType: 'tool',
    stepName: 'tool-translate-1',
    toolName: 'translate',
    exchangeId: 'ex-1',
    startedAt: '2026-11-10T00:00:00.000Z',
    durationMs: 50,
    outcome: 'ok',
    ...overrides,
  }
}

const summary: MetricsRunSummary = {
  runId: 'run-1',
  pipelineId: 'pipe',
  startedAt: '2026-11-10T00:00:00.000Z',
  endedAt: '2026-11-10T00:00:01.000Z',
  durationMs: 1000,
  okCount: 1,
  errorCount: 1,
}

describe('createLangfuseSink', () => {
  it('maps token-bearing calls to generations and the rest to spans', async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body),
      })
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const sink = createLangfuseSink({
      baseUrl: 'http://langfuse.local/',
      publicKey: 'pk',
      secretKey: 'sk',
      fetch: fetchImpl,
    })
    await sink.open()
    sink.accept(event({ tokens: 128 }))
    sink.accept(event({ exchangeId: 'ex-2', outcome: 'error', errorMessage: 'bad reply' }))
    sink.acceptRun?.(summary)
    await sink.close()

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('http://langfuse.local/api/public/ingestion')
    expect(calls[0]?.headers.Authorization).toMatch(/^Basic /)
    const batch = JSON.parse(calls[0]?.body ?? '{}') as {
      batch: { type: string; body: Record<string, unknown> }[]
    }
    expect(batch.batch.map((item) => item.type)).toEqual([
      'trace-create',
      'generation-create',
      'span-create',
      'trace-create',
    ])
    expect(batch.batch[1]?.body.usage).toEqual({ total: 128 })
    expect(batch.batch[2]?.body.level).toBe('ERROR')
    expect(batch.batch[2]?.body.statusMessage).toBe('bad reply')
    expect(batch.batch[3]?.body.output).toEqual({ errorCount: 1 })
  })

  it('surfaces ingestion failures', async () => {
    const fetchImpl = (async () => new Response('no', { status: 401 })) as typeof fetch
    const sink = createLangfuseSink({ publicKey: 'pk', secretKey: 'sk', fetch: fetchImpl })
    sink.accept(event())
    await expect(sink.close()).rejects.toThrow('Langfuse ingestion failed: 401')
  })
})
