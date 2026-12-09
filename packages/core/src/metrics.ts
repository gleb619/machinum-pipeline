import { join } from 'node:path'
import { SqliteMetricsStore } from './metrics-store.js'
import type { Logger, Settings } from './types.js'

/**
 * Outcome of one measured step invocation.
 */
export type MetricsOutcome = 'ok' | 'error'

/**
 * Kind of pipeline step a metric event belongs to. The Runner measures
 * `'tool'`; `'stage'` events come from `wrap()` chains, `'usage'` rows carry
 * LLM request accounting for a stage path, `'run'` from exporters that
 * summarize a whole run.
 */
export type MetricsStepType = 'tool' | 'stage' | 'usage' | 'run'

/**
 * One metric event — a single measured step invocation. This is the
 * exporter-facing shape (Prometheus, OTel, ...): plain serializable data, no
 * SQL-isms, so an exporter can consume events without touching the store.
 */
export interface MetricsEvent {
  readonly runId: string
  readonly pipelineId: string
  readonly stepType: MetricsStepType
  /** Engine step id (e.g. `tool-echo-1`) — disambiguates repeated uses of one tool. */
  readonly stepName: string
  /** The tool's own name. */
  readonly toolName: string
  readonly exchangeId: string
  /** ISO-8601 UTC timestamp when the invocation started. */
  readonly startedAt: string
  readonly durationMs: number
  readonly outcome: MetricsOutcome
  readonly errorMessage?: string
  /** Scored-candidate rows only: the candidate that produced this event. */
  readonly candidateId?: string
  /** Provider-reported tokens spent by this candidate, when known. */
  readonly tokens?: number
  /** Candidate score (0..1) when the invocation was scored. */
  readonly score?: number
  /** Full `wrap()` stage path (`chain/stage/...`), for `stepType: 'stage'` and `'usage'`. */
  readonly stagePath?: readonly string[]
  /** LLM requests this stage actually sent. */
  readonly llmCalls?: number
  /** LLM requests this stage skipped because the reply was already known (memo / prompt cache). */
  readonly llmCacheHits?: number
}

/**
 * LLM request accounting for one stage path, rolled up over a whole run.
 * `llmCalls` counts requests sent; `llmCacheHits` counts requests avoided by a memo.
 */
export interface StageUsageRollup {
  readonly stagePath: readonly string[]
  readonly llmCalls: number
  readonly llmCacheHits: number
}

/**
 * Run-level aggregate, written once when the run finishes.
 */
export interface MetricsRunSummary {
  readonly runId: string
  readonly pipelineId: string
  readonly startedAt: string
  readonly endedAt: string
  readonly durationMs: number
  readonly okCount: number
  readonly errorCount: number
  /** Per-stage LLM request accounting; absent when no stage reported any. */
  readonly stageUsage?: readonly StageUsageRollup[]
}

/**
 * Persistence backend for metric events. The SQLite implementation lives in
 * `metrics-store.ts`; exporters may implement it to forward events elsewhere.
 */
export interface MetricsStore {
  readonly dbPath: string
  recordEvents(events: readonly MetricsEvent[]): void
  upsertRunSummary(summary: MetricsRunSummary): void
  close(): void
}

/**
 * Per-run recorder. Created when a run starts, closed (flushed) when it ends.
 */
export interface MetricsRecorder {
  readonly runId: string
  record(event: MetricsEvent): void
  /** Per-stage LLM request rollup so far, sorted by stage path; empty when none. */
  usageByStage?(): readonly StageUsageRollup[]
  close(): Promise<void>
}

