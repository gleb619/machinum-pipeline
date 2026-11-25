import type { PipelineGraph, PipelineGraphEdge, PipelineGraphNode } from './api'

/**
 * Flatten the `branches` of every `fork` node into real nodes and edges, so the pane can lay out
 * one lane per branch. The parent edge `fork → downstream` is replaced by a fan-out
 * (`fork → branch.entry`), the branch's own edges, and a join (`branch.exit → downstream`). A
 * terminal fork fans out without a join. Node order stays: a fork's branch nodes follow it.
 */
export interface ExpandedBranch {
  readonly forkId: string
  readonly name: string
  readonly pipelineId: string
  readonly entry: string
  readonly exit: string
  readonly nodeIds: readonly string[]
}

export interface ExpandedGraph {
  readonly nodes: PipelineGraphNode[]
  readonly edges: PipelineGraphEdge[]
  readonly branches: ExpandedBranch[]
}

interface BranchContext {
  readonly branch: string
  readonly pipelineId: string
}

interface ExpansionOutput {
  nodes: PipelineGraphNode[]
  edges: PipelineGraphEdge[]
  branches: ExpandedBranch[]
}

/** Expand every fork branch of one graph (single pipeline, aggregate lane, or branch scope). */
export function expandGraph(graph: {
  readonly nodes: readonly PipelineGraphNode[]
  readonly edges: readonly PipelineGraphEdge[]
}): ExpandedGraph {
  const out: ExpansionOutput = { nodes: [], edges: [], branches: [] }
  expandScope(graph.nodes, graph.edges, undefined, out)
  return out
}

function expandScope(
  nodes: readonly PipelineGraphNode[],
  edges: readonly PipelineGraphEdge[],
  context: BranchContext | undefined,
  out: ExpansionOutput,
): void {
  const forks = new Map<string, PipelineGraphNode>()
  for (const node of nodes) {
    if (node.branches && node.branches.length > 0) forks.set(node.id, node)
  }
  const downstream = new Map<string, string>()
  for (const edge of edges) {
    if (forks.has(edge.source)) downstream.set(edge.source, edge.target)
    else out.edges.push(edge)
  }

  for (const node of nodes) {
    out.nodes.push(context ? { ...node, ...context } : node)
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
