import { randomUUID } from 'node:crypto'
import type {
  Logger,
  MetricsEvent,
  MetricsRunSummary,
  MetricsSink,
  MetricsSinkConfig,
} from '@mt/core'
import { envValue, hashId, numberValue } from './config.js'

/**
 * Langfuse exporter: one trace per run, one generation per tool/stage
 * invocation that reports tokens (LLM usage), one span otherwise. Uses the
 * public ingestion API (`POST /api/public/ingestion`) with basic auth — no SDK.
 *
 * Cost is not inferred here: `MetricsEvent` carries provider-reported tokens
 * only. Router-side cost enrichment can be added later without changing the
 * sink contract (extra fields land in `metadata`).
 */

type IngestionType = 'trace-create' | 'span-create' | 'generation-create'

interface IngestionItem {
  id: string
  type: IngestionType
  timestamp: string
  body: Record<string, unknown>
}

export interface LangfuseSinkOptions {
  baseUrl?: string
  publicKey: string
  secretKey: string
  fetch?: typeof fetch
  logger?: Logger
  batchSize?: number
}

function traceId(runId: string): string {
  return hashId(runId, 32)
}

function eventId(event: MetricsEvent): string {
  return hashId(
    `${event.runId}|${event.exchangeId}|${event.stepName}|${event.stagePath?.join('/') ?? ''}|${event.startedAt}`,
    24,
  )
}

function metadata(event: MetricsEvent): Record<string, unknown> {
  return {
    runId: event.runId,
    pipelineId: event.pipelineId,
    stepType: event.stepType,
    stepName: event.stepName,
    toolName: event.toolName,
    exchangeId: event.exchangeId,
    outcome: event.outcome,
    durationMs: event.durationMs,
    ...(event.stagePath ? { stagePath: event.stagePath.join('/') } : {}),
    ...(event.score !== undefined ? { score: event.score } : {}),
  }
}

function endTime(event: MetricsEvent): string {
  return new Date(Date.parse(event.startedAt) + Math.round(event.durationMs)).toISOString()
}

/** Langfuse ingestion sink. */
export function createLangfuseSink(options: LangfuseSinkOptions): MetricsSink {
  const baseUrl = (options.baseUrl ?? 'https://cloud.langfuse.com').replace(/\/+$/, '')
  const fetchImpl = options.fetch ?? globalThis.fetch
  const batchSize = Math.max(1, options.batchSize ?? 100)
  const auth = `Basic ${Buffer.from(`${options.publicKey}:${options.secretKey}`).toString('base64')}`
  const traces = new Set<string>()
  let queue: IngestionItem[] = []
  let flushInFlight: Promise<void> = Promise.resolve()

  const enqueue = (type: IngestionType, body: Record<string, unknown>): void => {
    queue.push({ id: randomUUID(), type, timestamp: new Date().toISOString(), body })
  }

  const traceBody = (
    summary: MetricsRunSummary,
    includeOutput: boolean,
  ): Record<string, unknown> => ({
    id: traceId(summary.runId),
    name: summary.pipelineId,
    sessionId: summary.runId,
    timestamp: summary.startedAt,
    metadata: {
      runId: summary.runId,
      pipelineId: summary.pipelineId,
      ...(includeOutput
        ? {
            okCount: summary.okCount,
            errorCount: summary.errorCount,
            durationMs: summary.durationMs,
          }
        : {}),
    },
    ...(includeOutput ? { output: { errorCount: summary.errorCount } } : {}),
  })

  const ensureTrace = (event: MetricsEvent): void => {
    const id = traceId(event.runId)
    if (traces.has(id)) return
    traces.add(id)
    enqueue('trace-create', {
      id,
      name: event.pipelineId,
      sessionId: event.runId,
      timestamp: event.startedAt,
      metadata: { runId: event.runId, pipelineId: event.pipelineId },
    })
  }

  const flush = (): Promise<void> => {
    const batch = queue
    queue = []
    if (batch.length === 0) return flushInFlight
    const run = flushInFlight.then(async () => {
      const response = await fetchImpl(`${baseUrl}/api/public/ingestion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: auth },
        body: JSON.stringify({ batch }),
      })
      if (!response.ok) throw new Error(`Langfuse ingestion failed: ${response.status}`)
    })
    flushInFlight = run.catch((error: unknown) => {
      options.logger?.warn(
        `langfuse sink flush failed: ${error instanceof Error ? error.message : error}`,
      )
    })
    return run
  }

  return {
    name: 'langfuse',
    open() {},
    accept(event) {
      ensureTrace(event)
      const common = {
        id: eventId(event),
        traceId: traceId(event.runId),
        name: event.stagePath ? event.stagePath.join('/') : `${event.stepType}:${event.toolName}`,
        startTime: event.startedAt,
        endTime: endTime(event),
        metadata: metadata(event),
        level: event.outcome === 'error' ? 'ERROR' : 'DEFAULT',
        ...(event.errorMessage ? { statusMessage: event.errorMessage } : {}),
      }
      if (event.tokens !== undefined) {
        enqueue('generation-create', { ...common, usage: { total: event.tokens } })
      } else {
        enqueue('span-create', common)
      }
      if (queue.length >= batchSize) return flush()
    },
    acceptRun(summary) {
      enqueue('trace-create', traceBody(summary, true))
    },
    async close() {
      await flush()
    },
  }
}

/** Resolve a Langfuse sink from `MT_METRICS_LANGFUSE_*`; missing keys disable it. */
export function langfuseSinkFromConfig(config: MetricsSinkConfig): MetricsSink | null {
  const publicKey =
    envValue(config, 'MT_METRICS_LANGFUSE_PUBLIC_KEY') ?? envValue(config, 'LANGFUSE_PUBLIC_KEY')
  const secretKey =
    envValue(config, 'MT_METRICS_LANGFUSE_SECRET_KEY') ?? envValue(config, 'LANGFUSE_SECRET_KEY')
  if (publicKey === undefined || secretKey === undefined) {
    config.logger.warn(
      'Metrics sink langfuse skipped: MT_METRICS_LANGFUSE_PUBLIC_KEY / _SECRET_KEY are not set',
    )
    return null
  }
  return createLangfuseSink({
    baseUrl: envValue(config, 'MT_METRICS_LANGFUSE_URL') ?? 'https://cloud.langfuse.com',
    publicKey,
    secretKey,
    batchSize: numberValue(envValue(config, 'MT_METRICS_LANGFUSE_BATCH_SIZE'), 100),
    logger: config.logger,
  })
}
