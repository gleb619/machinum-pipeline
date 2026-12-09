/**
 * Workspace-chrome endpoints: `mt inspect` and `mt install`.
 *
 * Shapes mirror the server routes (`GET /api/runs/:id/inspect`, `POST /api/install`).
 */

export interface InspectCheckpointNode {
  stepId: string
  state: string
  error?: string
  /** Wall-clock timing when the engine recorded it (optional on older state files). */
  startedAt?: string
  finishedAt?: string
  durationMs?: number
  /** Relative log file for this step (`logs/<step>.log`). */
  logFile?: string
  children?: InspectCheckpointNode[]
}

export interface InspectDeadLetter {
  timestamp: string
  stepId: string
  error: { name: string; message: string }
}

/** Exchange variable as persisted in the replay snapshot (mirrors `@mt/core` `Variable`). */
export interface DebugVariable {
  id: string
  name: string
  qualifier: string
  value: unknown
  timestamp: string
  ephemeral: boolean
}

export interface DebugExchange {
  id: string
  item: unknown
  /** Runtime-only multi-item payload (never persisted); wins over `item` when present. */
  items?: unknown[]
  meta: Record<string, unknown>
  variables: DebugVariable[]
}

/**
 * Replay-to-step snapshot (`.mt/runs/<id>/debug.json`).
 *
 * Written when a run was started with `stopAfter.stepIndex`: the run paused right after that
 * step, and this is the exchange that left it.
 */
export interface DebugSnapshot {
  runId: string
  pipelineId: string
  stepIndex: number
  /** Human step name/label when the backend can resolve it. */
  step?: string
  /** Exchange entering the step. Older snapshots only carry the post-step `exchange`. */
  before?: DebugExchange
  /** Exchange leaving the step. Falls back to `exchange` on older snapshots. */
  after?: DebugExchange
  /** Legacy post-step exchange; still used as the `after` fallback. */
  exchange?: DebugExchange
  durationMs?: number
  at: string
}

/** One per-step log file reported by `GET /api/runs/:id/inspect`. */
export interface InspectLogFile {
  /** Basename, e.g. `run.log` or `<stepId>.log`. */
  name: string
  lines: number
  bytes: number
  /** Full file body when the backend inlines it (newer servers only). */
  content?: string
}

/** One row of the aggregated step timing list (backend addition; optional). */
export interface InspectStepTiming {
  stepId: string
  state: string
  startedAt?: string
  finishedAt?: string
  durationMs?: number
  logFile?: string
}

/** Filter step counters (`inspect.filterStats`, newer backend only). */
export interface InspectFilterStat {
  stepId: string
  /** Filter identity: the authored `filter://…` URI, or `inline:<pipelineId>#<ordinal>`. */
  filter: string
  kept: number
  dropped: number
}

/**
 * One executed step in the runtime trace (`inspect.trace`, newer backend only).
 *
 * `before`/`after` are the exchange entering and leaving the step; only runs launched with
 * tracing enabled carry them.
 */
export interface RunStepTrace {
  stepId: string
  name: string
  index: number
  type: string
  state: string
  startedAt?: string
  endedAt?: string
  durationMs?: number
  before?: DebugExchange
  after?: DebugExchange
  error?: string
}

export interface InspectDocument {
  runId: string
  pipelineId: string
  /** Export/process name of the run's pipeline (newer servers only). */
  pipelineName?: string
  /** `mt.json` relative path of the pipeline module, used to render the run flow graph. */
  pipelineFile?: string
  state: string
  startedAt: string
  updatedAt: string
  checkpoint: InspectCheckpointNode | null
  /** `null` for a normal run; present when the run paused on a replay-to-step stop. */
  debug?: DebugSnapshot | null
  logTail: string[]
  /** Per-step log files (`logs/<step>.log`) present for this run. */
  logFiles?: Array<InspectLogFile | string>
  /** Aggregated step timings; falls back to the checkpoint tree when absent. */
  steps?: InspectStepTiming[]
  /** Per-step runtime trace (`startedAt`/`endedAt`/before/after); newer backends only. */
  trace?: RunStepTrace[]
  /** Filter step counters (`kept`/`dropped`) recovered from the run's events. */
  filterStats?: InspectFilterStat[]
  deadLetters: InspectDeadLetter[]
  files: string[]
}

export interface InstallResult {
  ok: boolean
  script?: string
  message: string
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown }
    if (typeof body.error === 'string' && body.error.length > 0) return body.error
    if (typeof body.message === 'string' && body.message.length > 0) return body.message
  } catch {
    // Non-JSON body: keep the status fallback.
  }
  return `HTTP ${res.status}`
}

export async function fetchInspect(runId: string): Promise<InspectDocument> {
  const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/inspect`)
  if (!res.ok) throw new Error(await readError(res))
  return (await res.json()) as InspectDocument
}

export async function runInstall(): Promise<InstallResult> {
  const res = await fetch('/api/install', { method: 'POST' })
  if (!res.ok) throw new Error(await readError(res))
  return (await res.json()) as InstallResult
}
