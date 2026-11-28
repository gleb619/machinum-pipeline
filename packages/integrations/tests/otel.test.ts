import type { MetricsEvent, MetricsRunSummary } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { buildOtelMetrics, buildOtelTraces, createOtelSink } from '../src/otel.js'

function event(overrides: Partial<MetricsEvent> = {}): MetricsEvent {
  return {
    runId: 'run-1',
    pipelineId: 'pipe',
    stepType: 'tool',
    stepName: 'tool-echo-1',
    toolName: 'echo',
    exchangeId: 'ex-1',
    startedAt: '2026-11-10T00:00:00.000Z',
    durationMs: 250,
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

describe('buildOtelMetrics', () => {
  it('maps events to histogram, counter and token series', () => {
    const payload = buildOtelMetrics(
      [event({ tokens: 42 }), event({ outcome: 'error', errorMessage: 'bad' })],
      'mt-test',
    ) as {
      resourceMetrics: {
        resource: { attributes: { value: { stringValue: string } }[] }
        scopeMetrics: {
          metrics: {
            name: string
            histogram?: { dataPoints: unknown[] }
            sum?: { dataPoints: unknown[] }
          }[]
        }[]
      }[]
    }
    const resource = payload.resourceMetrics[0]
    expect(resource?.resource.attributes[0]?.value.stringValue).toBe('mt-test')
    const metrics = resource?.scopeMetrics[0]?.metrics ?? []
    expect(metrics.map((metric) => metric.name)).toEqual([
      'mt.step.duration',
      'mt.steps',
      'mt.step.tokens',
    ])
    expect(metrics[0]?.histogram?.dataPoints).toHaveLength(2)
    expect(metrics[2]?.sum?.dataPoints).toHaveLength(1)
    expect(buildOtelMetrics([], 'mt-test')).toBeNull()
  })
})

describe('buildOtelTraces', () => {
  it('returns resourceSpans with finished spans', () => {
    const payload = buildOtelTraces(
      [
        {
          traceId: 'a'.repeat(32),
          spanId: 'b'.repeat(16),
          name: 'tool:echo',
          startTimeUnixNano: '1',
          endTimeUnixNano: '2',
          attributes: [],
          status: { code: 1 },
        },
      ],
      'mt-test',
    ) as { resourceSpans: { scopeSpans: { spans: unknown[] }[] }[] }
    expect(payload.resourceSpans[0]?.scopeSpans[0]?.spans).toHaveLength(1)
    expect(buildOtelTraces([], 'mt-test')).toBeNull()
  })
})

describe('createOtelSink', () => {
  it('batches events into /v1/metrics and /v1/traces on close', async () => {
    const calls: { url: string; body: string; headers: Record<string, string> }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: String(init?.body),
        headers: (init?.headers ?? {}) as Record<string, string>,
      })
      return new Response('ok', { status: 200 })
    }) as typeof fetch
    const sink = createOtelSink({
      endpoint: 'http://collector:4318/',
      serviceName: 'mt-test',
      headers: { 'x-api-key': 'secret' },
      fetch: fetchImpl,
      flushIntervalMs: 0,
    })
    await sink.open()
    sink.accept(event())
    sink.accept(event({ stepType: 'stage', stagePath: ['outer', 'parse'], outcome: 'error' }))
    sink.acceptRun?.(summary)
    await sink.close()

    expect(calls.map((call) => call.url)).toEqual([
      'http://collector:4318/v1/metrics',
      'http://collector:4318/v1/traces',
    ])
    expect(calls[0]?.headers['x-api-key']).toBe('secret')
    const traces = JSON.parse(calls[1]?.body ?? '{}') as {
      resourceSpans: { scopeSpans: { spans: { name: string; status: { code: number } }[] }[] }[]
    }
    const spans = traces.resourceSpans[0]?.scopeSpans[0]?.spans ?? []
    expect(spans).toHaveLength(3)
    expect(spans.some((span) => span.name === 'run:pipe')).toBe(true)
    expect(spans.some((span) => span.status.code === 2)).toBe(true)
  })

  it('surfaces export failures so the bus circuit breaker can trip', async () => {
    const fetchImpl = (async () => new Response('bad', { status: 503 })) as typeof fetch
    const sink = createOtelSink({ fetch: fetchImpl, flushIntervalMs: 0 })
    await sink.open()
    sink.accept(event())
    await expect(sink.close()).rejects.toThrow('OTLP export')
  })
})
