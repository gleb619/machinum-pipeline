import { describe, expect, it } from 'vitest'
import { containerLabel, groupBounds, relativePosition } from './group-layout'
import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from './layout'

describe('groupBounds', () => {
  it('pads the children box and reserves a header', () => {
    const bounds = groupBounds(
      [{ position: { x: 10, y: 20 } }, { position: { x: 130, y: 20 }, width: 60, height: 40 }],
      { padding: 8, header: 24 },
    )

    expect(bounds).toEqual({
      x: 2,
      y: -12,
      width: 236,
      height: 128,
    })
  })

  it('uses the default node size when a child has no measured size', () => {
    const bounds = groupBounds([{ position: { x: 0, y: 0 } }])
    expect(bounds?.width).toBe(DEFAULT_NODE_WIDTH + 32)
    expect(bounds?.height).toBe(DEFAULT_NODE_HEIGHT + 64)
  })

  it('returns null for an empty container', () => {
    expect(groupBounds([])).toBeNull()
  })
})

describe('relativePosition', () => {
  it('subtracts the group origin', () => {
    expect(relativePosition({ x: 100, y: 50 }, { x: 40, y: 20 })).toEqual({ x: 60, y: 30 })
  })
})

describe('containerLabel', () => {
  it('names the nested pipeline, mode and declared batch size', () => {
    expect(containerLabel('inner', 'subflow')).toBe('inner · subflow')
    expect(containerLabel('inner', 'batch', 5)).toBe('inner · batch size 5')
  })
})
