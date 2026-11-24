import type { ErrorPolicy } from '../contexts.js'
import type { PipelineStep, RetryPolicy } from '../types.js'

/**
 * The explanation model behind `mt explain` and the webui graph route.
 *
 * The pipeline module is imported (top-level module code runs, exactly like `mt run`), but no
 * Runner/source/tool/target/lifecycle hook is started and no `.mt/runs/<runId>/` directory is
 * created. The model is pure with respect to streams: it never patches `process.stdout` (the CLI
 * does that around the call so `mt explain --json` stays parseable).
 */

export interface ExplainedStep {
  index: number
  type: PipelineStep['type']
  /** Human-readable name: tool/splitter name or the declared fork/batch name. */
  name?: string
  /** Name token used by Runner.nextStepId: `config.name ?? step.type`. */
  stepIdName: string
  /** Runtime step id template. `<seq>` is assigned by the Runner at run time. */
  stepIdPattern: string
  /** Runtime `step-done` event/log id template, when the step emits one. */
  eventStepId?: string
  /** Checkpoint node template for nested steps (fork/subflow/batch scope). */
  checkpointNode?: string
  description: string
  cardinality: string
  /** Present on tool steps: effective merged retry policy. */
  retry?: RetryPolicy
  /** Present on tool steps: effective merged error policy. */
  onError?: ErrorPolicy
  /** Present on valid tool steps: effective Runner.runTool concurrency. */
  concurrency?: number
  cacheable?: boolean
  idempotent?: boolean
  uri?: string
  /** Original `@alias` when the URI came from `mt.json` -> `uris`. */
  alias?: string
  aliasError?: string
  /** Present on source steps with a Source instance. */
  sourceLifestyle?: string
  /** Present on source steps with a Source instance; true when it implements resume(). */
  sourceResumable?: boolean
  /** Present on target steps with a Target instance; true when it implements checkpoint(). */
  targetDurableCheckpoint?: boolean
  /** Present on split steps: the splitter lookup key (`paragraphs://`, `#lines`, ...). */
  splitterType?: string
  /** Nested pipelines (fork/subflow/batch scope). */
  nested?: ExplainedPipeline[]
}

export interface ExplainedPipeline {
  id: string
  retry: RetryPolicy
  onError: ErrorPolicy
  /** Declared pipeline-scoped env defaults from defineProcess().config({ env }). */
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

export interface ExplainedRuntime {
  note: string
  runDir: string
  cacheDir: string
  files: Record<string, string>
  eventOrder: string[]
  states: string[]
  stateMachineNote: string
  eventTypes: string[]
  hooks: Record<string, string | undefined>
}

export interface PipelineExplanation {
  schemaVersion: 1
  command: 'mt explain'
  file: string
  project: { name: string; root: string }
  /** Declared mt.json LLM fallback; environment variables override it at run time. */
  llm?: {
    tool?: string
    model?: string
    note: string
  }
  defaults: {
    retry: RetryPolicy
    onError: ErrorPolicy
    concurrency: number
  }
  defaultsNote: string
  runnable: ExplainedRunnable
  runtime: ExplainedRuntime
  warnings: string[]
}
