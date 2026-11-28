# Integrations — metrics sinks / exporters

> Optional telemetry exporters for the `@mt/core` metrics bus. Part of
> [the core steering doc](core.md); implementation lives in `packages/integrations` (`@mt/integrations`).

## Bus contract (`@mt/core`)

`MetricsSink` is the only vendor-facing seam. Core never imports an exporter:

```ts
interface MetricsSink {
  readonly name: string
  open(): void | Promise<void>
  accept(event: MetricsEvent): void | Promise<void>
  close(): void | Promise<void>
  acceptRun?(summary: MetricsRunSummary): void | Promise<void>
}
```

- `BufferedMetricsRecorder.record()` fans the event out to every attached sink **immediately**
  (fire-and-forget; SQLite buffering is independent). A slow exporter never delays a tool.
- A sink failure is warn-logged; after 3 strikes (`sinkStrikeLimit`) the sink is disabled for the
  rest of the run. Metrics never fail or block a run.
- `close()` flushes the store, delivers `acceptRun(summary)`, then closes every sink.
- `MT_METRICS=false` skips recorder creation entirely — no DB file, no sinks.

## Registration and config

| Mechanism | Use |
|---|---|
| `registerMetricsSink(sink)` | Programmatic instance; attached to every recorder created afterwards. Process-global. |
| `registerMetricsSinkFactory(name, factory)` | Named factory for env/mt.json resolution. Built-ins register on `import '@mt/integrations'`. |
| `MT_METRICS_SINKS` | Comma list: `prometheus,otel,sentry:dsn-in-option` — `name:opt1\|opt2` options. |
| `mt.json -> metrics.sinks` | Array of the same strings; merged with the env list. |

Unknown names warn (`Metrics sink '<name>' is not registered; skipping`) and never fail a run.
An exporter that needs credentials returns `null` from its factory when they are missing (one WARN).
`metricsSinksFromSettings()` reads the mt.json key; the CLI imports `@mt/integrations` so env-config
works without extra code.

## Exporters

| Name | Transport | What it maps |
|---|---|---|
| `prometheus` | pull: HTTP `/metrics` (shared listener) or push: Pushgateway `PUT` | counters `mt_steps_total`, histograms `mt_step_duration_seconds`, run counters/histograms |
| `otel` | OTLP/HTTP JSON (`/v1/metrics`, `/v1/traces`) | run = trace, tool/stage = span; delta sums + duration/token histograms |
| `sentry` | Sentry envelope API | failure event per error tool/stage (stage path + message), run-failure event, ok steps as breadcrumbs |
| `langfuse` | `POST /api/public/ingestion` | trace per run; generation when `tokens` is present, span otherwise |

All four are plain `fetch` + Node stdlib — core stays SDK-free and no exporter adds a runtime
dependency. Each is also usable directly (`createPrometheusSink`, `createOtelSink`,
`createSentrySink`, `createLangfuseSink`).

### Prometheus / Grafana

Pull is the default. `createPrometheusSink({ port: 0 })` binds an ephemeral port and exposes
`address()` for tests; the route is served through `acquireListener`, so it shares an existing
`mt serve` listener. Push mode appends `/metrics/job/<job>` unless the URL already contains
`/metrics/job/`. The text registry (`PrometheusRegistry`) is deterministic, escapes label values,
and emits cumulative buckets + `_sum` + `_count`.

### OpenTelemetry

The sink posts OTLP/HTTP JSON directly (the spec is stable), so OTel-compatible backends
(Grafana Tempo/Mimir, LangSmith, Braintrust, Helicone) work without installing `@opentelemetry/*`.
Batches flush at `batchSize` (default 100), on a 5s unref'd timer, and on `close()`. A non-2xx
response throws so the bus circuit breaker can disable a broken collector.

### Sentry

DSN parsing derives the envelope endpoint + `X-Sentry-Auth`. `MetricsEvent.stagePath` is attached as
the `stage_path` tag, so a `StageError` from a nested chain is attributed to the stage that threw.
Breadcrumbs are capped (default 100) and attached to the next error event.

### Langfuse

`MetricsEvent.tokens` (provider-reported usage) becomes `usage.total` on a generation; cost is not
inferred from router logs yet. All identity fields (run, pipeline, step, stage path, outcome) land in
`metadata`. Missing public/secret keys disable the sink with one WARN.

## Feeding `wrap()` stage events

Stage telemetry uses the same bus without changing `wrap.ts`. Build the interceptor with the
converter from `@mt/core` and the recorder exposed on `RunContext.metrics`:

```ts
import { stageMetricsInterceptor, wrap } from '@mt/core'

const chain = wrap('doc', parseStage, emitStage).intercept(
  stageMetricsInterceptor(
    (event) => ctx.run.metrics?.record(event),
    {
      runId: ctx.run.runId,
      pipelineId: ctx.run.pipelineId,
      stepName: ctx.step.stepId,
      toolName: 'chapter-doc',
      exchangeId: ex.id,
    },
  ),
)
```

`stageMetricsInterceptor` is an `around` interceptor: it times the stage, emits `outcome: 'ok'`,
and re-throws after emitting the error event. `stageResultToMetrics` / `stageErrorToMetrics` are
exported for callers that already have an `after` hook or a `StageError`.

## Env reference

The full table lives in [tech.md](tech.md#environment-variables). Keys:
`MT_METRICS_SINKS`, `MT_METRICS_PROMETHEUS_{MODE,HOST,PORT,PATH,PUSHGATEWAY,JOB}`,
`MT_METRICS_OTEL_{ENDPOINT,SERVICE,HEADERS,BATCH_SIZE,FLUSH_MS}`,
`MT_METRICS_SENTRY_{DSN,ENVIRONMENT,RELEASE,BREADCRUMBS}`,
`MT_METRICS_LANGFUSE_{URL,PUBLIC_KEY,SECRET_KEY,BATCH_SIZE}`.
