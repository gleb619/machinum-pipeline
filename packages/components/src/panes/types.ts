/**
 * Public surface of the Studio editor pane (layout.md §10.4).
 *
 * T266 mounts one pane per `pipeline:` tab; T269 uses {@link EditorPaneHandle} to reveal a step's
 * call site. The pane owns the editable buffer and its saved/dirty state, including the
 * `settings.ui.editor.autosave` policy.
 */

import type { AutosaveMode } from '../lib/ui-settings'

export interface EditorPaneProps {
  /** Pipeline `declared` name (the canonical `mt.json` spelling). */
  declared: string
  /**
   * True while this pane's tab is the active tab. The source is fetched once, 500 ms after the
   * pane first becomes active; an inactive pane never touches the network.
   */
  active?: boolean
  /**
   * Autosave policy: `manual` writes only on Save; `delay-5s`/`delay-60s` debounce a save after
   * edits; `on-blur` saves when the window loses focus; `on-success-run` is driven by App after a
   * run request succeeds.
   */
  autosave?: AutosaveMode
}

/**
 * Reactive buffer state rendered by the workspace header's editor footer.
 *
 * The pane owns the buffer, so the footer lives next to the pane's handle instead of at the
 * bottom of the editor: the header reads this snapshot and calls back into the actions below.
 */
export interface EditorPaneFooterState {
  /** Buffer differs from the last saved text. */
  dirty: boolean
  /** A `PUT /api/pipelines/source` request is in flight. */
  saving: boolean
  /** Source still loading (or failed to load): every action is disabled. */
  disabled: boolean
  /** Monaco marker count for the current model. */
  problems: number
  /** Last save failure; cleared by the next edit or a successful save. */
  error: string
}

/** Imperative methods exposed through a template `ref`. */
export interface EditorPaneHandle {
  /** Reveal a 1-based line (node-select, T269). Queued while Monaco is still loading. */
  revealLine(line: number): void
  /** Write the dirty buffer through `PUT /api/pipelines/source`; no-op when clean or saving. */
  save(): Promise<void>
  /** Discard the buffer back to the last saved text. */
  revert(): void
  /** Monaco format action. */
  format(): void
  /** Monaco find action. */
  find(): void
  /** Jump to the next Monaco marker. */
  problems(): void
  /** Reactive snapshot for the workspace-header footer. */
  footer: EditorPaneFooterState
}

/** Imperative methods exposed by the Monaco host to the editor footer. */
export interface PipelineCodeEditorHandle {
  revealLine(line: number): void
  focus(): void
  format(): void
  find(): void
  nextMarker(): void
}

/** Imperative methods exposed by the read-only graph pane. */
export interface GraphPaneHandle {
  /** Re-run dagre from scratch and fit the view (toolbar Auto-layout / Alt+L). */
  autoLayout(): Promise<void>
  /** Refetch the graph for the current `declared` pipeline. */
  reload(): Promise<void>
}
