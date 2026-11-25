import { describe, expect, it } from 'vitest'
import type { PipelineGraph, PipelineGraphNode } from './api'
import { expandGraph, isForkWithBranches } from './expand'

function node(
  id: string,
  kind: PipelineGraphNode['kind'],
  extra: Partial<PipelineGraphNode> = {},
): PipelineGraphNode {
  return { id, kind, name: id, step: kind === 'flatMap' ? 'flatmap' : kind, ...extra }
}

/** source → fork(3 branches) → target, the `pipe04-forks.ts` shape. */
function forkGraph(): PipelineGraph {
  return {
    name: 'books',
    nodes: [
      node('books#1', 'source'),
      node('books#2', 'fork', {
        branches: [
          {
            name: 'translate',
            pipelineId: 'translate',
            entry: 'books#2::translate#1',
            exit: 'books#2::translate#2',
            nodes: [node('books#2::translate#1', 'tool'), node('books#2::translate#2', 'tool')],
            edges: [{ source: 'books#2::translate#1', target: 'books#2::translate#2' }],
          },
          {
            name: 'summarize',
            pipelineId: 'summarize',
            entry: 'books#2::summarize#1',
            exit: 'books#2::summarize#1',
            nodes: [node('books#2::summarize#1', 'tool')],
            edges: [],
          },
          {
            name: 'review',
            pipelineId: 'review',
            entry: 'books#2::review#1',
            exit: 'books#2::review#1',
            nodes: [node('books#2::review#1', 'tool')],
            edges: [],
          },
        ],
      }),
      node('books#3', 'target'),
    ],
    edges: [
      { source: 'books#1', target: 'books#2' },
      { source: 'books#2', target: 'books#3' },
    ],
  }
}

describe('expandGraph', () => {
  it('expands a fork into one real node per branch node', () => {
    const expanded = expandGraph(forkGraph())

    expect(expanded.nodes.map((entry) => entry.id)).toEqual([
      'books#1',
      'books#2',
      'books#2::translate#1',
      'books#2::translate#2',
      'books#2::summarize#1',
      'books#2::review#1',
      'books#3',
    ])
    expect(expanded.branches.map((branch) => branch.name)).toEqual([
      'translate',
      'summarize',
      'review',
    ])
    // Branch nodes know which pipeline they belong to.
    expect(expanded.nodes.find((entry) => entry.id === 'books#2::translate#1')?.branch).toBe(
      'translate',
    )
    expect(expanded.nodes.find((entry) => entry.id === 'books#3')?.branch).toBeUndefined()
  })

  it('fans out from the fork to every branch entry and joins each exit downstream', () => {
    const expanded = expandGraph(forkGraph())
    const edges = expanded.edges.map((edge) => `${edge.source}->${edge.target}`)

    expect(edges).toEqual([
      'books#1->books#2',
      'books#2->books#2::translate#1',
      'books#2::translate#1->books#2::translate#2',
      'books#2::translate#2->books#3',
      'books#2->books#2::summarize#1',
      'books#2::summarize#1->books#3',
      'books#2->books#2::review#1',
      'books#2::review#1->books#3',
    ])
    // The collapsed fork → target edge is gone.
    expect(edges).not.toContain('books#2->books#3')
  })

  it('fans out without a join when the fork is terminal', () => {
    const graph: PipelineGraph = {
      name: 'tail',
      nodes: [
        node('tail#1', 'fork', {
          branches: [
            {
              name: 'only',
              pipelineId: 'only',
              entry: 'tail#1::only#1',
              exit: 'tail#1::only#1',
              nodes: [node('tail#1::only#1', 'tool')],
              edges: [],
            },
          ],
        }),
      ],
      edges: [],
    }

    expect(expandGraph(graph).edges).toEqual([{ source: 'tail#1', target: 'tail#1::only#1' }])
  })

  it('leaves a fork without branches untouched', () => {
    const graph: PipelineGraph = {
      name: 'plain',
      nodes: [node('plain#1', 'fork'), node('plain#2', 'target')],
      edges: [{ source: 'plain#1', target: 'plain#2' }],
    }

    const expanded = expandGraph(graph)
    expect(expanded.nodes.map((entry) => entry.id)).toEqual(['plain#1', 'plain#2'])
    expect(expanded.edges).toEqual([{ source: 'plain#1', target: 'plain#2' }])
    expect(expanded.branches).toEqual([])
  })

  it('does not mutate the input graph', () => {
    const graph = forkGraph()
    expandGraph(graph)
    expect(graph.nodes).toHaveLength(3)
    expect(graph.edges).toEqual([
      { source: 'books#1', target: 'books#2' },
      { source: 'books#2', target: 'books#3' },
    ])
  })
})

