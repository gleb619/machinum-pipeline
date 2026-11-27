import { describe, expect, it } from 'vitest'
import { windowedList } from './list-window'

describe('windowedList', () => {
  it('renders a small list completely with no spacers', () => {
    expect(windowedList({ total: 3, scrollTop: 0, viewport: 240, rowHeight: 24 })).toEqual({
      start: 0,
      end: 3,
      topPad: 0,
      bottomPad: 0,
    })
  })

  it('renders the first page plus overscan from the top', () => {
    expect(
      windowedList({ total: 100, scrollTop: 0, viewport: 240, rowHeight: 24, overscan: 2 }),
    ).toEqual({ start: 0, end: 12, topPad: 0, bottomPad: 88 * 24 })
  })

  it('renders the last page at the end of the scroll range', () => {
    expect(
      windowedList({ total: 100, scrollTop: 95 * 24, viewport: 240, rowHeight: 24, overscan: 2 }),
    ).toEqual({ start: 93, end: 100, topPad: 93 * 24, bottomPad: 0 })
  })

  it('clamps overscan that would reach past both edges', () => {
    expect(
      windowedList({ total: 10, scrollTop: 0, viewport: 240, rowHeight: 24, overscan: 1_000 }),
    ).toEqual({ start: 0, end: 10, topPad: 0, bottomPad: 0 })
  })

  it('keeps the last row visible when scrolled past the end', () => {
    const win = windowedList({
      total: 100,
      scrollTop: 1_000_000,
      viewport: 240,
      rowHeight: 24,
      overscan: 2,
    })
    expect(win.end).toBe(100)
    expect(win.start).toBeLessThan(99)
    expect(win.bottomPad).toBe(0)
  })

  it('renders every row when the viewport is not measured yet', () => {
    expect(windowedList({ total: 5, scrollTop: 0, viewport: 0, rowHeight: 24 })).toEqual({
      start: 0,
      end: 5,
      topPad: 0,
      bottomPad: 0,
    })
  })

  it('handles an empty list and invalid numbers', () => {
    expect(windowedList({ total: 0, scrollTop: 0, viewport: 240, rowHeight: 24 })).toEqual({
      start: 0,
      end: 0,
      topPad: 0,
      bottomPad: 0,
    })
    expect(
      windowedList({ total: -4, scrollTop: Number.NaN, viewport: 240, rowHeight: 24 }),
    ).toEqual({ start: 0, end: 0, topPad: 0, bottomPad: 0 })
  })

  it('defaults overscan to three rows and guards a zero row height', () => {
    expect(windowedList({ total: 50, scrollTop: 0, viewport: 24, rowHeight: 24 })).toEqual({
      start: 0,
      end: 4,
      topPad: 0,
      bottomPad: 46 * 24,
    })
    expect(windowedList({ total: 50, scrollTop: 0, viewport: 24, rowHeight: 0 })).toEqual({
      start: 0,
      end: 50,
      topPad: 0,
      bottomPad: 0,
    })
  })
})
