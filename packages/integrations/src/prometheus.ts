import { acquireListener } from '@mt/core'
import type {
  ListenerLease,
  Logger,
  MetricsEvent,
  MetricsRunSummary,
  MetricsSink,
  MetricsSinkConfig,
} from '@mt/core'
import { envValue, numberValue, optionMap } from './config.js'

/**
 * Prometheus/Grafana exporter. Pull mode serves a text-format endpoint on
 * `/metrics` (shared listener, loopback by default); push mode PUTs the same
 * text to a Pushgateway. No vendor SDK, no extra dependency.
 *
 * Decision: standalone text format (not a thin OTLP config) — it works with
 * `promtool check metrics` and a plain scrape without an OTel Collector.
 */

const DEFAULT_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300,
] as const

type Labels = Record<string, string>

interface HistogramSeries {
  labels: Labels
  bounds: readonly number[]
  counts: number[]
  sum: number
  count: number
}

interface CounterSeries {
  labels: Labels
  value: number
}

export interface PrometheusRegistryOptions {
  /** Duration buckets in seconds. */
  buckets?: readonly number[]
}

/** In-memory Prometheus families fed by metrics events. */
export class PrometheusRegistry {
  private readonly counters = new Map<string, CounterSeries>()
  private readonly histograms = new Map<string, HistogramSeries>()
  private readonly buckets: readonly number[]

  constructor(options: PrometheusRegistryOptions = {}) {
    this.buckets = options.buckets ?? DEFAULT_BUCKETS
  }

  observeEvent(event: MetricsEvent): void {
    const labels: Labels = {
      pipeline: event.pipelineId,
      step_type: event.stepType,
      tool: event.toolName,
    }
    if (event.stagePath !== undefined) labels.stage_path = event.stagePath.join('/')
    this.addCounter({ ...labels, outcome: event.outcome })
    this.observeDuration(labels, event.durationMs / 1000)
  }

  observeRun(summary: MetricsRunSummary): void {
    const outcome = summary.errorCount > 0 ? 'error' : 'ok'
    const key = labelKey({ pipeline: summary.pipelineId, outcome })
    const existing = this.counters.get(`runs|${key}`)
    if (existing) existing.value++
    else
      this.counters.set(`runs|${key}`, {
        labels: { pipeline: summary.pipelineId, outcome },
        value: 1,
      })
    this.observeHistogram('run', { pipeline: summary.pipelineId }, summary.durationMs / 1000)
  }

  /** Prometheus text exposition format (version 0.0.4). */
  render(): string {
    const lines: string[] = [
      '# HELP mt_steps_total Pipeline step invocations by type, tool and outcome.',
      '# TYPE mt_steps_total counter',
    ]
    for (const [, series] of this.stepCounters()) {
      lines.push(`mt_steps_total${formatLabels(series.labels)} ${series.value}`)
    }
    lines.push(
      '# HELP mt_step_duration_seconds Step invocation wall time.',
      '# TYPE mt_step_duration_seconds histogram',
    )
    for (const [, series] of this.stepHistograms()) {
      lines.push(...histogramLines('mt_step_duration_seconds', series))
    }
    const runs = this.runCounters()
    if (runs.length > 0) {
      lines.push(
        '# HELP mt_runs_total Finished runs by pipeline and outcome.',
        '# TYPE mt_runs_total counter',
      )
      for (const [, series] of runs)
        lines.push(`mt_runs_total${formatLabels(series.labels)} ${series.value}`)
    }
    const runHistograms = this.runHistogramSeries()
    if (runHistograms.length > 0) {
      lines.push(
        '# HELP mt_run_duration_seconds Run wall time.',
        '# TYPE mt_run_duration_seconds histogram',
      )
      for (const [, series] of runHistograms) {
        lines.push(...histogramLines('mt_run_duration_seconds', series))
      }
    }
    return `${lines.join('\n')}\n`
  }

  private stepCounters(): [string, CounterSeries][] {
    return [...this.counters.entries()].filter(([key]) => key.startsWith('steps|'))
  }

  private runCounters(): [string, CounterSeries][] {
    return [...this.counters.entries()].filter(([key]) => key.startsWith('runs|'))
  }

  private stepHistograms(): [string, HistogramSeries][] {
    return [...this.histograms.entries()].filter(([key]) => key.startsWith('step|'))
  }

  private runHistogramSeries(): [string, HistogramSeries][] {
    return [...this.histograms.entries()].filter(([key]) => key.startsWith('run|'))
  }

  private addCounter(labels: Labels): void {
    const key = labelKey(labels)
    const existing = this.counters.get(`steps|${key}`)
    if (existing) existing.value++
    else this.counters.set(`steps|${key}`, { labels, value: 1 })
  }

  private observeDuration(labels: Labels, seconds: number): void {
    this.observeHistogram('step', labels, seconds)
  }

