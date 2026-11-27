export interface ExplainRetryPolicy {
  max: number
  backoffMs: number
  strategy: string
  maxBackoffMs?: number
}

export interface ExplainedStep {
  index: number
  type: string
  name?: string
  stepIdName: string
  stepIdPattern: string
  eventStepId?: string
  checkpointNode?: string
  description: string
  cardinality: string
  retry?: ExplainRetryPolicy
  onError?: string
  concurrency?: number
  cacheable?: boolean
  idempotent?: boolean
  uri?: string
  alias?: string
  aliasError?: string
  /** `.fork(a, b, …)`: one isolated clone per branch, all branches run concurrently. */
  parallel?: true
  parallelNote?: string
  nested?: ExplainedPipeline[]
}

export interface ExplainedPipeline {
  id: string
  retry: ExplainRetryPolicy
  onError: string
  envDefaults?: Record<string, string>
  stepCount: number
  steps: ExplainedStep[]
}

export interface ExplainedRunnable {
  kind: 'pipeline' | 'process'
  id: string
  pipelineCount: number
  mode?: 'sync' | 'parallel'
  pipelines: ExplainedPipeline[]
}

/** Target echoed by a partial explanation (`?step=`); absent on the full model. */
export interface ExplainTargetMarker {
  pipelineId: string
  stepIndex: number
}

/** Subset of `mt explain --json` the drawer renders. */
export interface PipelineExplanation {
  schemaVersion: 1
  command: string
  file: string
  project: { name: string; root: string }
  runnable: ExplainedRunnable
  defaults: { retry: ExplainRetryPolicy; onError: string; concurrency: number }
  defaultsNote: string
  warnings: string[]
  runtime?: { note?: string }
  /** Present when the request asked for a partial explanation (`step`). */
  target?: ExplainTargetMarker
}

export interface ExplainResponse {
  declared: string
  explanation: PipelineExplanation
}

/** Partial-explanation request: keep steps `1..stepIndex`, optionally of one process child. */
export interface ExplainTargetRequest {
  /** Pipeline id sent as `?pipeline=`; inferred server-side when omitted. */
  pipelineName?: string
  /** 1-based step index sent as `?step=`. */
  stepIndex: number
}

/**
 * `GET /api/pipelines/explain?declared=` — never imports the pipeline on the client.
 *
 * Passing `target` builds the additive `&pipeline=` / `&step=` params for "explain up to here";
 * omitting it keeps the original full-model request unchanged.
 */
export async function fetchExplanation(
  declared: string,
  target?: ExplainTargetRequest,
): Promise<ExplainResponse> {
  const params = new URLSearchParams({ declared })
  if (target) {
    if (target.pipelineName !== undefined) params.set('pipeline', target.pipelineName)
    params.set('step', String(target.stepIndex))
  }
  const res = await fetch(`/api/pipelines/explain?${params.toString()}`)
  if (!res.ok) throw new Error(await errorMessage(res))
  return (await res.json()) as ExplainResponse
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body.error === 'string' && body.error.length > 0) return body.error
  } catch {
    // Non-JSON body: keep the status fallback.
  }
  return `HTTP ${res.status}`
}
