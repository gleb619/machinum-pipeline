import { randomUUID } from 'node:crypto'
import type {
  Logger,
  MetricsEvent,
  MetricsRunSummary,
  MetricsSink,
  MetricsSinkConfig,
} from '@mt/core'
import { envValue, numberValue } from './config.js'

/**
 * Sentry exporter: sends one event per failed tool/stage invocation and one
 * for a run that finished with failures. Successful steps become breadcrumbs
 * attached to the next event, which keeps the payload small and the context
 * useful. Uses Sentry's envelope HTTP API — no SDK dependency.
 */

interface Breadcrumb {
  timestamp: string
  category: string
  message: string
  level: 'info' | 'error'
  data: Record<string, unknown>
}

export interface SentrySinkOptions {
  dsn: string
  environment?: string
  release?: string
  fetch?: typeof fetch
  logger?: Logger
  breadcrumbLimit?: number
}

interface ParsedDsn {
  endpoint: string
  publicKey: string
  secret?: string
}

/** Parse a Sentry DSN into its envelope endpoint and auth parts. */
export function parseSentryDsn(dsn: string): ParsedDsn {
  const url = new URL(dsn)
  const publicKey = decodeURIComponent(url.username)
  const projectId = url.pathname.replace(/^\/+/, '').split('/')[0]
  if (publicKey === '' || !projectId) throw new Error('Sentry DSN is missing a key or project id')
  return {
    endpoint: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
    publicKey,
    ...(url.password ? { secret: decodeURIComponent(url.password) } : {}),
  }
}

function authHeader(parsed: ParsedDsn): string {
  const parts = [
    'Sentry sentry_version=7',
    'sentry_client=machinum-pipeline/0.1.0',
    `sentry_key=${parsed.publicKey}`,
  ]
  if (parsed.secret) parts.push(`sentry_secret=${parsed.secret}`)
  return parts.join(', ')
}

function tagsFor(event: MetricsEvent): Record<string, string> {
  const tags: Record<string, string> = {
    run_id: event.runId,
    pipeline: event.pipelineId,
    step_type: event.stepType,
    step: event.stepName,
    tool: event.toolName,
    outcome: event.outcome,
  }
  if (event.stagePath !== undefined) tags.stage_path = event.stagePath.join('/')
  return tags
}

/** Sentry envelope sink. Errors are sent immediately; the rest are breadcrumbs. */
export function createSentrySink(options: SentrySinkOptions): MetricsSink {
  const parsed = parseSentryDsn(options.dsn)
  const fetchImpl = options.fetch ?? globalThis.fetch
  const limit = Math.max(1, options.breadcrumbLimit ?? 100)
  const breadcrumbs: Breadcrumb[] = []
  const pending = new Set<Promise<void>>()

  const push = (event: MetricsEvent): void => {
    breadcrumbs.push({
      timestamp: new Date().toISOString(),
      category: `mt.${event.stepType}`,
      message: `${event.toolName} ${event.stepName} ${event.outcome} (${Math.round(event.durationMs)}ms)`,
      level: event.outcome === 'error' ? 'error' : 'info',
      data: {
        runId: event.runId,
        pipelineId: event.pipelineId,
        exchangeId: event.exchangeId,
        ...(event.stagePath ? { stagePath: event.stagePath.join('/') } : {}),
        ...(event.errorMessage ? { error: event.errorMessage } : {}),
      },
    })
    if (breadcrumbs.length > limit) breadcrumbs.splice(0, breadcrumbs.length - limit)
  }

  const send = (payload: Record<string, unknown>): void => {
    const task = sendEnvelope(fetchImpl, parsed, payload)
    pending.add(task)
    void task
      .catch((error: unknown) => {
        options.logger?.warn(
          `sentry sink send failed: ${error instanceof Error ? error.message : error}`,
        )
      })
      .finally(() => pending.delete(task))
  }

  return {
    name: 'sentry',
    open() {},
    accept(event) {
      push(event)
      if (event.outcome !== 'error') return
      send({
        event_id: randomUUID().replaceAll('-', ''),
        timestamp: Date.now() / 1000,
        platform: 'node',
        level: 'error',
        ...(options.environment ? { environment: options.environment } : {}),
        ...(options.release ? { release: options.release } : {}),
        message: { formatted: `${event.toolName}: stage failure` },
        exception: {
          values: [{ type: 'MetricsError', value: event.errorMessage ?? 'step failed' }],
        },
        tags: tagsFor(event),
        extra: { durationMs: event.durationMs, exchangeId: event.exchangeId },
        breadcrumbs: { values: [...breadcrumbs] },
      })
    },
    acceptRun(summary) {
      if (summary.errorCount === 0) return
      send({
        event_id: randomUUID().replaceAll('-', ''),
        timestamp: Date.now() / 1000,
        platform: 'node',
        level: 'error',
        ...(options.environment ? { environment: options.environment } : {}),
        ...(options.release ? { release: options.release } : {}),
        message: {
          formatted: `Run ${summary.runId} finished with ${summary.errorCount} failed step(s)`,
        },
        tags: { run_id: summary.runId, pipeline: summary.pipelineId },
        extra: {
          durationMs: summary.durationMs,
          okCount: summary.okCount,
          errorCount: summary.errorCount,
        },
        breadcrumbs: { values: [...breadcrumbs] },
      })
    },
    async close() {
      await Promise.allSettled([...pending])
    },
  }
}

async function sendEnvelope(
  fetchImpl: typeof fetch,
  parsed: ParsedDsn,
  payload: Record<string, unknown>,
): Promise<void> {
  const body = [
    JSON.stringify({ event_id: payload.event_id, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: 'event', content_type: 'application/json' }),
    JSON.stringify(payload),
    '',
  ].join('\n')
  const response = await fetchImpl(parsed.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': authHeader(parsed),
    },
    body,
  })
  if (!response.ok) throw new Error(`Sentry responded ${response.status}`)
}

/** Resolve a Sentry sink from `MT_METRICS_SENTRY_*`; missing DSN disables it. */
export function sentrySinkFromConfig(config: MetricsSinkConfig): MetricsSink | null {
  const dsn = envValue(config, 'MT_METRICS_SENTRY_DSN')
  if (dsn === undefined) {
    config.logger.warn('Metrics sink sentry skipped: MT_METRICS_SENTRY_DSN is not set')
    return null
  }
  return createSentrySink({
    dsn,
    environment: envValue(config, 'MT_METRICS_SENTRY_ENVIRONMENT'),
    release: envValue(config, 'MT_METRICS_SENTRY_RELEASE'),
    breadcrumbLimit: numberValue(envValue(config, 'MT_METRICS_SENTRY_BREADCRUMBS'), 100),
    logger: config.logger,
  })
}