/** source → batch container(2 tools) → target. */
function containerGraph(): PipelineGraph {
  return {
    name: 'books',
    nodes: [
      node('books#1', 'source'),
      node('books#2', 'subflow', {
        name: 'chapters',
        step: 'batch',
        container: {
          name: 'inner',
          pipelineId: 'inner',
          mode: 'batch',
          size: 5,
          entry: 'books#2::inner#1',
          exit: 'books#2::inner#2',
          nodes: [node('books#2::inner#1', 'tool'), node('books#2::inner#2', 'tool')],
          edges: [{ source: 'books#2::inner#1', target: 'books#2::inner#2' }],
        },
      }),
      node('books#3', 'target'),
    ],
    edges: [
      { source: 'books#1', target: 'books#2' },
      { source: 'books#2', target: 'books#3' },
    ],
  }
}

describe('expandGraph containers', () => {
  it('flattens a subflow/batch container into its children', () => {
    const expanded = expandGraph(containerGraph())

    expect(expanded.nodes.map((entry) => entry.id)).toEqual([
      'books#1',
      'books#2',
      'books#2::inner#1',
      'books#2::inner#2',
      'books#3',
    ])
    expect(expanded.containers).toEqual([
      {
        ownerId: 'books#2',
        name: 'inner',
        pipelineId: 'inner',
        mode: 'batch',
        size: 5,
        entry: 'books#2::inner#1',
        exit: 'books#2::inner#2',
        nodeIds: ['books#2::inner#1', 'books#2::inner#2'],
      },
    ])
  })

  it('routes the flow through the container entry and exit', () => {
    const edges = expandGraph(containerGraph())
      .edges.map((edge) => `${edge.source}->${edge.target}`)
      .sort()
    expect(edges).toEqual(
      [
        'books#1->books#2::inner#1',
        'books#2::inner#1->books#2::inner#2',
        'books#2::inner#2->books#3',
      ].sort(),
    )
    expect(edges).not.toContain('books#1->books#2')
    expect(edges).not.toContain('books#2->books#3')
  })

  it('leaves an empty container on its own node', () => {
    const graph: PipelineGraph = {
      name: 'empty',
      nodes: [
        node('empty#1', 'subflow', {
          container: {
            name: 'void',
            pipelineId: 'void',
            mode: 'subflow',
            entry: '',
            exit: '',
            nodes: [],
            edges: [],
          },
        }),
        node('empty#2', 'target'),
      ],
      edges: [{ source: 'empty#1', target: 'empty#2' }],
    }

    const expanded = expandGraph(graph)
    expect(expanded.nodes.map((entry) => entry.id)).toEqual(['empty#1', 'empty#2'])
    expect(expanded.edges).toEqual([{ source: 'empty#1', target: 'empty#2' }])
    expect(expanded.containers).toEqual([])
  })
})

describe('isForkWithBranches', () => {
  it('is true only for a fork carrying branches', () => {
    const graph = forkGraph()
    expect(isForkWithBranches(graph.nodes[1])).toBe(true)
    expect(isForkWithBranches(node('x#1', 'fork'))).toBe(false)
    expect(isForkWithBranches(node('x#2', 'tool'))).toBe(false)
    expect(isForkWithBranches(null)).toBe(false)
  })
})
