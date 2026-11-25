import { describe, expect, it } from 'vitest'
import type { PipelineGraph, PipelineGraphNode } from './api'
import { graphHasWorkNodes, pickDefaultGraph } from './api'

function node(id: string, kind: PipelineGraphNode['kind']): PipelineGraphNode {
  return { id, kind, name: id, step: kind === 'flatMap' ? 'flatmap' : kind }
}

function graph(name: string, kinds: PipelineGraphNode['kind'][]): PipelineGraph {
  return { name, nodes: kinds.map((kind, index) => node(`${name}#${index + 1}`, kind)), edges: [] }
}

describe('graph selection helpers', () => {
  it('treats only source/target as boundary nodes', () => {
    expect(graphHasWorkNodes(graph('bare', ['source', 'target']))).toBe(false)
    expect(graphHasWorkNodes(graph('tool', ['source', 'tool', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('flat', ['source', 'flatMap', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('tap', ['source', 'tap', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('subflow', ['source', 'subflow', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('fork', ['source', 'fork', 'target']))).toBe(true)
  })

  it('defaults to the first graph with real work, not a bare source → target', () => {
    const bare = graph('extract', ['source', 'target'])
    const stats = graph('stats', ['source', 'subflow', 'subflow', 'target'])
    expect(pickDefaultGraph([bare, stats])?.name).toBe('stats')
  })

  it('falls back to the first graph when every pipeline is boundary-only', () => {
    const first = graph('a', ['source', 'target'])
    expect(pickDefaultGraph([first, graph('b', ['source', 'target'])])?.name).toBe('a')
  })

  it('returns null for an empty response', () => {
    expect(pickDefaultGraph([])).toBeNull()
  })
})
