import type {
  Logger,
  MetricsEvent,
  MetricsRunSummary,
  MetricsSink,
  MetricsSinkConfig,
} from '@mt/core'
import { envValue, hashId, numberValue, parseHeaders, unixNanos, unixNanosAfter } from './config.js'

/**
 * OpenTelemetry exporter (OTLP/HTTP + JSON). No `@opentelemetry/*` dependency:
 * the OTLP wire format is a stable public spec, so the sink posts plain JSON to
 * a Collector (`/v1/metrics`, `/v1/traces`). Runs become traces, each tool /
 * stage invocation becomes a span; metrics use delta sums + histograms.
 */

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300]
const SCOPE = { name: '@mt/integrations', version: '0.1.0' }

type Attr = { key: string; value: Record<string, string | number | boolean> }

export interface OtelSinkOptions {
  /** Base endpoint, e.g. `http://127.0.0.1:4318`. */
  endpoint?: string
  headers?: Record<string, string>
  serviceName?: string
  fetch?: typeof fetch
  logger?: Logger
  batchSize?: number
  flushIntervalMs?: number
}

interface PendingSpan {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  startTimeUnixNano: string
  endTimeUnixNano: string
  attributes: Attr[]
  status: { code: number; message?: string }
}

function stringAttr(key: string, value: string): Attr {
  return { key, value: { stringValue: value } }
}

function eventAttributes(event: MetricsEvent): Attr[] {
  const attrs = [
    stringAttr('mt.run_id', event.runId),
    stringAttr('mt.pipeline', event.pipelineId),
    stringAttr('mt.step_type', event.stepType),
    stringAttr('mt.step', event.stepName),
    stringAttr('mt.tool', event.toolName),
    stringAttr('mt.outcome', event.outcome),
  ]
  if (event.exchangeId !== '') attrs.push(stringAttr('mt.exchange_id', event.exchangeId))
  if (event.stagePath !== undefined)
    attrs.push(stringAttr('mt.stage_path', event.stagePath.join('/')))
  return attrs
}

function eventSpan(event: MetricsEvent): PendingSpan {
  const name = event.stagePath ? event.stagePath.join('/') : `${event.stepType}:${event.toolName}`
  const span: PendingSpan = {
    traceId: hashId(event.runId, 32),
    spanId: hashId(
      `${event.runId}|${event.exchangeId}|${event.stepName}|${event.stagePath?.join('/') ?? ''}|${event.startedAt}`,
      16,
    ),
    name,
    startTimeUnixNano: unixNanos(event.startedAt),
    endTimeUnixNano: unixNanosAfter(event.startedAt, event.durationMs),
    attributes: eventAttributes(event),
    status:
      event.outcome === 'error'
        ? { code: 2, ...(event.errorMessage ? { message: event.errorMessage } : {}) }
        : { code: 1 },
  }
  return span
}

/** Build one OTLP `resourceMetrics` payload for a batch. */
export function buildOtelMetrics(events: readonly MetricsEvent[], serviceName: string): unknown {
  if (events.length === 0) return null
  const histograms = events.map((event) => {
    const seconds = event.durationMs / 1000
    return {
      attributes: eventAttributes(event),
      startTimeUnixNano: unixNanos(event.startedAt),
      timeUnixNano: unixNanosAfter(event.startedAt, event.durationMs),
      count: '1',
      sum: seconds,
      bucketCounts: [...BUCKETS.map((bound) => (seconds <= bound ? '1' : '0')), '1'],
      explicitBounds: BUCKETS,
    }
  })
  const sums = events.map((event) => ({
    attributes: eventAttributes(event),
    startTimeUnixNano: unixNanos(event.startedAt),
    timeUnixNano: unixNanosAfter(event.startedAt, event.durationMs),
    asDouble: 1,
  }))
  const metrics: unknown[] = [
    {
      name: 'mt.step.duration',
      description: 'Step invocation wall time.',
      unit: 's',
      histogram: { dataPoints: histograms, aggregationTemporality: 1 },
    },
    {
      name: 'mt.steps',
      description: 'Step invocation count.',
      unit: '1',
      sum: { dataPoints: sums, aggregationTemporality: 1, isMonotonic: true },
    },
  ]
  const tokenSums = events
    .filter((event) => event.tokens !== undefined)
    .map((event) => ({
      attributes: eventAttributes(event),
      startTimeUnixNano: unixNanos(event.startedAt),
      timeUnixNano: unixNanosAfter(event.startedAt, event.durationMs),
      asDouble: event.tokens,
    }))
  if (tokenSums.length > 0) {
    metrics.push({
      name: 'mt.step.tokens',
      description: 'Provider-reported tokens.',
      unit: '1',
      sum: { dataPoints: tokenSums, aggregationTemporality: 1, isMonotonic: true },
    })
  }
  return resourceMetrics(serviceName, metrics)
}

