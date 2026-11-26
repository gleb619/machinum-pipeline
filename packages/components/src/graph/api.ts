import type { StepKind, StepLocation } from './nodes'

/** Kinds that only mark the pipeline boundary; everything else is real work. */
const BOUNDARY_KINDS: ReadonlySet<StepKind> = new Set<StepKind>(['source', 'target', 'events'])

/** Structurally identical to core's `RetryPolicy`; components does not depend on `@mt/core`. */
export interface GraphRetryPolicy {
  readonly strategy: string
  readonly max: number
  readonly backoffMs: number
  readonly maxBackoffMs?: number
}

export type GraphErrorPolicy = 'fail-run' | 'skip-item' | 'dead-letter'

/** Wire copy of one declared tool argument. */
export interface GraphToolArg {
  readonly name: string
  readonly target: 'item' | 'meta' | 'variable'
  readonly direction?: 'in' | 'out'
  readonly type?: string
  readonly required?: boolean
  readonly description: string
  readonly default?: string
}

/** Wire copy of one runtime tool/filter annotation. Unknown kinds are preserved. */
export interface GraphAnnotation {
  readonly kind: string
  readonly id: string
  readonly name?: string
  readonly description?: string
}

/** One parallel lane of a `.fork()` (wire shape of core's `PipelineGraphBranch`). */
export interface PipelineGraphBranch {
  readonly name: string
  readonly pipelineId: string
  /** First node id of the branch; empty when the nested pipeline has no steps. */
  readonly entry: string
  /** Last node id of the branch; empty when the nested pipeline has no steps. */
  readonly exit: string
  readonly nodes: readonly PipelineGraphNode[]
  readonly edges: readonly PipelineGraphEdge[]
}

/** One nested `subflow`/`batch` pipeline rendered inside its owning node. */
export interface PipelineGraphContainer {
  readonly name: string
  readonly pipelineId: string
  readonly mode: 'subflow' | 'batch'
  /** Declared batch size; absent when deferred to MT_BATCH_SIZE. */
  readonly size?: number
  /** First node id of the nested pipeline; empty when it has no steps. */
  readonly entry: string
  /** Last node id of the nested pipeline; empty when it has no steps. */
  readonly exit: string
  readonly nodes: readonly PipelineGraphNode[]
  readonly edges: readonly PipelineGraphEdge[]
}

/** Wire shape of `GET /api/pipelines/graph?declared=…` (T268). */
export interface PipelineGraphNode {
  readonly id: string
  readonly kind: StepKind
  readonly name: string
  readonly step: string
  /** Operator-facing one-line explanation from `mt explain`. */
  readonly description?: string
  /** Declared data-shape change, e.g. `1 → N` or the batch grouping rule. */
  readonly cardinality?: string
  /** Expanded URI for source/target (and tool) steps. */
  readonly uri?: string
  readonly retry?: GraphRetryPolicy
  readonly onError?: GraphErrorPolicy
  readonly concurrency?: number
  readonly cacheable?: boolean
  readonly idempotent?: boolean
  /** Declared `Tool.version` of a tool step. */
  readonly version?: string
  /** Declared `Tool.args` of a tool step. */
  readonly args?: readonly GraphToolArg[]
  /** Runtime annotations of a tool/filter step. */
  readonly annotations?: readonly GraphAnnotation[]
  readonly loc?: StepLocation & { readonly file?: string }
  /** `.fork(a, b, …)`: the branches run concurrently. */
  readonly parallel?: true
  /** Human note for a parallel step ("branches run in parallel"). */
  readonly parallelNote?: string
  /** Parallel lanes of a `fork` step, one per nested pipeline. */
  readonly branches?: readonly PipelineGraphBranch[]
  /** Nested pipeline of a `subflow`/`batch`/split-form `subflow('<scheme>://', pipe)` step. */
  readonly container?: PipelineGraphContainer
  /** Client-only: lane index filled by {@link aggregatePipelines}; the server never sends it. */
  readonly lane?: number
  /** Client-only: branch lane name, filled by the pane while flattening forks. */
  readonly branch?: string
  /** Client-only: branch pipeline id, filled by the pane while flattening forks. */
  readonly pipelineId?: string
}

export interface PipelineGraphEdge {
  readonly source: string
  readonly target: string
}

/** One stacked lane in the aggregate "All pipelines" graph. */
export interface PipelineLane {
  readonly name: string
  readonly index: number
  readonly nodeCount: number
}

export interface PipelineGraph {
  readonly name: string
  readonly nodes: PipelineGraphNode[]
  readonly edges: PipelineGraphEdge[]
  /** Client-only: present on the aggregate graph, one entry per process pipeline. */
  readonly lanes?: readonly PipelineLane[]
}

export interface PipelineGraphResponse {
  readonly declared: string
  readonly pipelines: PipelineGraph[]
}

/** Selector value that renders every process pipeline stacked in lanes. */
export const ALL_PIPELINES = '__all__'

/** Vertical distance between two stacked pipeline lanes in the aggregate graph. */
export const LANE_GAP = 190

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body.error === 'string' && body.error) return body.error
  } catch {
    // Non-JSON error body: keep the status fallback.
  }
  return `HTTP ${res.status}`
}

