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
}

export interface ExplainResponse {
  declared: string
  explanation: PipelineExplanation
}

/** `GET /api/pipelines/explain?declared=` — never imports the pipeline on the client. */
export async function fetchExplanation(declared: string): Promise<ExplainResponse> {
  const res = await fetch(`/api/pipelines/explain?declared=${encodeURIComponent(declared)}`)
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
