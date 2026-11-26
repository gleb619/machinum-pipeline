import type { ErrorPolicy } from './contexts.js'
import type { ExplainedPipeline, ExplainedStep } from './pipeline-explanation.js'
import type { AnnotationInfo } from './pipeline-explanation/types.js'
import type { PipelineStep, RetryPolicy, StepLoc, ToolArg } from './types.js'

/**
 * Read-only graph model of one declared pipeline, built from the explanation (which comes from the
 * loaded `Pipeline` object, not from parsing TypeScript). The webui serves it; the UI draws it.
 */

/** Node kind the UI draws (docs/steering/layout.md §10.5). */
export type PipelineNodeKind =
  | 'source'
  | 'tool'
  | 'flatMap'
  | 'tap'
  | 'subflow'
  | 'fork'
  | 'target'
  /** Event-bus endpoint: a `source`/`target` step whose URI scheme is `events` or `emit`. */
  | 'events'

/**
 * One parallel lane of a `.fork()`. `nodes`/`edges` form a self-contained graph whose ids are
 * prefixed with the owning fork node id, so every id is unique inside the whole graph.
 */
export interface PipelineGraphBranch {
  /** Nested pipeline id, used as the lane label. */
  name: string
  pipelineId: string
  /** First node id of the branch (empty when the nested pipeline has no steps). */
  entry: string
  /** Last node id of the branch (empty when the nested pipeline has no steps). */
  exit: string
  nodes: PipelineGraphNode[]
  edges: PipelineGraphEdge[]
}

/** Wire-safe copy of one declared tool argument. */
export interface ToolArgInfo {
  name: string
  target: ToolArg['target']
  direction?: ToolArg['direction']
  type?: string
  required?: boolean
  description: string
  default?: string
}

/**
 * One nested `subflow`/`batch` pipeline rendered inside its owning node. `nodes`/`edges` are a
 * self-contained graph whose ids are prefixed with `<containerNodeId>::`, recursively.
 */
export interface PipelineGraphContainer {
  /** Nested pipeline id, used as the container label. */
  name: string
  pipelineId: string
  mode: 'subflow' | 'batch'
  /** Declared batch size; absent when deferred to MT_BATCH_SIZE. */
  size?: number
  /** First node id of the nested pipeline (empty when it has no steps). */
  entry: string
  /** Last node id of the nested pipeline (empty when it has no steps). */
  exit: string
  nodes: PipelineGraphNode[]
  edges: PipelineGraphEdge[]
}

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
  /** Declared data-shape change, e.g. `1 → N` or the batch grouping rule. */
  cardinality?: string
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
  /** Declared `Tool.version` of a tool step. */
  version?: string
  /** Declared `Tool.args` of a tool step, copied for the wire. */
  args?: readonly ToolArgInfo[]
  /** Runtime annotations of a tool/filter step; unknown kinds are preserved. */
  annotations?: readonly AnnotationInfo[]
  /** True on a `.fork(a, b, …)` step: the branches run concurrently. */
  parallel?: true
  /** Human note for a parallel step ("branches run in parallel"). */
  parallelNote?: string
  /** Parallel lanes of a `fork` step, one per nested pipeline; absent on every other node. */
  branches?: PipelineGraphBranch[]
  /** Nested pipeline of a `subflow`/`batch` step; absent on every other node. */
  container?: PipelineGraphContainer
  /** Runtime-captured DSL call site of the step (file + 1-based line/column). */
  loc?: StepLoc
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
 * I/O, touches no registry. A `fork` step keeps its nested pipelines as parallel branches.
 */
export function buildPipelineGraph(explanation: ExplainedPipeline): PipelineGraph {
  const { nodes, edges } = buildNodes(explanation, '')
  return { name: explanation.id, nodes, edges }
}

interface GraphParts {
  nodes: PipelineGraphNode[]
  edges: PipelineGraphEdge[]
}

