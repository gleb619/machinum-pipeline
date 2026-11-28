import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stageMetricsInterceptor } from '../src/metrics-stage.js'
import {
  BufferedMetricsRecorder,
  createMetricsRecorder,
  metricsSinksFromSettings,
  parseMetricsSinkSpecs,
  registerMetricsSink,
  registerMetricsSinkFactory,
  registeredMetricsSinkFactories,
  resetMetricsSinkFactories,
  resetMetricsSinks,
} from '../src/metrics.js'
import type {
  CreateMetricsRecorderOptions,
  MetricsEvent,
  MetricsRunSummary,
  MetricsSink,
  MetricsStore,
} from '../src/metrics.js'
import type { Logger } from '../src/types.js'
import { defineStage, wrap } from '../src/wrap.js'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mt-metrics-sinks-'))
})

afterEach(async () => {
  resetMetricsSinks()
  resetMetricsSinkFactories()
  await rm(dir, { recursive: true, force: true })
})

function event(overrides: Partial<MetricsEvent> = {}): MetricsEvent {
  return {
    runId: 'run-1',
    pipelineId: 'pipe',
    stepType: 'tool',
    stepName: 'tool-echo-1',
    toolName: 'echo',
    exchangeId: 'ex-1',
    startedAt: '2026-11-10T00:00:00.000Z',
    durationMs: 1,
    outcome: 'ok',
    ...overrides,
  }
}

function captureLogger(): { logger: Logger; warns: string[] } {
  const warns: string[] = []
  const logger: Logger = {
    info: () => {},
    warn: (message) => warns.push(message),
    error: () => {},
    debug: () => {},
  }
  return { logger, warns }
}

function fakeStore(): MetricsStore & { batches: MetricsEvent[][]; summaries: MetricsRunSummary[] } {
  const batches: MetricsEvent[][] = []
  const summaries: MetricsRunSummary[] = []
  return {
    dbPath: ':memory:',
    batches,
    summaries,
    recordEvents(events) {
      batches.push([...events])
    },
    upsertRunSummary(summary) {
      summaries.push(summary)
    },
    close() {},
  }
}

function options(
  overrides: Partial<CreateMetricsRecorderOptions> = {},
): CreateMetricsRecorderOptions {
  return {
    runId: 'run-1',
    pipelineId: 'pipe',
    dbPath: join(dir, 'metrics.db'),
    logger: captureLogger().logger,
    flushIntervalMs: 0,
    ...overrides,
  }
}

function memorySink(
  name = 'memory',
): MetricsSink & { events: MetricsEvent[]; summary?: MetricsRunSummary; closed: boolean } {
  const sink = {
    name,
    events: [] as MetricsEvent[],
    summary: undefined as MetricsRunSummary | undefined,
    closed: false,
    open() {},
    accept(item: MetricsEvent) {
      sink.events.push(item)
    },
    acceptRun(summary: MetricsRunSummary) {
      sink.summary = summary
    },
    close() {
      sink.closed = true
    },
  }
  return sink
}

describe('parseMetricsSinkSpecs', () => {
  it('parses names, options and ignores blanks', () => {
    expect(parseMetricsSinkSpecs('prometheus,sentry:dsn=x|env=y,,')).toEqual([
      { name: 'prometheus', options: [] },
      { name: 'sentry', options: ['dsn=x', 'env=y'] },
    ])
    expect(parseMetricsSinkSpecs(['otel', ' '])).toEqual([{ name: 'otel', options: [] }])
    expect(parseMetricsSinkSpecs(undefined)).toEqual([])
  })
})

