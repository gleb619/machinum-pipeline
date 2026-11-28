import type { MetricsEvent, MetricsRunSummary } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { createSentrySink, parseSentryDsn } from '../src/sentry.js'

function event(overrides: Partial<MetricsEvent> = {}): MetricsEvent {
  return {
    runId: 'run-1',
    pipelineId: 'pipe',
    stepType: 'tool',
    stepName: 'tool-echo-1',
    toolName: 'echo',
    exchangeId: 'ex-1',
    startedAt: '2026-11-10T00:00:00.000Z',
    durationMs: 10,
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
  okCount: 0,
  errorCount: 1,
}

function capturingFetch() {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body),
    })
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  return { calls, fetchImpl }
}

describe('parseSentryDsn', () => {
  it('derives the envelope endpoint and auth parts', () => {
    expect(parseSentryDsn('https://public:secret@example.com/42')).toEqual({
      endpoint: 'https://example.com/api/42/envelope/',
      publicKey: 'public',
      secret: 'secret',
    })
  })

  it('rejects malformed DSNs', () => {
    expect(() => parseSentryDsn('https://example.com/42')).toThrow('missing a key')
  })
})

describe('createSentrySink', () => {
  it('sends a failure event with stage attribution and breadcrumbs', async () => {
    const { calls, fetchImpl } = capturingFetch()
    const sink = createSentrySink({
      dsn: 'https://key@example.com/7',
      environment: 'test',
      fetch: fetchImpl,
    })
    await sink.open()
    sink.accept(event())
    sink.accept(
      event({
        stepType: 'stage',
        stagePath: ['outer', 'parse'],
        outcome: 'error',
        errorMessage: 'parse exploded',
      }),
    )
    sink.acceptRun?.(summary)
    await sink.close()

    expect(calls).toHaveLength(2)
    expect(calls[0]?.url).toBe('https://example.com/api/7/envelope/')
    expect(calls[0]?.headers['X-Sentry-Auth']).toContain('sentry_key=key')
    const lines = calls[0]?.body.split('\n') ?? []
    const payload = JSON.parse(lines[2] ?? '{}') as {
      level: string
      tags: Record<string, string>
      breadcrumbs: { values: { message: string }[] }
      environment: string
    }
    expect(payload.level).toBe('error')
    expect(payload.tags.stage_path).toBe('outer/parse')
    expect(payload.environment).toBe('test')
    expect(payload.breadcrumbs.values.some((item) => item.message.includes('echo'))).toBe(true)

    const runPayload = JSON.parse((calls[1]?.body.split('\n')[2] ?? '{}') as string) as {
      message: { formatted: string }
    }
    expect(runPayload.message.formatted).toContain('1 failed step')
  })

  it('sends nothing for healthy runs', async () => {
    const { calls, fetchImpl } = capturingFetch()
    const sink = createSentrySink({ dsn: 'https://key@example.com/7', fetch: fetchImpl })
    sink.accept(event())
    sink.acceptRun?.({ ...summary, errorCount: 0, okCount: 1 })
    await sink.close()
    expect(calls).toHaveLength(0)
  })
})
