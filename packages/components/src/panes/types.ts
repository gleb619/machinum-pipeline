/**
 * Public surface of the Studio editor pane (layout.md §10.4).
 *
 * T266 mounts one pane per `pipeline:` tab; T269 uses {@link EditorPaneHandle} to reveal a step's
 * call site. The pane owns the editable buffer and its saved/dirty state, including the
 * `settings.ui.editor.autosave` policy.
 */

import type { PipelineGraphNode } from '../graph/api'
import type { RunStepRef } from '../graph/run-overlay'
import type { RunNodeState } from '../lib/run-detail'
import type { AutosaveMode } from '../lib/ui-settings'
import type { EditorCursorStep } from './editor-run-actions'

export interface EditorPaneProps {
  /** Pipeline `declared` name (the canonical `mt.json` spelling). */
  declared: string
  /**
   * Autosave policy: `manual` writes only on Save; `delay-5s`/`delay-60s` debounce a save after
   * edits; `on-blur` saves when the window loses focus; `on-success-run` is driven by App after a
   * run request succeeds.
   */
  autosave?: AutosaveMode
  /**
   * Selected pipeline export when the file declares more than one. Threaded into the
   * `run-step`/`replay-step` payload; omitted for a single-pipeline file.
   */
  pipelineName?: string
  /**
   * Show the inline run hints (Monaco CodeLens rows) on step and definition lines. When `false`
   * the pane publishes no lenses; the caret Run/Replay shortcuts keep working.
   */
  showHints?: boolean
  /**
   * Graph nodes for the declared file. The pane fetches `GET /api/pipelines/graph` itself when
   * absent (cached per declared), so the VS Code webview can reuse the same cursor mapping.
   */
  graphNodes?: readonly PipelineGraphNode[]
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
  /**
   * A graph step is mapped under the Monaco caret, so Run/Replay are available. Optional so a
   * partial footer snapshot (tests, VS Code host) stays assignable.
   */
  hasStep?: boolean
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
  /**
   * Run / replay the step under the caret. The pane only emits `run-step`/`replay-step`; App owns
   * the API call (and adds `stopAfter` for a replay).
   *
   * Optional only so minimal pane doubles (VS Code webview host, header stubs) that mirror the
   * buffer API stay assignable; the Studio pane always provides them.
   */
  runAtCursor?(): void
  replayAtCursor?(): void
  /** Reactive step under the caret, or `null` when the caret is not on a step. */
  readonly cursorStep?: EditorCursorStep | null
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

/** Imperative methods exposed by the Vue Flow canvas child to {@link GraphPane}. */
export interface GraphCanvasHandle {
  /** Fit every rendered node into the viewport (`GraphPane` calls this after a mount/relayout). */
  fitView(options?: { padding?: number }): Promise<boolean>
}

/**
 * Runtime overlay for the run flow graph (S8, T471). The run detail pushes it imperatively after
 * each inspect load or focus change; the pane never watches its props for overlay updates.
 */
export interface GraphRunOverlay {
  /** Engine step id → checkpoint state. */
  runStates?: Record<string, RunNodeState>
  /** Engine step id highlighted in the run Info pane. */
  focusStepId?: string | null
  /** Engine step id → graph index (the bridge between engine and graph ids). */
  steps?: readonly RunStepRef[]
}

/** Imperative methods exposed by the read-only graph pane. */
export interface GraphPaneHandle {
  /** Re-run dagre from scratch and fit the view (toolbar Auto-layout / Alt+L). */
  autoLayout(): Promise<void>
  /** Refetch the graph for the current `declared` pipeline. */
  reload(): Promise<void>
  /** Replace the runtime overlay and repaint the rendered nodes. */
  setRunOverlay(overlay: GraphRunOverlay): void
  /** Scroll the graph node for an engine step id into view. */
  scrollToStep(stepId: string): void
}

/** Imperative methods forwarded by the run flow pane to its graph pane (S8, T471). */
export interface RunFlowPaneHandle {
  /** Replace the graph's runtime overlay. */
  setRunOverlay(overlay: GraphRunOverlay): void
  /** Scroll the graph node for an engine step id into view. */
  scrollToStep(stepId: string): void
}

/**
 * Imperative methods exposed by the run drawer (T469). The drawer owns its visibility: App calls
 * `open()` with the run to show instead of flipping an `open` prop the drawer would have to watch.
 */
export interface RunDrawerHandle {
  /**
   * Show the drawer for `runId`. `pending: true` renders the start skeleton (no run id yet); a
   * `runId` other than the one on screen resets the body before refetching.
   */
  open(payload?: { runId?: string | null; pending?: boolean }): void
  /** Hide the drawer, stop the poll fallback and drop the live subscription. */
  close(): void
}