export interface CreateMetricsRecorderOptions {
  readonly runId: string
  readonly pipelineId: string
  readonly dbPath: string
  readonly logger: Logger
  /** Periodic flush interval; default 1000ms. `0` disables the timer (flush on close only). */
  readonly flushIntervalMs?: number
  /** Flush immediately when the pending buffer reaches this size; default 500. */
  readonly highWaterMark?: number
  /** Project root handed to sink factories; defaults to `process.cwd()`. */
  readonly projectRoot?: string
  /** Env (process.env already merged by the Runner); `MT_METRICS_SINKS` is read here. */
  readonly env?: Record<string, string | undefined>
  /** Extra sink specs (mt.json `metrics.sinks`) merged with the env list. */
  readonly sinks?: readonly string[]
  /** Failures before a sink is disabled for the rest of the run; default 3. */
  readonly sinkStrikeLimit?: number
}

/**
 * Metrics are on unless explicitly disabled: `MT_METRICS=false`.
 * `process.env` wins over mt.json env (same precedence as the rest of the engine).
 */
export function metricsEnabled(env: { MT_METRICS?: string }): boolean {
  return env.MT_METRICS !== 'false'
}

/** Default location of the metrics DB: `<projectRoot>/.mt/metrics.db`. */
export function defaultMetricsDbPath(projectRoot: string): string {
  return join(projectRoot, '.mt', 'metrics.db')
}

/** One configured sink: `MT_METRICS_SINKS=prometheus,sentry:option|option`. */
export interface MetricsSinkSpec {
  readonly name: string
  readonly options: readonly string[]
}

/** What a {@link MetricsSinkFactory} needs to build one sink instance. */
export interface MetricsSinkConfig {
  readonly env: Record<string, string | undefined>
  readonly projectRoot: string
  readonly pipelineId: string
  readonly logger: Logger
  /** Options after the colon in a sink spec (`name:opt|opt`). */
  readonly options: readonly string[]
}

/** Builds a sink from env/config; return `null` when the sink is not configured. */
export type MetricsSinkFactory = (config: MetricsSinkConfig) => MetricsSink | null

/**
 * Optional telemetry exporter. Sinks are fanned out from
 * {@link BufferedMetricsRecorder}; an implementation must never throw into the
 * run (the recorder catches and disables it after ~3 failures) and must not
 * block the caller (`accept` may return a promise, which is fire-and-forget).
 */
export interface MetricsSink {
  readonly name: string
  open(): void | Promise<void>
  accept(event: MetricsEvent): void | Promise<void>
  close(): void | Promise<void>
  /** Optional run-level summary, delivered once before {@link close}. */
  acceptRun?(summary: MetricsRunSummary): void | Promise<void>
}

const sinkInstances = new Map<string, MetricsSink>()
const sinkFactories = new Map<string, MetricsSinkFactory>()

/**
 * Register a sink instance delivered to every recorder created afterwards.
 * Registrations are global (one process = one bus); later entries replace an
 * earlier sink with the same name.
 */
export function registerMetricsSink(sink: MetricsSink): void {
  sinkInstances.set(sink.name, sink)
}

/** Remove a programmatically registered sink by name. */
export function unregisterMetricsSink(name: string): void {
  sinkInstances.delete(name)
}

/** Names of programmatically registered sinks, in registration order. */
export function registeredMetricsSinkNames(): string[] {
  return [...sinkInstances.keys()]
}

/** Clear programmatic sinks (tests / host integrations replacing the bus). */
export function resetMetricsSinks(): void {
  sinkInstances.clear()
}

/** Register a named factory used to resolve `MT_METRICS_SINKS` entries. */
export function registerMetricsSinkFactory(name: string, factory: MetricsSinkFactory): void {
  sinkFactories.set(name, factory)
}

/** Remove one named sink factory. */
export function unregisterMetricsSinkFactory(name: string): void {
  sinkFactories.delete(name)
}

/** Registered factory names (built-ins register when `@mt/integrations` is imported). */
export function registeredMetricsSinkFactories(): string[] {
  return [...sinkFactories.keys()]
}

/** Clear all factories (tests). */
export function resetMetricsSinkFactories(): void {
  sinkFactories.clear()
}

