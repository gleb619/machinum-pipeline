import type { ErrorPolicy } from './contexts.js'
import type { ExplainedPipeline, ExplainedStep } from './pipeline-explanation.js'
import type { PipelineStep, RetryPolicy } from './types.js'

/**
 * Read-only graph model of one declared pipeline, built from the explanation (which comes from the
 * loaded `Pipeline` object, not from parsing TypeScript). The webui serves it; the UI draws it.
 */

/** Node kind the UI draws (docs/steering/layout.md §10.5). */
export type PipelineNodeKind = 'source' | 'tool' | 'flatMap' | 'tap' | 'subflow' | 'fork' | 'target'

export interface PipelineGraphNode {
  /** Stable within one graph: `<pipelineId>#<1-based step index>`. */
  id: string
  kind: PipelineNodeKind
  /** Human label: URI, tool/splitter name, fork/subflow child id, or the raw step type. */
  name: string
  /** Original engine step type, preserved even when `kind` is mapped. */
  step: PipelineStep['type']
  /** Operator-facing one-line explanation of the step (from `mt explain`). */
  description?: string
  /** Expanded URI for source/target (and tool) steps, when the explanation carries one. */
  uri?: string
  /** Effective merged retry policy of a tool step. */
  retry?: RetryPolicy
  /** Effective merged error policy of a tool step. */
  onError?: ErrorPolicy
  /** Effective `Runner.runTool` concurrency of a valid tool step. */
  concurrency?: number
  cacheable?: boolean
  idempotent?: boolean
  /** Reserved for a future source location; v1 never emits it (runtime modules carry no AST). */
  loc?: { line: number; column?: number }
}

export interface PipelineGraphEdge {
  source: string
  target: string
}

export interface PipelineGraph {
  name: string
  nodes: PipelineGraphNode[]
  edges: PipelineGraphEdge[]
}

/**
 * Map one explained pipeline to a graph. Pure: reads the already-computed explanation, performs no
 * I/O, touches no registry. Nested pipelines are one node each (v1).
 */
export function buildPipelineGraph(explanation: ExplainedPipeline): PipelineGraph {
  const nodes: PipelineGraphNode[] = explanation.steps.map((step) => ({
    id: `${explanation.id}#${step.index}`,
    kind: kindOf(step),
    name: nodeName(step),
    step: step.type,
    ...detailsOf(step),
  }))
  const edges: PipelineGraphEdge[] = []
  for (let i = 1; i < nodes.length; i++) {
    edges.push({
      source: (nodes[i - 1] as PipelineGraphNode).id,
      target: (nodes[i] as PipelineGraphNode).id,
    })
  }
  return { name: explanation.id, nodes, edges }
}

/**
 * Optional explanation fields copied onto the graph node. Only present values are emitted so the
 * wire JSON stays unchanged for steps that carry no extra detail.
 */
function detailsOf(step: ExplainedStep): Partial<PipelineGraphNode> {
  const details: {
    description?: string
    uri?: string
    retry?: RetryPolicy
    onError?: ErrorPolicy
    concurrency?: number
    cacheable?: boolean
    idempotent?: boolean
  } = {}
  if (step.description) details.description = step.description
  if (step.uri) details.uri = step.uri
  if (step.retry) details.retry = step.retry
  if (step.onError) details.onError = step.onError
  if (step.concurrency !== undefined) details.concurrency = step.concurrency
  if (step.cacheable !== undefined) details.cacheable = step.cacheable
  if (step.idempotent !== undefined) details.idempotent = step.idempotent
  return details
}

function kindOf(step: ExplainedStep): PipelineNodeKind {
  switch (step.type) {
    case 'source':
      return 'source'
    case 'tool':
      return 'tool'
    case 'target':
      return 'target'
    case 'flatmap':
      return 'flatMap'
    case 'tap':
      return 'tap'
    case 'subflow':
      return 'subflow'
    case 'fork':
      return 'fork'
    // Engine-internal forms of a DSL op: batch is `.subflow('batch://…')`, split is a 1 → N fan-out.
    case 'batch':
      return 'subflow'
    case 'split':
      return 'flatMap'
    case 'filter':
      return 'tool'
    default: {
      const unreachable: never = step.type
      return unreachable
    }
  }
}

function nodeName(step: ExplainedStep): string {
  switch (step.type) {
    case 'source':
    case 'target':
      return step.uri ?? step.name ?? step.type
    case 'subflow':
    case 'fork':
    case 'batch':
      return step.name ?? step.nested?.[0]?.id ?? step.type
    default:
      return step.name ?? step.type
  }
}
