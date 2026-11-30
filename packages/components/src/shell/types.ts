/** The toolbar target (layout.md §10.3 "Target rule"). */

/**
 * What the toolbar may act on: the **active tab's** pipeline or run — never a row, node or
 * selection in another panel.
 */
export interface ToolbarTarget {
  kind: 'pipeline' | 'run' | 'tool'
  /**
   * Pipeline `declared` name for `pipeline`, run id for `run`, cached tool-run id for `tool`.
   */
  ref: string
  /** Run state; decides Pause vs Resume (§5). */
  state?: string
}

/** Tab-strip overflow menu actions (layout.md §10.9). */
export type TabMenuAction = 'close-others' | 'close-left' | 'close-right' | 'close-all'

/**
 * Imperative methods exposed by the transport status modal (T469). The modal owns its visibility
 * so opening runs one path (lock the page, subscribe, fetch the active run, focus) instead of
 * reacting to an `open` prop.
 */
export interface StatusTransportModalHandle {
  /** Show the modal and load everything it reports. */
  open(): void
  /** Hide it, release the page lock and drop the subscription. */
  close(): void
}