describe('BufferedMetricsRecorder sink fan-out', () => {
  it('forwards every recorded event and the run summary, then closes sinks', async () => {
    const store = fakeStore()
    const sink = memorySink()
    const recorder = new BufferedMetricsRecorder(options(), store, [sink])
    recorder.record(event())
    recorder.record(event({ outcome: 'error' }))
    expect(sink.events).toHaveLength(2)
    await recorder.close()
    expect(sink.summary?.okCount).toBe(1)
    expect(sink.summary?.errorCount).toBe(1)
    expect(sink.closed).toBe(true)
    expect(store.batches).toHaveLength(1)
  })

  it('disables a throwing sink after the strike limit and keeps the run clean', async () => {
    const { logger, warns } = captureLogger()
    let calls = 0
    let closed = 0
    const broken: MetricsSink = {
      name: 'broken',
      open() {},
      accept() {
        calls++
        throw new Error('boom')
      },
      close() {
        closed++
      },
    }
    const recorder = new BufferedMetricsRecorder(
      options({ logger, sinkStrikeLimit: 3 }),
      fakeStore(),
      [broken],
    )
    recorder.record(event())
    recorder.record(event())
    recorder.record(event())
    recorder.record(event())
    expect(calls).toBe(3)
    expect(warns.some((line) => line.includes('disabled after 3'))).toBe(true)
    await recorder.close()
    expect(closed).toBeGreaterThanOrEqual(1)
  })

  it('isolates an async sink rejection from the run', async () => {
    const { logger, warns } = captureLogger()
    const ok = memorySink('ok')
    const broken: MetricsSink = {
      name: 'async-broken',
      open: async () => {},
      accept: async () => {
        throw new Error('nope')
      },
      close: async () => {},
    }
    const recorder = new BufferedMetricsRecorder(
      options({ logger, sinkStrikeLimit: 1 }),
      fakeStore(),
      [broken, ok],
    )
    recorder.record(event())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(warns.some((line) => line.includes('async-broken'))).toBe(true)
    expect(ok.events).toHaveLength(1)
    await recorder.close()
  })
})

describe('sink resolution', () => {
  it('resolves factories from MT_METRICS_SINKS and warns on unknown names', async () => {
    const { logger, warns } = captureLogger()
    const built = memorySink('built')
    registerMetricsSinkFactory('built', () => built)
    const recorder = await createMetricsRecorder(
      options({ logger, env: { MT_METRICS_SINKS: 'built,missing' } }),
    )
    expect(recorder).not.toBeNull()
    recorder?.record(event())
    expect(built.events).toHaveLength(1)
    expect(warns.some((line) => line.includes("'missing' is not registered"))).toBe(true)
    await recorder?.close()
  })

  it('merges programmatic sinks and reports registered factory names', () => {
    const sink = memorySink('manual')
    registerMetricsSink(sink)
    registerMetricsSinkFactory('otel', () => sink)
    expect(registeredMetricsSinkFactories()).toContain('otel')
  })

  it('reads mt.json metrics.sinks from settings', () => {
    expect(metricsSinksFromSettings({ metrics: { sinks: ['prometheus', 'otel'] } })).toEqual([
      'prometheus',
      'otel',
    ])
    expect(metricsSinksFromSettings({ 'metrics.sinks': 'sentry' })).toEqual(['sentry'])
    expect(metricsSinksFromSettings(undefined)).toEqual([])
  })
})

describe('stage metrics bridge', () => {
  it('records ok and error stage events with the full stage path', async () => {
    const events: MetricsEvent[] = []
    const chain = wrap<number, number, unknown>(
      'outer',
      defineStage('double', (value: number) => value * 2),
      defineStage('fail', () => {
        throw new Error('stage exploded')
      }),
    ).intercept(
      stageMetricsInterceptor((item) => events.push(item), {
        runId: 'run-1',
        pipelineId: 'pipe',
        stepName: 'tool-1',
        toolName: 'echo',
        exchangeId: 'ex-1',
      }),
    )
    await expect(chain(2, undefined)).rejects.toThrow("Stage 'outer/fail' failed")
    expect(events).toHaveLength(2)
    expect(events[0]?.outcome).toBe('ok')
    expect(events[0]?.stagePath).toEqual(['outer', 'double'])
    expect(events[1]?.outcome).toBe('error')
    expect(events[1]?.stagePath).toEqual(['outer', 'fail'])
    expect(events[1]?.errorMessage).toContain('stage exploded')
  })
})
