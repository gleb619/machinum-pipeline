import { describe, expect, it } from 'vitest'
import type { PipelineGraph, PipelineGraphNode } from './api'
import {
  ALL_PIPELINES,
  aggregatePipelines,
  graphHasWorkNodes,
  pickDefaultGraph,
  pipelineSelector,
  selectionLabel,
} from './api'

function node(
  id: string,
  kind: PipelineGraphNode['kind'],
  extra: Partial<PipelineGraphNode> = {},
): PipelineGraphNode {
  return {
    id,
    kind,
    name: id,
    step: kind === 'flatMap' ? 'flatmap' : kind,
    ...extra,
  }
}

function graph(name: string, kinds: PipelineGraphNode['kind'][]): PipelineGraph {
  return { name, nodes: kinds.map((kind, index) => node(`${name}#${index + 1}`, kind)), edges: [] }
}

describe('graph selection helpers', () => {
  it('treats only source/target/events as boundary nodes', () => {
    expect(graphHasWorkNodes(graph('bare', ['source', 'target']))).toBe(false)
    expect(graphHasWorkNodes(graph('tool', ['source', 'tool', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('flat', ['source', 'flatMap', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('tap', ['source', 'tap', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('subflow', ['source', 'subflow', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('fork', ['source', 'fork', 'target']))).toBe(true)
    expect(graphHasWorkNodes(graph('events', ['events', 'events']))).toBe(false)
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

describe('pipeline selector', () => {
  it('offers All pipelines first and defaults to it for a process', () => {
    const selector = pipelineSelector([
      graph('extract', ['source', 'target']),
      graph('stats', ['source', 'tool', 'target']),
      graph('split', ['source', 'flatMap', 'target']),
    ])
    expect(selector.defaultValue).toBe(ALL_PIPELINES)
    expect(selector.options).toEqual([
      { value: ALL_PIPELINES, label: 'All pipelines (3)' },
      { value: 'extract', label: 'extract' },
      { value: 'stats', label: 'stats' },
      { value: 'split', label: 'split' },
    ])
    expect(selectionLabel([], ALL_PIPELINES)).toBe('All pipelines (0)')
  })

  it('keeps a single pipeline as the only choice', () => {
    const selector = pipelineSelector([graph('only', ['source', 'target'])])
    expect(selector.defaultValue).toBe('only')
    expect(selector.options).toEqual([{ value: 'only', label: 'only' }])
  })

  it('handles an empty graph list', () => {
    expect(pipelineSelector([])).toEqual({ options: [], defaultValue: '' })
  })
})

describe('aggregate pipelines', () => {
  it('prefixes ids and edges per pipeline and tags every node with its lane', () => {
    const first: PipelineGraph = {
      name: 'alpha',
      nodes: [
        node('alpha#1', 'source'),
        node('alpha#2', 'tool', { description: 'validate chapters' }),
        node('alpha#3', 'target'),
      ],
      edges: [
        { source: 'alpha#1', target: 'alpha#2' },
        { source: 'alpha#2', target: 'alpha#3' },
      ],
    }
    const second: PipelineGraph = {
      name: 'beta',
      nodes: [node('beta#1', 'source'), node('beta#2', 'target')],
      edges: [{ source: 'beta#1', target: 'beta#2' }],
    }

    const all = aggregatePipelines([first, second])

    expect(all.name).toBe(ALL_PIPELINES)
    expect(all.nodes.map((entry) => entry.id)).toEqual([
      'alpha::alpha#1',
      'alpha::alpha#2',
      'alpha::alpha#3',
      'beta::beta#1',
      'beta::beta#2',
    ])
    expect(all.nodes.map((entry) => entry.lane)).toEqual([0, 0, 0, 1, 1])
    expect(all.nodes[1]?.description).toBe('validate chapters')
    expect(all.edges).toEqual([
      { source: 'alpha::alpha#1', target: 'alpha::alpha#2' },
      { source: 'alpha::alpha#2', target: 'alpha::alpha#3' },
      { source: 'beta::beta#1', target: 'beta::beta#2' },
    ])
    expect(all.lanes).toEqual([
      { name: 'alpha', index: 0, nodeCount: 3 },
      { name: 'beta', index: 1, nodeCount: 2 },
    ])
  })

  it('does not mutate the source graphs', () => {
    const first = graph('alpha', ['source', 'target'])
    aggregatePipelines([first])
    expect(first.nodes[0]?.id).toBe('alpha#1')
    expect(first.nodes[0]?.lane).toBeUndefined()
  })

  it('carries fork branches with the pipeline id prefix on every branch id', () => {
    const forkGraph: PipelineGraph = {
      name: 'forked',
      nodes: [
        node('forked#1', 'source'),
        node('forked#2', 'fork', {
          branches: [
            {
              name: 'a',
              pipelineId: 'a',
              entry: 'forked#2::a#1',
              exit: 'forked#2::a#2',
              nodes: [node('forked#2::a#1', 'tool'), node('forked#2::a#2', 'tool')],
              edges: [{ source: 'forked#2::a#1', target: 'forked#2::a#2' }],
            },
            {
              name: 'b',
              pipelineId: 'b',
              entry: 'forked#2::b#1',
              exit: 'forked#2::b#1',
              nodes: [node('forked#2::b#1', 'tool')],
              edges: [],
            },
          ],
        }),
        node('forked#3', 'target'),
      ],
      edges: [
        { source: 'forked#1', target: 'forked#2' },
        { source: 'forked#2', target: 'forked#3' },
      ],
    }

    const all = aggregatePipelines([forkGraph])
    const fork = all.nodes.find((entry) => entry.kind === 'fork')
    const branches = fork?.branches ?? []

    expect(fork?.id).toBe('forked::forked#2')
    expect(branches.map((branch) => branch.entry)).toEqual([
      'forked::forked#2::a#1',
      'forked::forked#2::b#1',
    ])
    expect(branches.map((branch) => branch.exit)).toEqual([
      'forked::forked#2::a#2',
      'forked::forked#2::b#1',
    ])
    expect(branches[0]?.nodes.map((branchNode) => branchNode.id)).toEqual([
      'forked::forked#2::a#1',
      'forked::forked#2::a#2',
    ])
    expect(branches[0]?.nodes.map((branchNode) => branchNode.lane)).toEqual([0, 0])
    expect(branches[0]?.edges).toEqual([
      { source: 'forked::forked#2::a#1', target: 'forked::forked#2::a#2' },
    ])
  })

  it('carries subflow/batch containers with prefixed nested ids, lane and tool metadata', () => {
    const nestedTool = node('alpha#2::inner#1', 'tool', {
      version: '2.1.0',
      args: [
        {
          name: 'item',
          target: 'item',
          direction: 'in',
          type: 'string',
          required: true,
          description: 'Chapter text.',
        },
      ],
      annotations: [{ kind: 'tool', id: 'TL900', name: 'Translate' }],
    })
    const withContainer = node('alpha#2', 'subflow', {
      container: {
        name: 'inner',
        pipelineId: 'inner',
        mode: 'batch',
        size: 5,
        entry: 'alpha#2::inner#1',
        exit: 'alpha#2::inner#1',
        nodes: [nestedTool],
        edges: [],
      },
    })

    const all = aggregatePipelines([{ name: 'alpha', nodes: [withContainer], edges: [] }])
    const container = all.nodes[0]?.container

    expect(container?.entry).toBe('alpha::alpha#2::inner#1')
    expect(container?.exit).toBe('alpha::alpha#2::inner#1')
    expect(container?.mode).toBe('batch')
    expect(container?.size).toBe(5)
    expect(container?.nodes[0]?.id).toBe('alpha::alpha#2::inner#1')
    expect(container?.nodes[0]?.lane).toBe(0)
    expect(container?.nodes[0]?.version).toBe('2.1.0')
    expect(container?.nodes[0]?.args?.[0]?.name).toBe('item')
    expect(container?.nodes[0]?.annotations?.[0]?.id).toBe('TL900')
  })
})
