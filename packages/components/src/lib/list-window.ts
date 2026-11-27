/**
 * Fixed-row windowing for long lists (sidebar documents, run/pipeline rows).
 *
 * Rendering every row of an unbounded list is the main DOM cost in the studio: the sidebar can
 * receive hundreds of runs and every row carries a button plus a state dot. The helper is pure so
 * the arithmetic is testable without a layout engine; components own the measured `scrollTop`
 * and `viewport`.
 */
export interface ListWindowInput {
  /** Total number of rows in the filtered/sorted list. */
  total: number
  /** Measured scroll offset of the list container, in px. */
  scrollTop: number
  /** Measured viewport height of the list container, in px. */
  viewport: number
  /** Fixed row height, in px. */
  rowHeight: number
  /** Extra rows rendered above and below the viewport to hide fast-scroll gaps. */
  overscan?: number
}

export interface ListWindow {
  /** First rendered row index (inclusive). */
  start: number
  /** Last rendered row index (exclusive). */
  end: number
  /** Spacer height above the rendered rows, in px. */
  topPad: number
  /** Spacer height below the rendered rows, in px. */
  bottomPad: number
}

const DEFAULT_OVERSCAN = 3

function nonNegativeInteger(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

/**
 * Compute the visible slice of a fixed-row list.
 *
 * A non-positive `viewport` means "not measured yet": render every row so SSR, jsdom and the
 * first paint never hide content. Out-of-range scroll offsets clamp to the nearest edge.
 */
export function windowedList(input: ListWindowInput): ListWindow {
  const total = nonNegativeInteger(input.total)
  if (total === 0) return { start: 0, end: 0, topPad: 0, bottomPad: 0 }

  if (!(input.rowHeight > 0)) return { start: 0, end: total, topPad: 0, bottomPad: 0 }
  const rowHeight = input.rowHeight
  const overscan =
    input.overscan === undefined ? DEFAULT_OVERSCAN : nonNegativeInteger(input.overscan)
  const viewport = Number.isFinite(input.viewport) ? input.viewport : 0

  if (viewport <= 0) return { start: 0, end: total, topPad: 0, bottomPad: 0 }

  const scrollTop = Number.isFinite(input.scrollTop) ? Math.max(0, input.scrollTop) : 0
  const visibleRows = Math.max(1, Math.ceil(viewport / rowHeight))
  // Clamp the anchor so a scroll offset past the end still keeps the last row on screen.
  const firstVisible = Math.min(total - 1, Math.floor(scrollTop / rowHeight))
  const start = Math.max(0, firstVisible - overscan)
  const end = Math.min(total, start + visibleRows + overscan)

  return {
    start,
    end,
    topPad: start * rowHeight,
    bottomPad: (total - end) * rowHeight,
  }
}
