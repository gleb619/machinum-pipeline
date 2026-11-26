import { type LiveState, type LiveTier, type LiveTransport, createLiveTransport } from './live'

/**
 * App-wide live transport for run snapshots (T441).
 *
 * Views never own a connection: they subscribe to the `runs` topic and the shell keeps one
 * transport (one SSE stream, or one long-poll loop) for the whole page. The tier is exposed so
 * views can fall back to their own timers only at `offline`, and so the status UI (T442) can show
 * the current tier, the last error and the next upgrade attempt.
 */

/** One run row of the server snapshot (`packages/webui/server/utils/live-runs.ts`). */
export interface LiveRun {
  id: string
  state: string
  started?: string
  /** Changes when any file the run views read changed; drives refetches. */
  rev: string
}

export interface LiveRunsSnapshot {
  runs: LiveRun[]
}

let transport: LiveTransport | null = null

/** The shared transport, started on first use. */
export function runsTransport(): LiveTransport {
  if (transport === null) {
    transport = createLiveTransport({ topics: ['runs'] })
    transport.start()
  }
  return transport
}

/** Test helper: drop the shared transport (a later subscribe creates a fresh one). */
export function resetRunsTransport(): void {
  transport?.stop()
  transport = null
}

/** A snapshot's `runs` array, or `null` when the event is not a runs snapshot. */
export function runsFromEvent(data: unknown): LiveRun[] | null {
  if (typeof data !== 'object' || data === null) return null
  const runs = (data as { runs?: unknown }).runs
  return Array.isArray(runs) ? (runs as LiveRun[]) : null
}

/** Subscribe to run snapshots; the callback receives the whole list, never a delta. */
export function subscribeLiveRuns(sink: (runs: LiveRun[]) => void): () => void {
  return runsTransport().subscribe('runs', (event) => {
    const runs = runsFromEvent(event.data)
    if (runs !== null) sink(runs)
  })
}

/** Current tier; `sse` until the transport says otherwise (no timer fallback before that). */
export function liveTier(): LiveTier {
  return transport?.state().tier ?? 'sse'
}

export function liveState(): LiveState {
  return runsTransport().state()
}

/** Tier/error changes only — not one callback per snapshot. */
export function onLiveState(sink: (state: LiveState) => void): () => void {
  return runsTransport().onState(sink)
}
