import type { XYPosition } from '@vue-flow/core'
import dagre from 'dagre'

export const DEFAULT_NODE_WIDTH = 220
export const DEFAULT_NODE_HEIGHT = 88
export const DEFAULT_NODE_SEP = 28
export const DEFAULT_RANK_SEP = 72

export interface LayoutNodeInput {
  readonly id: string
  readonly width?: number
  readonly height?: number
}

export interface LayoutEdgeInput {
  readonly source: string
  readonly target: string
}

export interface PositionedNode extends LayoutNodeInput {
  readonly position: XYPosition
}

export interface LayoutResult {
  readonly nodes: PositionedNode[]
  readonly width: number
  readonly height: number
}

export interface LayoutOptions {
  readonly nodeWidth?: number
  readonly nodeHeight?: number
  readonly nodesep?: number
  readonly ranksep?: number
}

export type PositionCache = Map<string, XYPosition>

export interface CachedLayoutOptions extends LayoutOptions {
  /** Ignore cached positions and write the fresh dagre result back to the cache. */
  readonly relayout?: boolean
}

export function createPositionCache(): PositionCache {
  return new Map()
}

/**
 * Pure dagre layout. Node and edge order is the caller's input order, so the same graph always
 * produces the same positions; measuring happens outside this function.
 */
export function computeDagreLayout(
  nodes: readonly LayoutNodeInput[],
  edges: readonly LayoutEdgeInput[],
  options: LayoutOptions = {},
): LayoutResult {
  const nodeWidth = options.nodeWidth ?? DEFAULT_NODE_WIDTH
  const nodeHeight = options.nodeHeight ?? DEFAULT_NODE_HEIGHT
  const graph = new dagre.graphlib.Graph({ multigraph: false })
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({
    rankdir: 'LR',
    nodesep: options.nodesep ?? DEFAULT_NODE_SEP,
    ranksep: options.ranksep ?? DEFAULT_RANK_SEP,
    marginx: 0,
    marginy: 0,
  })

  const known = new Set<string>()
  for (const node of nodes) {
    known.add(node.id)
    graph.setNode(node.id, {
      width: node.width ?? nodeWidth,
      height: node.height ?? nodeHeight,
    })
  }
  for (const edge of edges) {
    if (!known.has(edge.source) || !known.has(edge.target)) continue
    graph.setEdge(edge.source, edge.target)
  }

  dagre.layout(graph)

  const positioned = nodes.map((node) => {
    const width = node.width ?? nodeWidth
    const height = node.height ?? nodeHeight
    const point = graph.node(node.id)
    return {
      ...node,
      position: {
        x: point.x - width / 2,
        y: point.y - height / 2,
      },
    }
  })
  const label = graph.graph()
  return {
    nodes: positioned,
    width: label.width ?? 0,
    height: label.height ?? 0,
  }
}

/**
 * Layout with per-node-id cache: a refresh that keeps ids keeps the previous positions. New ids
 * take their dagre position. `relayout` is the Auto-layout path: ignore the cache and replace it.
 */
export function layoutWithCache(
  nodes: readonly LayoutNodeInput[],
  edges: readonly LayoutEdgeInput[],
  cache: PositionCache,
  options: CachedLayoutOptions = {},
): LayoutResult {
  const computed = computeDagreLayout(nodes, edges, options)
  const positioned = computed.nodes.map((node) => {
    const cached = options.relayout ? undefined : cache.get(node.id)
    const position = cached ? { ...cached } : { ...node.position }
    cache.set(node.id, { ...position })
    return { ...node, position }
  })
  return { ...computed, nodes: positioned }
}
