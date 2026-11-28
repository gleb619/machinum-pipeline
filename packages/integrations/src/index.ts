import { registerMetricsSinkFactory } from '@mt/core'
import { langfuseSinkFromConfig } from './langfuse.js'
import { otelSinkFromConfig } from './otel.js'
import { prometheusSinkFromConfig } from './prometheus.js'
import { sentrySinkFromConfig } from './sentry.js'

/**
 * `@mt/integrations` — optional telemetry exporters for the `@mt/core` metrics
 * bus. Importing this package (or any host that does, e.g. the CLI) registers
 * the built-in factories, so `MT_METRICS_SINKS=prometheus,sentry` and
 * `mt.json -> metrics.sinks` resolve without extra code.
 *
 * Core stays vendor-free: every exporter here is plain HTTP + Node stdlib.
 */

registerMetricsSinkFactory('prometheus', prometheusSinkFromConfig)
registerMetricsSinkFactory('otel', otelSinkFromConfig)
registerMetricsSinkFactory('sentry', sentrySinkFromConfig)
registerMetricsSinkFactory('langfuse', langfuseSinkFromConfig)

export * from './langfuse.js'
export * from './otel.js'
export * from './prometheus.js'
export * from './sentry.js'
