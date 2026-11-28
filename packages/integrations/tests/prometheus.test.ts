import type { MetricsEvent, MetricsRunSummary } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { PrometheusRegistry, createPrometheusSink } from '../src/prometheus.js'

function event(overrides: Partial<MetricsEvent> = {}): MetricsEvent {
  return {
    runId: 'run-1',
    pipelineId: 'pipe',
    stepType: 'tool',
    stepName: 'tool-echo-1',
    toolName: 'echo',
    exchangeId: 'ex-1',
    startedAt: '2026-11-10T00:00:00.000Z',
    durationMs: 120,
    outcome: 'ok',
    ...overrides,
  }
}

function summary(overrides: Partial<MetricsRunSummary> = {}): MetricsRunSummary {
  return {
    runId: 'run-1',
    pipelineId: 'pipe',
    startedAt: '2026-11-10T00:00:00.000Z',
    endedAt: '2026-11-10T00:00:02.000Z',
    durationMs: 2000,
    okCount: 2,
    errorCount: 0,
    ...overrides,
  }
}

describe('PrometheusRegistry', () => {
  it('renders counters, histograms and run metrics in text format', () => {
    const registry = new PrometheusRegistry({ buckets: [0.1, 1] })
    registry.observeEvent(event())
    registry.observeEvent(event({ outcome: 'error', durationMs: 500 }))
    registry.observeEvent(
      event({ stepType: 'stage', stagePath: ['outer', 'parse'], toolName: 'doc', durationMs: 5 }),
    )
    registry.observeRun(summary())
    const text = registry.render()
    expect(text).toContain('# TYPE mt_steps_total counter')
    expect(text).toContain(
      'mt_steps_total{outcome="ok",pipeline="pipe",step_type="tool",tool="echo"} 1',
    )
    expect(text).toContain(
      'mt_steps_total{outcome="error",pipeline="pipe",step_type="tool",tool="echo"} 1',
    )
    expect(text).toContain('stage_path="outer/parse"')
    expect(text).toContain('mt_step_duration_seconds_bucket')
    expect(text).toContain('le="+Inf"')
    expect(text).toContain(
      'mt_step_duration_seconds_sum{pipeline="pipe",step_type="tool",tool="echo"} 0.62',
    )
    expect(text).toContain('mt_runs_total{outcome="ok",pipeline="pipe"} 1')
    expect(text).toContain('mt_run_duration_seconds_count{pipeline="pipe"} 1')
  })

  it('escapes label values', () => {
    const registry = new PrometheusRegistry()
    registry.observeEvent(event({ pipelineId: 'a"b\\c\nd' }))
    expect(registry.render()).toContain('pipeline="a\\"b\\\\c\\nd"')
  })
})

describe('createPrometheusSink (pull)', () => {
  it('serves /metrics over the shared listener', async () => {
    const sink = createPrometheusSink({ host: '127.0.0.1', port: 0 })
    await sink.open()
    sink.accept(event())
    sink.acceptRun?.(summary())
    const port = sink.address()?.port
    expect(port).toBeGreaterThan(0)
    const response = await fetch(`http://127.0.0.1:${port}/metrics`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/plain')
    const text = await response.text()
    expect(text).toContain('mt_steps_total')
    expect(text).toContain('mt_runs_total')
    await sink.close()
    expect(sink.address()).toBeNull()
  })
})

describe('createPrometheusSink (push)', () => {
  it('PUTs the text exposition to the Pushgateway on close', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return new Response('ok', { status: 200 })
    }) as typeof fetch
    const sink = createPrometheusSink({
      mode: 'push',
      pushgatewayUrl: 'http://pushgateway:9091/',
      job: 'mt-test',
      fetch: fetchImpl,
    })
    await sink.open()
    sink.accept(event())
    await sink.close()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('http://pushgateway:9091/metrics/job/mt-test')
    expect(calls[0]?.init?.method).toBe('PUT')
    expect(String(calls[0]?.init?.body)).toContain('mt_steps_total')
  })

  it('throws when the Pushgateway rejects the push', async () => {
    const fetchImpl = (async () => new Response('no', { status: 500 })) as typeof fetch
    const sink = createPrometheusSink({
      mode: 'push',
      pushgatewayUrl: 'http://pushgateway:9091',
      fetch: fetchImpl,
    })
    await sink.open()
    await expect(sink.close()).rejects.toThrow('Pushgateway responded 500')
  })
})