/**
 * Build nodes/edges of one explained pipeline. `prefix` keeps the ids globally unique when the
 * pipeline is a fork branch (`<forkNodeId>::`) or nests deeper.
 */
function buildNodes(explanation: ExplainedPipeline, prefix: string): GraphParts {
  const nodes: PipelineGraphNode[] = explanation.steps.map((step) => {
    const node: PipelineGraphNode = {
      id: `${prefix}${explanation.id}#${step.index}`,
      kind: kindOf(step),
      name: nodeName(step),
      step: step.type,
      ...detailsOf(step),
    }
    if (step.type === 'fork' && step.nested && step.nested.length > 0) {
      node.branches = step.nested.map((nested) => buildBranch(nested, node.id))
    }
    // A split-form `.subflow('<scheme>://', pipe)` is a fan-out whose child pipeline runs once
    // as a side branch; show it as a container under the split node like an inline subflow.
    const containerMode =
      step.type === 'subflow' || step.type === 'batch'
        ? step.type
        : step.type === 'split'
          ? 'subflow'
          : undefined
    if (containerMode) {
      const nested = step.nested?.[0]
      if (nested) {
        node.container = buildContainer(nested, node.id, containerMode, step.size)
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

/** One nested pipeline of a fork as a lane whose node ids start with `<forkNodeId>::`. */
function buildBranch(nested: ExplainedPipeline, forkNodeId: string): PipelineGraphBranch {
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

/** One nested subflow/batch pipeline; node ids start with `<containerNodeId>::`. */
function buildContainer(
  nested: ExplainedPipeline,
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

/**
 * Optional explanation fields copied onto the graph node. Only present values are emitted so the
 * wire JSON stays unchanged for steps that carry no extra detail.
 */
function detailsOf(step: ExplainedStep): Partial<PipelineGraphNode> {
  const details: {
    description?: string
    cardinality?: string
    uri?: string
    retry?: RetryPolicy
    onError?: ErrorPolicy
    concurrency?: number
    cacheable?: boolean
    idempotent?: boolean
    version?: string
    args?: readonly ToolArgInfo[]
    annotations?: readonly AnnotationInfo[]
    parallel?: true
    parallelNote?: string
    loc?: StepLoc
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
  if (step.args) details.args = step.args.map((arg) => copyToolArg(arg))
  if (step.annotations) {
    details.annotations = step.annotations.map((annotation) => ({ ...annotation }))
  }
  if (step.parallel) {
    details.parallel = true
    if (step.parallelNote) details.parallelNote = step.parallelNote
  }
  if (step.loc) details.loc = { ...step.loc }
  return details
}

function copyToolArg(arg: ToolArg): ToolArgInfo {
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

function kindOf(step: ExplainedStep): PipelineNodeKind {
  switch (step.type) {
    case 'source':
      return isEventUri(step.uri) ? 'events' : 'source'
    case 'tool':
      return 'tool'
    case 'target':
      return isEventUri(step.uri) ? 'events' : 'target'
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

/**
 * True when a source/target URI speaks the event bus (`events://` subscribe, `emit://` publish).
 * A broken alias keeps the expanded raw URI, so only the scheme decides.
 */
function isEventUri(uri: string | undefined): boolean {
  if (!uri) return false
  return /^(?:events|emit):/i.test(uri)
}

function nodeName(step: ExplainedStep): string {
  switch (step.type) {
    case 'source':
    case 'target':
      return step.uri ?? step.name ?? step.type
    case 'subflow':
    case 'batch':
      return step.name ?? step.nested?.[0]?.id ?? step.type
    case 'fork':
      // A fan-out used to be labelled with its first branch id (`pipe04-counts`), which reads
      // like the branch owns the fan-out. Name the step itself; the lanes carry branch labels.
      return step.name ?? (step.parallel ? step.type : (step.nested?.[0]?.id ?? step.type))
    default:
      return step.name ?? step.type
  }
}