/** Read sink specs from `mt.json -> metrics.sinks` (or `settings["metrics.sinks"]`). */
export function metricsSinksFromSettings(settings: Settings | undefined): string[] {
  const nested = settings?.metrics
  const value =
    typeof nested === 'object' && nested !== null && 'sinks' in nested
      ? (nested as { sinks?: unknown }).sinks
      : settings?.['metrics.sinks']
  if (typeof value === 'string') return [value]
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/**
 * Parse sink specs from an env string or an mt.json array. A spec is `name`
 * optionally followed by `:opt|opt`; commas separate specs. Empty entries are
 * ignored so `undefined`/`''` yield no sinks.
 */
export function parseMetricsSinkSpecs(
  value: string | readonly string[] | undefined,
): MetricsSinkSpec[] {
  if (value === undefined) return []
  const entries = typeof value === 'string' ? value.split(',') : value
  const specs: MetricsSinkSpec[] = []
  for (const raw of entries) {
    const entry = typeof raw === 'string' ? raw.trim() : ''
    if (entry === '') continue
    const separator = entry.indexOf(':')
    const name = (separator < 0 ? entry : entry.slice(0, separator)).trim()
    if (name === '') continue
    const options =
      separator < 0
        ? []
        : entry
            .slice(separator + 1)
            .split('|')
            .map((option) => option.trim())
            .filter((option) => option !== '')
    specs.push({ name, options })
  }
  return specs
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Build the sink config shared by every factory (per-spec options added by the caller). */
function baseSinkConfig(options: CreateMetricsRecorderOptions): MetricsSinkConfig {
  return {
    env: options.env ?? process.env,
    projectRoot: options.projectRoot ?? process.cwd(),
    pipelineId: options.pipelineId,
    logger: options.logger,
    options: [],
  }
}

/**
 * Resolve the sinks for one recorder: programmatic registrations first, then
 * the mt.json `metrics.sinks` list and `MT_METRICS_SINKS` (env wins). Unknown
 * names warn and are skipped — a typo never fails a run.
 */
function resolveMetricsSinks(options: CreateMetricsRecorderOptions): MetricsSink[] {
  const config = baseSinkConfig(options)
  const specs = [
    ...parseMetricsSinkSpecs(options.sinks),
    ...parseMetricsSinkSpecs(config.env.MT_METRICS_SINKS),
  ]
  const sinks = new Map<string, MetricsSink>()
  for (const sink of sinkInstances.values()) sinks.set(sink.name, sink)
  for (const spec of specs) {
    if (sinks.has(spec.name)) continue
    const factory = sinkFactories.get(spec.name)
    if (!factory) {
      options.logger.warn(`Metrics sink '${spec.name}' is not registered; skipping`)
      continue
    }
    try {
      const sink = factory({ ...config, options: spec.options })
      if (sink) sinks.set(sink.name, sink)
    } catch (error) {
      options.logger.warn(`Metrics sink '${spec.name}' failed to initialize: ${errorText(error)}`)
    }
  }
  return [...sinks.values()]
}

/** Open every sink; one that cannot open is warned about and skipped. */
async function openMetricsSinks(
  sinks: readonly MetricsSink[],
  logger: Logger,
): Promise<MetricsSink[]> {
  const opened: MetricsSink[] = []
  for (const sink of sinks) {
    try {
      await sink.open()
      opened.push(sink)
    } catch (error) {
      logger.warn(`Metrics sink '${sink.name}' failed to open; skipping: ${errorText(error)}`)
    }
  }
  return opened
}

/**
 * Open the SQLite store and create a buffered recorder for one run.
 *
 * Never throws: when the DB cannot be opened (missing/broken native addon, bad
 * path), exactly one WARN line is logged and `null` is returned — the caller
 * runs without metrics. This is the single funnel for "metrics must never
 * crash or block a run".
 */
export async function createMetricsRecorder(
  options: CreateMetricsRecorderOptions,
): Promise<MetricsRecorder | null> {
  let store: SqliteMetricsStore
  try {
    store = SqliteMetricsStore.open(options.dbPath)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    options.logger.warn(
      `Metrics disabled: failed to open metrics DB at ${options.dbPath}: ${message}`,
    )
    return null
  }
  const sinks = await openMetricsSinks(resolveMetricsSinks(options), options.logger)
  return new BufferedMetricsRecorder(options, store, sinks)
}

/**
 * Buffered {@link MetricsRecorder}: events accumulate in memory and are written
 * in batches, because the driver is synchronous and a per-invocation write would
 * block the event loop on every tool call. Batches flush on a timer (default
 * 1s, unref'd so it never keeps the process alive), at a high-water mark, and
 * always on {@link close}. Flush yields once through `setImmediate` first, so
 * bursts of concurrent tool invocations collapse into fewer sync writes.
 * Flush/close failures are warn-logged and dropped — metrics never fail a run.
 */
interface SinkState {
  readonly sink: MetricsSink
  strikes: number
  disabled: boolean
}

export class BufferedMetricsRecorder implements MetricsRecorder {
  private buffer: MetricsEvent[] = []
  private okCount = 0
  private errorCount = 0
  private readonly stageUsage = new Map<
    string,
    { path: readonly string[]; calls: number; hits: number }
  >()
  private flushInFlight: Promise<void> | null = null
  private timer: NodeJS.Timeout | null = null
  private closed = false
  private warnLogged = false
  private readonly startedAt = new Date()
  private readonly highWaterMark: number
  private readonly sinkStates: SinkState[]

  constructor(
    private readonly options: CreateMetricsRecorderOptions,
    private readonly store: MetricsStore,
    sinks: readonly MetricsSink[] = [],
  ) {
    this.highWaterMark = options.highWaterMark ?? 500
    this.sinkStates = sinks.map((sink) => ({ sink, strikes: 0, disabled: false }))
    const interval = options.flushIntervalMs ?? 1000
    if (interval > 0) {
      this.timer = setInterval(() => {
        this.flush()
      }, interval)
      this.timer.unref()
    }
  }

  get runId(): string {
    return this.options.runId
  }

  record(event: MetricsEvent): void {
    if (this.closed) return
    this.buffer.push(event)
    // A usage row reports request counts, not a step invocation, so it never moves okCount.
    if (event.stepType !== 'usage') {
      if (event.outcome === 'ok') this.okCount++
      else this.errorCount++
    }
    if (event.llmCalls !== undefined || event.llmCacheHits !== undefined) this.addStageUsage(event)
    this.deliver(event)
    if (this.buffer.length >= this.highWaterMark) this.flush()
  }

  /** Fold one event's LLM counters into its stage-path bucket. */
  private addStageUsage(event: MetricsEvent): void {
    const path = event.stagePath ?? [event.toolName]
    const key = path.join('/')
    const bucket = this.stageUsage.get(key)
    if (bucket) {
      bucket.calls += event.llmCalls ?? 0
      bucket.hits += event.llmCacheHits ?? 0
      return
    }
    this.stageUsage.set(key, {
      path: [...path],
      calls: event.llmCalls ?? 0,
      hits: event.llmCacheHits ?? 0,
    })
  }

  /** Per-stage LLM request rollup so far, one bucket per stage path, sorted by path. */
  usageByStage(): readonly StageUsageRollup[] {
    return [...this.stageUsage.values()]
      .map((bucket) => ({
        stagePath: bucket.path,
        llmCalls: bucket.calls,
        llmCacheHits: bucket.hits,
      }))
      .sort((a, b) => a.stagePath.join('/').localeCompare(b.stagePath.join('/')))
  }

  /** Fire-and-forget fan-out: a slow or broken exporter never blocks the run. */
  private deliver(event: MetricsEvent): void {
    for (const state of this.sinkStates) {
      if (state.disabled) continue
      this.dispatch(state, () => state.sink.accept(event), 'accept')
    }
  }

  private deliverRun(summary: MetricsRunSummary): void {
    for (const state of this.sinkStates) {
      if (state.disabled) continue
      const acceptRun = state.sink.acceptRun
      if (typeof acceptRun !== 'function') continue
      this.dispatch(state, () => acceptRun.call(state.sink, summary), 'acceptRun')
    }
  }

  private dispatch(state: SinkState, action: () => void | Promise<void>, operation: string): void {
    try {
      const result = action()
      if (result !== undefined && typeof (result as PromiseLike<unknown>)?.then === 'function') {
        void Promise.resolve(result).catch((error: unknown) =>
          this.failSink(state, operation, error),
        )
      }
    } catch (error) {
      this.failSink(state, operation, error)
    }
  }

  /** Circuit breaker: warn on each failure, disable the sink after the strike limit. */
  private failSink(state: SinkState, operation: string, error: unknown): void {
    state.strikes++
    const limit = this.options.sinkStrikeLimit ?? 3
    if (state.strikes < limit) {
      this.options.logger.warn(
        `Metrics sink '${state.sink.name}' ${operation} failed (${state.strikes}/${limit}): ${errorText(error)}`,
      )
      return
    }
    state.disabled = true
    this.options.logger.warn(
      `Metrics sink '${state.sink.name}' disabled after ${state.strikes} ${operation} failures: ${errorText(error)}`,
    )
    try {
      void Promise.resolve(state.sink.close()).catch(() => {})
    } catch {
      // Already disabled; close failures are irrelevant.
    }
  }

  /**
   * Flush pending events and write the run summary. Idempotent; never throws.
   * The store is closed here — one recorder owns one run, and the DB is opened
   * per process anyway (subsequent runs reopen it).
   */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    const endedAt = new Date()
    const stageUsage = this.usageByStage()
    const summary: MetricsRunSummary = {
      runId: this.options.runId,
      pipelineId: this.options.pipelineId,
      startedAt: this.startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      durationMs: endedAt.getTime() - this.startedAt.getTime(),
      okCount: this.okCount,
      errorCount: this.errorCount,
      ...(stageUsage.length > 0 ? { stageUsage } : {}),
    }
    try {
      await this.flushNow()
      this.store.upsertRunSummary(summary)
    } catch (error) {
      this.warnOnce(`Failed to flush metrics for run ${this.options.runId}: ${error}`)
    } finally {
      try {
        this.store.close()
      } catch {
        // A close failure is unrecoverable and irrelevant — the process is done.
      }
    }
    this.deliverRun(summary)
    await Promise.all(
      this.sinkStates.map(async (state) => {
        try {
          await state.sink.close()
        } catch (error) {
          this.options.logger.warn(
            `Metrics sink '${state.sink.name}' close failed: ${errorText(error)}`,
          )
        }
      }),
    )
  }

  /** Fire-and-forget flush (timer / high-water mark path). */
  private flush(): void {
    if (this.flushInFlight) return
    this.flushInFlight = this.flushNow().finally(() => {
      this.flushInFlight = null
    })
  }

  private async flushNow(): Promise<void> {
    // Yield once so concurrent invocations recorded after this flush started
    // are picked up in one batch instead of many tiny sync writes.
    await new Promise<void>((resolve) => setImmediate(resolve))
    const batch = this.buffer
    if (batch.length === 0) return
    this.buffer = []
    try {
      this.store.recordEvents(batch)
    } catch (error) {
      this.warnOnce(`Metrics write failed, dropping batch of ${batch.length}: ${error}`)
    }
  }

  private warnOnce(message: string): void {
    if (this.warnLogged) return
    this.warnLogged = true
    this.options.logger.warn(message)
  }
}