  private observeHistogram(kind: 'step' | 'run', labels: Labels, seconds: number): void {
    const key = `${kind}|${labelKey(labels)}`
    let series = this.histograms.get(key)
    if (!series) {
      series = {
        labels,
        bounds: this.buckets,
        counts: Array(this.buckets.length + 1).fill(0),
        sum: 0,
        count: 0,
      }
      this.histograms.set(key, series)
    }
    for (let index = 0; index < this.buckets.length; index++) {
      if (seconds <= (this.buckets[index] ?? 0))
        series.counts[index] = (series.counts[index] ?? 0) + 1
    }
    series.counts[this.buckets.length] = (series.counts[this.buckets.length] ?? 0) + 1
    series.sum += seconds
    series.count++
  }
}

function histogramLines(name: string, series: HistogramSeries): string[] {
  const lines: string[] = []
  for (const [index, bound] of series.bounds.entries()) {
    lines.push(
      `${name}_bucket${formatLabels({ ...series.labels, le: String(bound) })} ${series.counts[index] ?? 0}`,
    )
  }
  lines.push(
    `${name}_bucket${formatLabels({ ...series.labels, le: '+Inf' })} ${series.counts[series.bounds.length] ?? 0}`,
    `${name}_sum${formatLabels(series.labels)} ${series.sum}`,
    `${name}_count${formatLabels(series.labels)} ${series.count}`,
  )
  return lines
}

function labelKey(labels: Labels): string {
  return Object.keys(labels)
    .sort()
    .map((key) => `${key}=${labels[key]}`)
    .join(',')
}

function escapeLabel(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('"', '\\"')
}

function formatLabels(labels: Labels): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 0) return ''
  return `{${entries.map(([key, value]) => `${key}="${escapeLabel(value)}"`).join(',')}}`
}

export interface PrometheusSinkOptions {
  mode?: 'pull' | 'push'
  host?: string
  port?: number
  path?: string
  pushgatewayUrl?: string
  job?: string
  buckets?: readonly number[]
  fetch?: typeof fetch
  logger?: Logger
}

/** Prometheus sink with the actual bound address (useful for `port: 0` tests). */
export interface PrometheusSink extends MetricsSink {
  address(): { host: string; port: number } | null
}

/** Build a Prometheus sink; pull mode binds lazily on `open()`. */
export function createPrometheusSink(options: PrometheusSinkOptions = {}): PrometheusSink {
  const registry = new PrometheusRegistry(options.buckets ? { buckets: options.buckets } : {})
  const mode = options.mode ?? (options.pushgatewayUrl ? 'push' : 'pull')
  const host = options.host ?? '127.0.0.1'
  const port = options.port ?? 9465
  const path = options.path ?? '/metrics'
  const job = options.job ?? 'mt'
  const fetchImpl = options.fetch ?? globalThis.fetch
  let lease: ListenerLease | null = null

  return {
    name: 'prometheus',
    address() {
      return lease ? { host: lease.host, port: lease.port } : null
    },
    async open() {
      if (mode === 'push') {
        if (!options.pushgatewayUrl) throw new Error('prometheus push mode needs a Pushgateway URL')
        return
      }
      lease = await acquireListener(host, port)
      lease.addRoute(path, (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' })
        res.end(registry.render())
      })
    },
    accept(event) {
      registry.observeEvent(event)
    },
    acceptRun(summary) {
      registry.observeRun(summary)
    },
    async close() {
      try {
        if (mode === 'push') await push(registry.render(), options.pushgatewayUrl, job, fetchImpl)
      } finally {
        if (lease) {
          const held = lease
          lease = null
          await held.release()
        }
      }
    },
  }
}

function pushUrl(base: string, job: string): string {
  const trimmed = base.replace(/\/+$/, '')
  if (trimmed.includes('/metrics/job/')) return trimmed
  return `${trimmed}/metrics/job/${encodeURIComponent(job)}`
}

async function push(
  body: string,
  base: string | undefined,
  job: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  if (!base) throw new Error('prometheus push mode needs a Pushgateway URL')
  const response = await fetchImpl(pushUrl(base, job), {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' },
    body,
  })
  if (!response.ok) throw new Error(`Pushgateway responded ${response.status}`)
}

/** Resolve a Prometheus sink from `MT_METRICS_PROMETHEUS_*` / sink options. */
export function prometheusSinkFromConfig(config: MetricsSinkConfig): PrometheusSink {
  const options = optionMap(config.options)
  const pushgatewayUrl =
    options.pushgateway ?? envValue(config, 'MT_METRICS_PROMETHEUS_PUSHGATEWAY')
  const modeValue = options.mode ?? envValue(config, 'MT_METRICS_PROMETHEUS_MODE')
  const mode =
    modeValue === 'push' || modeValue === 'pull' ? modeValue : pushgatewayUrl ? 'push' : 'pull'
  return createPrometheusSink({
    mode,
    host: options.host ?? envValue(config, 'MT_METRICS_PROMETHEUS_HOST') ?? '127.0.0.1',
    port: numberValue(options.port ?? envValue(config, 'MT_METRICS_PROMETHEUS_PORT'), 9465),
    path: options.path ?? envValue(config, 'MT_METRICS_PROMETHEUS_PATH') ?? '/metrics',
    job: options.job ?? envValue(config, 'MT_METRICS_PROMETHEUS_JOB') ?? 'mt',
    ...(pushgatewayUrl !== undefined ? { pushgatewayUrl } : {}),
    logger: config.logger,
  })
}
