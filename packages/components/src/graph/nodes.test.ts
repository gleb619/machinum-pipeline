import { describe, expect, it } from 'vitest'
import {
  KIND_BADGE,
  STEP_KINDS,
  batchSizeOf,
  configLines,
  isUriName,
  nodeTypeFor,
  nodeTypes,
  toStepNodeData,
} from './nodes'

describe('node kind mapping', () => {
  it('maps all eight pipeline kinds to a custom node component', () => {
    expect(STEP_KINDS).toEqual([
      'source',
      'tool',
      'flatMap',
      'tap',
      'subflow',
      'fork',
      'target',
      'events',
    ])
    for (const kind of STEP_KINDS) {
      expect(nodeTypes[kind]).toBeDefined()
      expect(nodeTypeFor(kind)).toBe(nodeTypes[kind])
    }
  })

  it('gives event-bus endpoints their own badge', () => {
    expect(KIND_BADGE.events).toContain('indigo')
    expect(KIND_BADGE.events).not.toBe(KIND_BADGE.source)
  })

  it('registers the read-only lane label used by the aggregate graph', () => {
    expect(nodeTypes.lane).toBeDefined()
  })

  it('registers every node component as non-reactive (markRaw)', () => {
    const kinds = [...STEP_KINDS, 'lane', 'group'] as const
    for (const kind of kinds) {
      const component = nodeTypes[kind] as unknown as Record<string, unknown>
      expect(component.__v_skip).toBe(true)
    }
    expect(Object.isFrozen(nodeTypes)).toBe(true)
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

  it('shows the URI for event-bus endpoints', () => {
    const emit = toStepNodeData({ kind: 'events', name: 'emit://chapterReady', step: 'target' })
    const subscribe = toStepNodeData({
      kind: 'events',
      name: 'events://chapterReady',
      step: 'source',
    })

    expect(configLines(emit)).toEqual([{ label: 'uri', value: 'emit://chapterReady' }])
    expect(configLines(subscribe)).toEqual([{ label: 'uri', value: 'events://chapterReady' }])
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

  it('shows the declared tool version', () => {
    const tool = toStepNodeData({
      kind: 'tool',
      name: 'translate',
      step: 'tool',
      version: '2.1.0',
    })

    expect(configLines(tool)).toEqual([
      { label: 'step', value: 'tool' },
      { label: 'version', value: '2.1.0' },
    ])
  })

  it('shows the nested container mode and declared batch size', () => {
    const subflow = toStepNodeData({
      kind: 'subflow',
      name: 'inner',
      step: 'subflow',
      container: { mode: 'subflow' },
    })
    const batch = toStepNodeData({
      kind: 'subflow',
      name: 'inner',
      step: 'batch',
      container: { mode: 'batch', size: 7 },
    })

    expect(configLines(subflow)).toEqual([
      { label: 'step', value: 'subflow' },
      { label: 'container', value: 'subflow' },
    ])
    expect(configLines(batch)).toEqual([
      { label: 'step', value: 'batch' },
      { label: 'container', value: 'batch size 7' },
    ])
  })
})
