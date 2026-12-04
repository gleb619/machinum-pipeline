import type { StartRunOptions } from '../lib/api'

/**
 * Typed webview ↔ extension protocol (layout.md §11.3).
 *
 * The extension copies or relays this file, so every payload stays JSON-serialisable and no type
 * here is re-exported from a runtime module. Correlation ids pair each request with its response;
 * run events are pushed without an id.
 */

export type HostStreamStatus = 'open' | 'error' | 'closed'

export interface HostStreamLine {
  raw: string
  id: number | null
  event: string
}

export type HostRequestPayload =
  | { kind: 'listPipelines' }
  | { kind: 'listRuns' }
  | { kind: 'getSource'; declared: string }
  | { kind: 'getGraph'; declared: string }
  | { kind: 'startRun'; declared: string; options?: StartRunOptions }
  | { kind: 'pauseRun'; runId: string }
  | { kind: 'resumeRun'; runId: string }
  | { kind: 'stopRun'; runId: string }
  | { kind: 'subscribeEvents'; runId: string }
  | { kind: 'unsubscribeEvents'; runId: string }
  | { kind: 'retryEvents'; runId: string }
  | { kind: 'revealLine'; file: string; line: number }
  | { kind: 'notify'; message: string }
  | { kind: 'getState'; key: string }
  | { kind: 'setState'; key: string; value: unknown }

export type HostRequest = HostRequestPayload & { requestId: number }

export type HostResponse =
  | { requestId: number; ok: true; value: unknown }
  | { requestId: number; ok: false; error: string }

export type HostEvent =
  | { kind: 'runEvent'; runId: string; line: HostStreamLine }
  | { kind: 'runStatus'; runId: string; status: HostStreamStatus; detail?: string }
  /** Re-run `getGraph` for the mounted pane without losing its viewport. */
  | { kind: 'refreshGraph' }
  /** Point the graph panel at another pipeline (active editor change). */
  | { kind: 'openGraph'; declared: string }

/** Webview → extension. */
export type WebviewToHost = HostRequest

/** Extension → webview. */
export type HostToWebview = HostResponse | HostEvent
