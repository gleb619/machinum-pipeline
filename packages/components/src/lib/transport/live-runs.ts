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

/**
 * Fold a live snapshot into the rows a view already holds (T464).
 *
 * The live payload only carries the fields the ticker reads from `state.json` (`id`, `state`,
 * `started`, `rev`), while `/api/runs` adds the display label (`pipelineName`/`pipelineFile`).
 * Snapshot rows therefore keep the metadata of the row they update, and only ids the snapshot
 * introduces are built from scratch — newest first, so a just-started run reads on top.
 */
export function mergeLiveRuns<T extends { id: string; state: string; started?: string }>(
  current: readonly T[],
  live: readonly LiveRun[],
  create: (run: LiveRun) => T,
): T[] {
  const known = new Map(current.map((run) => [run.id, run]))
  const fresh: T[] = []
  const rows: T[] = []
  for (const entry of live) {
    const previous = known.get(entry.id)
    if (previous === undefined) {
      fresh.push(create(entry))
      continue
    }
    if (previous.state === entry.state && previous.started === entry.started) {
      rows.push(previous)
      continue
    }
    rows.push({
      ...previous,
      state: entry.state,
      ...(entry.started === undefined ? {} : { started: entry.started }),
    })
  }
  return fresh.length === 0 ? rows : [...fresh, ...rows]
}

/**
 * Apply a `/api/runs` fetch over rows that may already carry live-only ids (a run whose
 * `state.json` the ticker has seen but the list route has not listed yet). Fetched rows win and
 * keep their labels; live-only rows stay on top until the next fetch sees them.
 */
export function reconcileRuns<T extends { id: string }>(
  current: readonly T[],
  fetched: readonly T[],
): T[] {
  const listed = new Set(fetched.map((run) => run.id))
  const liveOnly = current.filter((run) => !listed.has(run.id))
  return liveOnly.length === 0 ? [...fetched] : [...liveOnly, ...fetched]
}

export function liveState(): LiveState {
  return runsTransport().state()
}

/** Tier/error changes only — not one callback per snapshot. */
export function onLiveState(sink: (state: LiveState) => void): () => void {
  return runsTransport().onState(sink)
}

/** Force a tier now (status modal); the automatic ladder rules still apply afterwards. */
export function forceLiveTier(tier: Exclude<LiveTier, 'offline'>): void {
  runsTransport().force(tier)
}

/** Retry the current tier immediately instead of waiting for the backoff timer. */
export function retryLiveTransport(): void {
  runsTransport().retry()
}
