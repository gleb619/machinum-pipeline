import { describe, expect, it } from 'vitest'
import {
  STEP_KINDS,
  batchSizeOf,
  configLines,
  isUriName,
  nodeTypeFor,
  nodeTypes,
  toStepNodeData,
} from './nodes'

describe('node kind mapping', () => {
  it('maps all seven pipeline kinds to a custom node component', () => {
    expect(STEP_KINDS).toEqual(['source', 'tool', 'flatMap', 'tap', 'subflow', 'fork', 'target'])
    for (const kind of STEP_KINDS) {
      expect(nodeTypes[kind]).toBeDefined()
      expect(nodeTypeFor(kind)).toBe(nodeTypes[kind])
    }
  })

  it('registers the read-only lane label used by the aggregate graph', () => {
    expect(nodeTypes.lane).toBeDefined()
  })

  it('normalises an unknown wire kind instead of rendering an empty node', () => {
    const data = toStepNodeData({ kind: 'mystery', name: 'x', step: 'tool' })
    expect(data.kind).toBe('tool')
  })
})

describe('node body config', () => {
  it('shows the URI for source and target endpoints', () => {
    const source = toStepNodeData({
      kind: 'source',
      name: 'md://books/a.md',
      step: 'source',
    })
    const target = toStepNodeData({
      kind: 'target',
      name: 'file://out.md',
      step: 'target',
    })

    expect(configLines(source)).toEqual([{ label: 'uri', value: 'md://books/a.md' }])
    expect(configLines(target)).toEqual([{ label: 'uri', value: 'file://out.md' }])
    expect(isUriName('md://books/a.md')).toBe(true)
    expect(isUriName('translate')).toBe(false)
  })

  it('shows the raw step and batch size when the name carries it', () => {
    const subflow = toStepNodeData({
      kind: 'subflow',
      name: 'batch://?size=5',
      step: 'batch',
    })

    expect(batchSizeOf('batch://?size=5')).toBe(5)
    expect(configLines(subflow)).toEqual([
      { label: 'step', value: 'batch' },
      { label: 'batch', value: 'size 5' },
    ])
  })
})
