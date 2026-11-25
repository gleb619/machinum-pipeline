/**
 * Public surface of the Studio editor pane (layout.md §10.4).
 *
 * T266 mounts one pane per `pipeline:` tab; T269 uses {@link EditorPaneHandle} to reveal a step's
 * call site. The pane is read-only in v1: it never writes the buffer back.
 */

export interface EditorPaneProps {
  /** Pipeline `declared` name (the canonical `mt.json` spelling). */
  declared: string
  /**
   * True while this pane's tab is the active tab. The source is fetched once, 500 ms after the
   * pane first becomes active; an inactive pane never touches the network.
   */
  active?: boolean
}

/** Imperative methods exposed through a template `ref`. */
export interface EditorPaneHandle {
  /** Reveal a 1-based line (node-select, T269). Queued while Monaco is still loading. */
  revealLine(line: number): void
}

/** Imperative methods exposed by the read-only graph pane. */
export interface GraphPaneHandle {
  /** Re-run dagre from scratch and fit the view (toolbar Auto-layout / Alt+L). */
  autoLayout(): Promise<void>
  /** Refetch the graph for the current `declared` pipeline. */
  reload(): Promise<void>
}
