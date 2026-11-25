import { describe, expect, it } from 'vitest'
import { computeDagreLayout, createPositionCache, layoutWithCache } from './layout'

const NODES = [{ id: 'p#1' }, { id: 'p#2' }, { id: 'p#3' }]
const EDGES = [
  { source: 'p#1', target: 'p#2' },
  { source: 'p#2', target: 'p#3' },
]

describe('computeDagreLayout', () => {
  it('is deterministic and lays a linear pipeline out left-to-right', () => {
    const first = computeDagreLayout(NODES, EDGES)
    const second = computeDagreLayout(NODES, EDGES)

    expect(second.nodes).toEqual(first.nodes)
    expect(second.width).toBe(first.width)
    expect(second.height).toBe(first.height)

    const [a, b, c] = first.nodes
    expect(a?.position.x).toBeLessThan(b?.position.x ?? 0)
    expect(b?.position.x).toBeLessThan(c?.position.x ?? 0)
    expect(a?.position.y).toBe(b?.position.y)
    expect(b?.position.y).toBe(c?.position.y)
  })

  it('ignores edges whose endpoints are not in the node set', () => {
    const layout = computeDagreLayout([{ id: 'p#1' }], [{ source: 'p#1', target: 'missing' }])

    expect(layout.nodes).toHaveLength(1)
    expect(layout.nodes[0]?.position.x).toBeTypeOf('number')
  })

  it('spreads fork branches over separate rows and joins them downstream', () => {
    const nodes = [
      { id: 'p#2' },
      { id: 'p#2::a#1' },
      { id: 'p#2::b#1' },
      { id: 'p#2::c#1' },
      { id: 'p#3' },
    ]
    const edges = [
      { source: 'p#2', target: 'p#2::a#1' },
      { source: 'p#2', target: 'p#2::b#1' },
      { source: 'p#2', target: 'p#2::c#1' },
      { source: 'p#2::a#1', target: 'p#3' },
      { source: 'p#2::b#1', target: 'p#3' },
      { source: 'p#2::c#1', target: 'p#3' },
    ]

    const layout = computeDagreLayout(nodes, edges)
    const byId = new Map(layout.nodes.map((node) => [node.id, node.position]))
    const fork = byId.get('p#2')
    const join = byId.get('p#3')
    const branchYs = ['p#2::a#1', 'p#2::b#1', 'p#2::c#1'].map((id) => byId.get(id)?.y ?? 0)

    // Every branch sits to the right of the fork and left of the join.
    for (const id of ['p#2::a#1', 'p#2::b#1', 'p#2::c#1']) {
      expect(byId.get(id)?.x).toBeGreaterThan(fork?.x ?? 0)
      expect(byId.get(id)?.x).toBeLessThan(join?.x ?? 0)
    }
    // Branches do not overlap: distinct rows.
    expect(new Set(branchYs).size).toBe(3)
  })
})

describe('layoutWithCache', () => {
  it('keeps cached positions across a data refresh with the same ids', () => {
    const cache = createPositionCache()
    const first = layoutWithCache(NODES, EDGES, cache)
    const refreshed = layoutWithCache(
      NODES.map((node) => ({ ...node, name: `renamed-${node.id}` })),
      EDGES,
      cache,
    )

    expect(refreshed.nodes.map((node) => node.position)).toEqual(
      first.nodes.map((node) => node.position),
    )
  })

  it('keeps dragged positions and places only new ids with dagre', () => {
    const cache = createPositionCache()
    const first = layoutWithCache(NODES, EDGES, cache)
    cache.set('p#1', { x: 500, y: 500 })

    const next = layoutWithCache(
      [...NODES, { id: 'p#4' }],
      [...EDGES, { source: 'p#3', target: 'p#4' }],
      cache,
    )
    const byId = new Map(next.nodes.map((node) => [node.id, node.position]))

    expect(byId.get('p#1')).toEqual({ x: 500, y: 500 })
    expect(byId.get('p#2')).toEqual(first.nodes[1]?.position)
    expect(byId.get('p#3')).toEqual(first.nodes[2]?.position)
    expect(byId.get('p#4')?.x).toBeGreaterThan(first.nodes[2]?.position.x ?? 0)
  })

  it('re-runs dagre on Auto-layout and replaces the cache', () => {
    const cache = createPositionCache()
    const first = layoutWithCache(NODES, EDGES, cache)
    cache.set('p#1', { x: 500, y: 500 })

    const relaid = layoutWithCache(NODES, EDGES, cache, { relayout: true })

    expect(relaid.nodes[0]?.position).toEqual(first.nodes[0]?.position)
    expect(cache.get('p#1')).toEqual(first.nodes[0]?.position)
  })
})