export async function fetchPipelineGraph(declared: string): Promise<PipelineGraphResponse> {
  const res = await fetch(`/api/pipelines/graph?declared=${encodeURIComponent(declared)}`)
  if (!res.ok) throw new Error(await errorMessage(res))
  return (await res.json()) as PipelineGraphResponse
}

/** True when the graph contains at least one tool/DSL step between source and target. */
export function graphHasWorkNodes(graph: PipelineGraph): boolean {
  return graph.nodes.some((node) => !BOUNDARY_KINDS.has(node.kind))
}

/**
 * Pick the graph a process tab should show first: the first pipeline that actually does work,
 * otherwise the first pipeline. A process of one pipeline always lands on that pipeline.
 */
export function pickDefaultGraph(graphs: readonly PipelineGraph[]): PipelineGraph | null {
  return graphs.find(graphHasWorkNodes) ?? graphs[0] ?? null
}

export interface PipelineSelectorOption {
  readonly value: string
  readonly label: string
}

export interface PipelineSelector {
  readonly options: readonly PipelineSelectorOption[]
  /** `__all__` whenever a process has more than one pipeline. */
  readonly defaultValue: string
}

/**
 * Build the compact header selector. A single-pipeline file has no selector (`options.length`
 * 1) and simply renders that graph; a process opens on the aggregate lane view.
 */
export function pipelineSelector(graphs: readonly PipelineGraph[]): PipelineSelector {
  if (graphs.length <= 1) {
    const only = graphs[0]
    return {
      options: only ? [{ value: only.name, label: only.name }] : [],
      defaultValue: only?.name ?? '',
    }
  }
  return {
    options: [
      { value: ALL_PIPELINES, label: `All pipelines (${graphs.length})` },
      ...graphs.map((graph) => ({ value: graph.name, label: graph.name })),
    ],
    defaultValue: ALL_PIPELINES,
  }
}

/**
 * Aggregate every process child into one Vue Flow graph for the "All pipelines" mode. Node ids
 * get a `<pipeline>::` prefix (ids are only required to be unique inside one graph), edges stay
 * within their pipeline, and every node carries its `lane` index so the pane can stack lanes
 * vertically. Fork branches keep the same prefix on their nodes, edges, entry and exit. The
 * result is display-only; it is never sent back to the server.
 */
export function aggregatePipelines(graphs: readonly PipelineGraph[]): PipelineGraph {
  const nodes: PipelineGraphNode[] = []
  const edges: PipelineGraphEdge[] = []
  const lanes: PipelineLane[] = []
  graphs.forEach((graph, index) => {
    const prefix = `${graph.name}::`
    lanes.push({ name: graph.name, index, nodeCount: graph.nodes.length })
    for (const node of graph.nodes) {
      nodes.push({
        ...prefixBranches(prefixContainers(node, prefix, index), prefix, index),
        id: `${prefix}${node.id}`,
        lane: index,
      })
    }
    for (const edge of graph.edges) {
      edges.push({
        source: `${prefix}${edge.source}`,
        target: `${prefix}${edge.target}`,
      })
    }
  })
  return { name: ALL_PIPELINES, nodes, edges, lanes }
}

/** Prefix a fork node's branch ids (and lane tag inside branches) with the aggregate prefix. */
function prefixBranches(node: PipelineGraphNode, prefix: string, lane: number): PipelineGraphNode {
  if (!node.branches || node.branches.length === 0) return node
  return {
    ...node,
    branches: node.branches.map((branch) => ({
      ...branch,
      entry: branch.entry ? `${prefix}${branch.entry}` : '',
      exit: branch.exit ? `${prefix}${branch.exit}` : '',
      nodes: branch.nodes.map((branchNode) => ({
        ...prefixContainers(branchNode, prefix, lane),
        id: `${prefix}${branchNode.id}`,
        lane,
      })),
      edges: branch.edges.map((edge) => ({
        source: `${prefix}${edge.source}`,
        target: `${prefix}${edge.target}`,
      })),
    })),
  }
}

/** Prefix a subflow/batch container's nested ids, edges, entry and exit. */
function prefixContainers(
  node: PipelineGraphNode,
  prefix: string,
  lane: number,
): PipelineGraphNode {
  if (!node.container) return node
  const container = node.container
  return {
    ...node,
    container: {
      ...container,
      entry: container.entry ? `${prefix}${container.entry}` : '',
      exit: container.exit ? `${prefix}${container.exit}` : '',
      nodes: container.nodes.map((containerNode) => ({
        ...prefixBranches(prefixContainers(containerNode, prefix, lane), prefix, lane),
        id: `${prefix}${containerNode.id}`,
        lane,
      })),
      edges: container.edges.map((edge) => ({
        source: `${prefix}${edge.source}`,
        target: `${prefix}${edge.target}`,
      })),
    },
  }
}

/** Human label for the current selector value. */
export function selectionLabel(graphs: readonly PipelineGraph[], value: string): string {
  if (value === ALL_PIPELINES) return `All pipelines (${graphs.length})`
  return graphs.find((graph) => graph.name === value)?.name ?? value
}
