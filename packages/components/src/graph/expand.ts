import type {
  PipelineGraph,
  PipelineGraphContainer,
  PipelineGraphEdge,
  PipelineGraphNode,
} from './api'

/**
 * Flatten every `fork` branch and every `subflow`/`batch` container into real nodes and edges.
 *
 * A fork's parent edge `fork → downstream` becomes a fan-out (`fork → branch.entry`), the
 * branch's own edges, and a join (`branch.exit → downstream`). A container's incoming edge
 * targets its entry child and its outgoing edge leaves from its exit child, so the pane can draw
 * the owner as a Vue Flow group box. Node order stays: children follow their owner; terminal
 * forks fan out without a join.
 */
export interface ExpandedBranch {
  readonly forkId: string
  readonly name: string
  readonly pipelineId: string
  readonly entry: string
  readonly exit: string
  readonly nodeIds: readonly string[]
}

/** A `subflow`/`batch` node whose nested pipeline was flattened into the graph. */
export interface ExpandedContainer {
  readonly ownerId: string
  readonly name: string
  readonly pipelineId: string
  readonly mode: 'subflow' | 'batch'
  readonly size?: number
  readonly entry: string
  readonly exit: string
  /** Direct child ids; a nested container keeps its own entry. */
  readonly nodeIds: readonly string[]
}

export interface ExpandedGraph {
  readonly nodes: PipelineGraphNode[]
  readonly edges: PipelineGraphEdge[]
  readonly branches: ExpandedBranch[]
  readonly containers: ExpandedContainer[]
}

interface BranchContext {
  readonly branch: string
  readonly pipelineId: string
}

interface ExpansionOutput {
  nodes: PipelineGraphNode[]
  edges: PipelineGraphEdge[]
  branches: ExpandedBranch[]
  containers: ExpandedContainer[]
}

/** Expand every fork branch of one graph (single pipeline, aggregate lane, or branch scope). */
export function expandGraph(graph: {
  readonly nodes: readonly PipelineGraphNode[]
  readonly edges: readonly PipelineGraphEdge[]
}): ExpandedGraph {
  const out: ExpansionOutput = { nodes: [], edges: [], branches: [], containers: [] }
  expandScope(graph.nodes, graph.edges, undefined, out)
  return out
}

/** A container is only flattened when it actually has steps to show. */
function containerOf(node: PipelineGraphNode): PipelineGraphContainer | undefined {
  const container = node.container
  return container && container.nodes.length > 0 ? container : undefined
}

/** Flow enters/leaves a container through its first/last child, not through the group box. */
function containerEndpoint(container: PipelineGraphContainer | undefined, entry: boolean): string {
  if (!container) return ''
  return entry ? container.entry : container.exit
}

function expandScope(
  nodes: readonly PipelineGraphNode[],
  edges: readonly PipelineGraphEdge[],
  context: BranchContext | undefined,
  out: ExpansionOutput,
): void {
  const forks = new Map<string, PipelineGraphNode>()
  const containers = new Map<string, PipelineGraphContainer>()
  for (const node of nodes) {
    if (node.branches && node.branches.length > 0) forks.set(node.id, node)
    const container = containerOf(node)
    if (container) containers.set(node.id, container)
  }
  const mappedEdges = edges.map((edge) => ({
    source: containerEndpoint(containers.get(edge.source), false) || edge.source,
    target: containerEndpoint(containers.get(edge.target), true) || edge.target,
  }))
  const downstream = new Map<string, string>()
  for (const edge of mappedEdges) {
    if (forks.has(edge.source)) downstream.set(edge.source, edge.target)
    else out.edges.push(edge)
  }

  for (const node of nodes) {
    out.nodes.push(context ? { ...node, ...context } : node)
    const container = containers.get(node.id)
    if (container) {
      out.containers.push({
        ownerId: node.id,
        name: container.name,
        pipelineId: container.pipelineId,
        mode: container.mode,
        ...(container.size === undefined ? {} : { size: container.size }),
        entry: container.entry,
        exit: container.exit,
        nodeIds: container.nodes.map((child) => child.id),
      })
      expandScope(container.nodes, container.edges, context, out)
    }
    const fork = forks.get(node.id)
    if (!fork?.branches) continue
    const joinTarget = downstream.get(fork.id)
    for (const branch of fork.branches) {
      out.branches.push({
        forkId: fork.id,
        name: branch.name,
        pipelineId: branch.pipelineId,
        entry: branch.entry,
        exit: branch.exit,
        nodeIds: branch.nodes.map((branchNode) => branchNode.id),
      })
      if (!branch.entry) continue
      out.edges.push({ source: fork.id, target: branch.entry })
      expandScope(
        branch.nodes,
        branch.edges,
        { branch: branch.name, pipelineId: branch.pipelineId },
        out,
      )
      if (branch.exit && joinTarget) out.edges.push({ source: branch.exit, target: joinTarget })
    }
  }
}

/** True when the node is a fork that actually carries parallel branches. */
export function isForkWithBranches(node: PipelineGraphNode | null | undefined): boolean {
  return node?.kind === 'fork' && (node.branches?.length ?? 0) > 0
}
