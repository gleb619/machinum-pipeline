/** Wire copies of the `mt explain --json` and graph payloads (layout.md §11.2). */

export interface StepLocation {
  readonly file?: string
  readonly line: number
  readonly column?: number
}

export interface RetryPolicyView {
  readonly strategy: string
  readonly max: number
  readonly backoffMs: number
  readonly maxBackoffMs?: number
}

export type ErrorPolicyView = 'fail-run' | 'skip-item' | 'dead-letter'

export interface ToolArgView {
  readonly name: string
  readonly target: 'item' | 'meta' | 'variable'
  readonly direction?: 'in' | 'out'
  readonly type?: string
  readonly required?: boolean
  readonly description: string
  readonly default?: string
}

export interface AnnotationView {
  readonly kind: string
  readonly id: string
  readonly name?: string
  readonly description?: string
}

export interface ExplainedStepView {
  readonly index: number
  readonly type: string
  readonly name?: string
  readonly description: string
  readonly cardinality: string
  readonly uri?: string
  readonly retry?: RetryPolicyView
  readonly onError?: ErrorPolicyView
  readonly concurrency?: number
  readonly cacheable?: boolean
  readonly idempotent?: boolean
  readonly version?: string
  readonly args?: readonly ToolArgView[]
  readonly annotations?: readonly AnnotationView[]
  readonly parallel?: true
  readonly parallelNote?: string
  readonly size?: number
  readonly nested?: readonly ExplainedPipelineView[]
  readonly loc?: StepLocation
}

export interface ExplainedPipelineView {
  readonly id: string
  readonly steps: readonly ExplainedStepView[]
}

export interface ExplainedRunnableView {
  readonly kind: 'pipeline' | 'process'
  readonly id: string
  readonly pipelines: readonly ExplainedPipelineView[]
}

export interface PipelineExplanationView {
  readonly schemaVersion: 1
  readonly file: string
  readonly runnable: ExplainedRunnableView
  readonly warnings?: readonly string[]
}

export type PipelineNodeKind =
  | 'source'
  | 'tool'
  | 'flatMap'
  | 'tap'
  | 'subflow'
  | 'fork'
  | 'target'
  | 'events'

export interface PipelineGraphBranch {
  readonly name: string
  readonly pipelineId: string
  readonly entry: string
  readonly exit: string
  readonly nodes: readonly PipelineGraphNode[]
  readonly edges: readonly PipelineGraphEdge[]
}

export interface PipelineGraphContainer {
  readonly name: string
  readonly pipelineId: string
  readonly mode: 'subflow' | 'batch'
  readonly size?: number
  readonly entry: string
  readonly exit: string
  readonly nodes: readonly PipelineGraphNode[]
  readonly edges: readonly PipelineGraphEdge[]
}

export interface PipelineGraphNode {
  readonly id: string
  readonly kind: PipelineNodeKind
  readonly name: string
  readonly step: string
  readonly description?: string
  readonly cardinality?: string
  readonly uri?: string
  readonly retry?: RetryPolicyView
  readonly onError?: ErrorPolicyView
  readonly concurrency?: number
  readonly cacheable?: boolean
  readonly idempotent?: boolean
  readonly version?: string
  readonly args?: readonly ToolArgView[]
  readonly annotations?: readonly AnnotationView[]
  readonly parallel?: true
  readonly parallelNote?: string
  readonly branches?: readonly PipelineGraphBranch[]
  readonly container?: PipelineGraphContainer
  readonly loc?: StepLocation
}

export interface PipelineGraphEdge {
  readonly source: string
  readonly target: string
}

export interface PipelineGraph {
  readonly name: string
  readonly nodes: readonly PipelineGraphNode[]
  readonly edges: readonly PipelineGraphEdge[]
}

export interface PipelineGraphResponse {
  readonly declared: string
  readonly pipelines: readonly PipelineGraph[]
}

/** Map every pipeline in the explanation to the wire graph the shared pane draws. */
export function toGraphResponse(
  declared: string,
  explanation: PipelineExplanationView,
): PipelineGraphResponse {
  return {
    declared,
    pipelines: explanation.runnable.pipelines.map((pipeline) => buildPipelineGraph(pipeline)),
  }
}

export function buildPipelineGraph(explanation: ExplainedPipelineView): PipelineGraph {
  const { nodes, edges } = buildNodes(explanation, '')
  return { name: explanation.id, nodes, edges }
}

interface GraphParts {
  readonly nodes: PipelineGraphNode[]
  readonly edges: PipelineGraphEdge[]
}

