export interface ScrollMetrics {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/**
 * Target `scrollTop` that keeps two panes at the same relative position. `null` when either pane
 * has no scroll range, because a ratio has no meaning without one.
 */
export function proportionalScrollTop(from: ScrollMetrics, to: ScrollMetrics): number | null {
  const fromRange = from.scrollHeight - from.clientHeight
  const toRange = to.scrollHeight - to.clientHeight
  if (fromRange <= 0 || toRange <= 0) return null
  const ratio = Math.min(1, Math.max(0, from.scrollTop / fromRange))
  return ratio * toRange
}

/** Move `to` to `from`'s relative scroll position; a sub-pixel distance is left alone. */
export function syncProportionalScroll(from: ScrollMetrics | null, to: HTMLElement | null): void {
  if (!from || !to) return
  const target = proportionalScrollTop(from, to)
  if (target === null) return
  if (Math.abs(to.scrollTop - target) < 1) return
  to.scrollTop = target
}
