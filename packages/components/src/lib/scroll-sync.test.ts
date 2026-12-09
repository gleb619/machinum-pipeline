import { describe, expect, it } from 'vitest'
import { proportionalScrollTop, syncProportionalScroll } from './scroll-sync'

function metrics(scrollTop: number, scrollHeight: number, clientHeight: number) {
  return { scrollTop, scrollHeight, clientHeight }
}

function element(scrollTop: number, scrollHeight: number, clientHeight: number): HTMLElement {
  return metrics(scrollTop, scrollHeight, clientHeight) as unknown as HTMLElement
}

describe('proportionalScrollTop', () => {
  it('maps the same ratio onto a shorter scroll range', () => {
    expect(proportionalScrollTop(metrics(400, 1_000, 200), metrics(0, 500, 100))).toBe(200)
  })

  it('clamps a scroll position that overshoots its own range', () => {
    expect(proportionalScrollTop(metrics(10_000, 1_000, 200), metrics(0, 500, 100))).toBe(400)
  })

  it('returns null when either pane cannot scroll', () => {
    expect(proportionalScrollTop(metrics(0, 200, 200), metrics(0, 500, 100))).toBeNull()
    expect(proportionalScrollTop(metrics(0, 1_000, 200), metrics(0, 100, 100))).toBeNull()
  })
})

describe('syncProportionalScroll', () => {
  it('moves the target pane to the source ratio', () => {
    const target = element(0, 500, 100)
    syncProportionalScroll(metrics(400, 1_000, 200), target)
    expect(target.scrollTop).toBe(200)
  })

  it('ignores sub-pixel differences and missing panes', () => {
    const target = element(199.5, 500, 100)
    syncProportionalScroll(metrics(400, 1_000, 200), target)
    expect(target.scrollTop).toBe(199.5)
    expect(() => syncProportionalScroll(null, target)).not.toThrow()
    expect(() => syncProportionalScroll(metrics(400, 1_000, 200), null)).not.toThrow()
  })
})
