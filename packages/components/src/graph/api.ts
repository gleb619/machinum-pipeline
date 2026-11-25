import type { StepKind, StepLocation } from './nodes'

/** Kinds that only mark the pipeline boundary; everything else is real work. */
const BOUNDARY_KINDS: ReadonlySet<StepKind> = new Set<StepKind>(['source', 'target'])

/** Structurally identical to core's `RetryPolicy`; components does not depend on `@mt/core`. */
export interface GraphRetryPolicy {
  readonly strategy: string
  readonly max: number
  readonly backoffMs: number
  readonly maxBackoffMs?: number
}

export type GraphErrorPolicy = 'fail-run' | 'skip-item' | 'dead-letter'

/** Wire shape of `GET /api/pipelines/graph?declared=…` (T268). */
export interface PipelineGraphNode {
  readonly id: string
  readonly kind: StepKind
  readonly name: string
  readonly step: string
  /** Operator-facing one-line explanation from `mt explain`. */
  readonly description?: string
  /** Expanded URI for source/target (and tool) steps. */
  readonly uri?: string
  readonly retry?: GraphRetryPolicy
  readonly onError?: GraphErrorPolicy
  readonly concurrency?: number
  readonly cacheable?: boolean
  readonly idempotent?: boolean
  readonly loc?: StepLocation
  /** Client-only: lane index filled by {@link aggregatePipelines}; the server never sends it. */
  readonly lane?: number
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
 * vertically. The result is display-only; it is never sent back to the server.
 */
export function aggregatePipelines(graphs: readonly PipelineGraph[]): PipelineGraph {
  const nodes: PipelineGraphNode[] = []
  const edges: PipelineGraphEdge[] = []
  const lanes: PipelineLane[] = []
  graphs.forEach((graph, index) => {
    const prefix = `${graph.name}::`
    lanes.push({ name: graph.name, index, nodeCount: graph.nodes.length })
    for (const node of graph.nodes) {
      nodes.push({ ...node, id: `${prefix}${node.id}`, lane: index })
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

/** Human label for the current selector value. */
export function selectionLabel(graphs: readonly PipelineGraph[], value: string): string {
  if (value === ALL_PIPELINES) return `All pipelines (${graphs.length})`
  return graphs.find((graph) => graph.name === value)?.name ?? value
}