function resourceMetrics(serviceName: string, metrics: unknown[]): unknown {
  return {
    resourceMetrics: [
      {
        resource: { attributes: [stringAttr('service.name', serviceName)] },
        scopeMetrics: [{ scope: SCOPE, metrics }],
      },
    ],
  }
}

/** Build one OTLP `resourceSpans` payload for a batch of finished spans. */
export function buildOtelTraces(spans: readonly PendingSpan[], serviceName: string): unknown {
  if (spans.length === 0) return null
  return {
    resourceSpans: [
      {
        resource: { attributes: [stringAttr('service.name', serviceName)] },
        scopeSpans: [{ scope: SCOPE, spans }],
      },
    ],
  }
}

/** OTLP/HTTP sink: batches events, posts metrics and traces on flush/close. */
export function createOtelSink(options: OtelSinkOptions = {}): MetricsSink {
  const endpoint = (options.endpoint ?? 'http://127.0.0.1:4318').replace(/\/+$/, '')
  const serviceName = options.serviceName ?? 'machinum-pipeline'
  const fetchImpl = options.fetch ?? globalThis.fetch
  const headers = { 'Content-Type': 'application/json', ...(options.headers ?? {}) }
  const batchSize = Math.max(1, options.batchSize ?? 100)
  let events: MetricsEvent[] = []
  let spans: PendingSpan[] = []
  let flushInFlight: Promise<void> = Promise.resolve()
  let timer: NodeJS.Timeout | null = null

  const flush = (): Promise<void> => {
    const pendingEvents = events
    const pendingSpans = spans
    events = []
    spans = []
    const metrics = buildOtelMetrics(pendingEvents, serviceName)
    const traces = buildOtelTraces(pendingSpans, serviceName)
    if (metrics === null && traces === null) return flushInFlight
    const run = flushInFlight.then(async () => {
      if (metrics !== null) await post(fetchImpl, `${endpoint}/v1/metrics`, headers, metrics)
      if (traces !== null) await post(fetchImpl, `${endpoint}/v1/traces`, headers, traces)
    })
    // Keep the chain alive after a failed batch; only the caller sees the rejection.
    flushInFlight = run.catch((error: unknown) => {
      options.logger?.warn(
        `otel sink flush failed: ${error instanceof Error ? error.message : error}`,
      )
    })
    return run
  }

  const interval = options.flushIntervalMs ?? 5000
  if (interval > 0) {
    timer = setInterval(() => {
      void flush().catch(() => {})
    }, interval)
    timer.unref()
  }

  return {
    name: 'otel',
    open() {},
    accept(event) {
      events.push(event)
      spans.push(eventSpan(event))
      if (events.length >= batchSize) return flush()
    },
    acceptRun(summary) {
      spans.push(runSpan(summary))
    },
    async close() {
      if (timer) {
        clearInterval(timer)
        timer = null
      }
      await flush()
    },
  }
}

function runSpan(summary: MetricsRunSummary): PendingSpan {
  const startedAt = summary.startedAt
  return {
    traceId: hashId(summary.runId, 32),
    spanId: hashId(`${summary.runId}|run`, 16),
    name: `run:${summary.pipelineId}`,
    startTimeUnixNano: unixNanos(startedAt),
    endTimeUnixNano: unixNanosAfter(startedAt, summary.durationMs),
    attributes: [
      stringAttr('mt.run_id', summary.runId),
      stringAttr('mt.pipeline', summary.pipelineId),
      { key: 'mt.ok_count', value: { intValue: String(summary.okCount) } },
      { key: 'mt.error_count', value: { intValue: String(summary.errorCount) } },
    ],
    status: summary.errorCount > 0 ? { code: 2 } : { code: 1 },
  }
}

async function post(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<void> {
  const response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`OTLP export to ${url} failed: ${response.status}`)
}

/** Resolve an OTLP sink from `MT_METRICS_OTEL_*` / sink options. */
export function otelSinkFromConfig(config: MetricsSinkConfig): MetricsSink {
  return createOtelSink({
    endpoint: envValue(config, 'MT_METRICS_OTEL_ENDPOINT'),
    serviceName: envValue(config, 'MT_METRICS_OTEL_SERVICE') ?? 'machinum-pipeline',
    headers: parseHeaders(envValue(config, 'MT_METRICS_OTEL_HEADERS')),
    batchSize: numberValue(envValue(config, 'MT_METRICS_OTEL_BATCH_SIZE'), 100),
    flushIntervalMs: numberValue(envValue(config, 'MT_METRICS_OTEL_FLUSH_MS'), 5000),
    logger: config.logger,
  })
}
