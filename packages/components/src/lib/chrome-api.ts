/**
 * Workspace-chrome endpoints: `mt inspect` and `mt install`.
 *
 * Shapes mirror the server routes (`GET /api/runs/:id/inspect`, `POST /api/install`).
 */

export interface InspectCheckpointNode {
  stepId: string
  state: string
  error?: string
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
  exchange: DebugExchange
  at: string
}

export interface InspectDocument {
  runId: string
  pipelineId: string
  state: string
  startedAt: string
  updatedAt: string
  checkpoint: InspectCheckpointNode | null
  /** `null` for a normal run; present when the run paused on a replay-to-step stop. */
  debug?: DebugSnapshot | null
  logTail: string[]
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
