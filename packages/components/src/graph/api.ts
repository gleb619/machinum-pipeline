import type { StepKind, StepLocation } from './nodes'

/** Kinds that only mark the pipeline boundary; everything else is real work. */
const BOUNDARY_KINDS: ReadonlySet<StepKind> = new Set<StepKind>(['source', 'target'])

/** Wire shape of `GET /api/pipelines/graph?declared=…` (T268). */
export interface PipelineGraphNode {
  readonly id: string
  readonly kind: StepKind
  readonly name: string
  readonly step: string
  readonly loc?: StepLocation
}

export interface PipelineGraphEdge {
  readonly source: string
  readonly target: string
}

export interface PipelineGraph {
  readonly name: string
  readonly nodes: PipelineGraphNode[]
  readonly edges: PipelineGraphEdge[]
}

export interface PipelineGraphResponse {
  readonly declared: string
  readonly pipelines: PipelineGraph[]
}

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
