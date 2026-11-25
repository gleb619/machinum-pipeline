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

export interface InspectDocument {
  runId: string
  pipelineId: string
  state: string
  startedAt: string
  updatedAt: string
  checkpoint: InspectCheckpointNode | null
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