function buildNodes(explanation: ExplainedPipelineView, prefix: string): GraphParts {
  const nodes: PipelineGraphNode[] = explanation.steps.map((step) => {
    const node: PipelineGraphNode = {
      id: `${prefix}${explanation.id}#${step.index}`,
      kind: kindOf(step),
      name: nodeName(step),
      step: step.type,
      ...detailsOf(step),
    }
    if (step.type === 'fork' && step.nested && step.nested.length > 0) {
      return { ...node, branches: step.nested.map((nested) => buildBranch(nested, node.id)) }
    }
    const containerMode =
      step.type === 'subflow' || step.type === 'batch'
        ? step.type
        : step.type === 'split'
          ? 'subflow'
          : undefined
    if (containerMode) {
      const nested = step.nested?.[0]
      if (nested) {
        return {
          ...node,
          container: buildContainer(nested, node.id, containerMode, step.size),
        }
      }
    }
    return node
  })
  const edges: PipelineGraphEdge[] = []
  for (let i = 1; i < nodes.length; i++) {
    edges.push({
      source: (nodes[i - 1] as PipelineGraphNode).id,
      target: (nodes[i] as PipelineGraphNode).id,
    })
  }
  return { nodes, edges }
}

function buildBranch(nested: ExplainedPipelineView, forkNodeId: string): PipelineGraphBranch {
  const { nodes, edges } = buildNodes(nested, `${forkNodeId}::`)
  return {
    name: nested.id,
    pipelineId: nested.id,
    entry: nodes[0]?.id ?? '',
    exit: nodes[nodes.length - 1]?.id ?? '',
    nodes,
    edges,
  }
}

function buildContainer(
  nested: ExplainedPipelineView,
  containerNodeId: string,
  mode: 'subflow' | 'batch',
  size: number | undefined,
): PipelineGraphContainer {
  const { nodes, edges } = buildNodes(nested, `${containerNodeId}::`)
  return {
    name: nested.id,
    pipelineId: nested.id,
    mode,
    ...(size !== undefined ? { size } : {}),
    entry: nodes[0]?.id ?? '',
    exit: nodes[nodes.length - 1]?.id ?? '',
    nodes,
    edges,
  }
}

function detailsOf(step: ExplainedStepView): Partial<PipelineGraphNode> {
  const details: {
    description?: string
    cardinality?: string
    uri?: string
    retry?: RetryPolicyView
    onError?: ErrorPolicyView
    concurrency?: number
    cacheable?: boolean
    idempotent?: boolean
    version?: string
    args?: readonly ToolArgView[]
    annotations?: readonly AnnotationView[]
    parallel?: true
    parallelNote?: string
    loc?: StepLocation
  } = {}
  if (step.description) details.description = step.description
  if (step.cardinality) details.cardinality = step.cardinality
  if (step.uri) details.uri = step.uri
  if (step.retry) details.retry = step.retry
  if (step.onError) details.onError = step.onError
  if (step.concurrency !== undefined) details.concurrency = step.concurrency
  if (step.cacheable !== undefined) details.cacheable = step.cacheable
  if (step.idempotent !== undefined) details.idempotent = step.idempotent
  if (step.version) details.version = step.version
  if (step.args) details.args = step.args.map(copyToolArg)
  if (step.annotations) details.annotations = step.annotations.map((entry) => ({ ...entry }))
  if (step.parallel) {
    details.parallel = true
    if (step.parallelNote) details.parallelNote = step.parallelNote
  }
  if (step.loc) details.loc = { ...step.loc }
  return details
}

function copyToolArg(arg: ToolArgView): ToolArgView {
  return {
    name: arg.name,
    target: arg.target,
    ...(arg.direction !== undefined ? { direction: arg.direction } : {}),
    ...(arg.type !== undefined ? { type: arg.type } : {}),
    ...(arg.required !== undefined ? { required: arg.required } : {}),
    description: arg.description,
    ...(arg.default !== undefined ? { default: arg.default } : {}),
  }
}

function kindOf(step: ExplainedStepView): PipelineNodeKind {
  switch (step.type) {
    case 'source':
      return isEventUri(step.uri) ? 'events' : 'source'
    case 'target':
      return isEventUri(step.uri) ? 'events' : 'target'
    case 'tool':
    case 'filter':
      return 'tool'
    case 'flatmap':
    case 'split':
      return 'flatMap'
    case 'tap':
      return 'tap'
    case 'subflow':
    case 'batch':
      return 'subflow'
    case 'fork':
      return 'fork'
    default:
      return 'tool'
  }
}

function isEventUri(uri: string | undefined): boolean {
  return typeof uri === 'string' && /^(?:events|emit):/i.test(uri)
}

function nodeName(step: ExplainedStepView): string {
  switch (step.type) {
    case 'source':
    case 'target':
      return step.uri ?? step.name ?? step.type
    case 'subflow':
    case 'batch':
      return step.name ?? step.nested?.[0]?.id ?? step.type
    case 'fork':
      return step.name ?? (step.parallel ? step.type : (step.nested?.[0]?.id ?? step.type))
    default:
      return step.name ?? step.type
  }
}
