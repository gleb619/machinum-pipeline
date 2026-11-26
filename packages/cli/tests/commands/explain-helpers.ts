export const retry = { max: 3, backoffMs: 1000, strategy: 'exp' as const }

export interface JsonRetry {
  max: number
  backoffMs: number
  strategy: string
  maxBackoffMs?: number
}

export interface JsonStep {
  type: string
  name?: string
  stepIdName?: string
  stepIdPattern?: string
  eventStepId?: string
  checkpointNode?: string
  description?: string
  cardinality?: string
  retry?: JsonRetry
  onError?: string
  concurrency?: number
  cacheable?: boolean
  idempotent?: boolean
  sourceLifestyle?: string
  sourceResumable?: boolean
  targetDurableCheckpoint?: boolean
  splitterType?: string
  /** `.fork(a, b, …)`: branches run concurrently. */
  parallel?: true
  parallelNote?: string
  nested?: JsonPipeline[]
}

export interface JsonPipeline {
  id: string
  retry: JsonRetry
  onError: string
  envDefaults?: Record<string, string>
  stepCount: number
  steps: JsonStep[]
}

export interface JsonExplanation {
  project: { name: string; root: string }
  llm?: { tool?: string; model?: string; note: string }
  defaults: { retry: JsonRetry; onError: string; concurrency: number }
  runnable: {
    kind: 'pipeline' | 'process'
    id: string
    pipelineCount: number
    mode?: 'sync' | 'parallel'
    pipelines: JsonPipeline[]
  }
  runtime: {
    files: Record<string, string>
    eventOrder: string[]
    hooks: Record<string, string | undefined>
  }
  warnings: string[]
}

export function toolStep(
  name: string,
  description = `${name} description`,
  overrides: { retry?: Partial<JsonRetry>; onError?: string; concurrency?: string } = {},
) {
  return {
    type: 'tool',
    config: {
      name,
      version: '1.2.3',
      description: description,
      tool: {
        name,
        version: '1.2.3',
        description: description,
        cacheable: true,
        invoke: async (ex: unknown) => ex,
      },
      ...overrides,
    },
  }
}

export function simplePipeline(id = 'demo') {
  return {
    id,
    retry,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
      toolStep('echo'),
      { type: 'target', config: { uri: 'md://./out' } },
    ],
  }
}
