/** One runnable `package.json` script (`GET /api/scripts`). */
export interface ScriptSummary {
  name: string
  command: string
}

export type ScriptRunStatus = 'running' | 'done' | 'failed' | 'stopped'
export type ScriptStream = 'stdout' | 'stderr'

/** One retained output line of a script run. `seq` is the monotonic poll cursor. */
export interface ScriptLine {
  seq: number
  stream: ScriptStream
  text: string
  at: string
}

/** Reply of `POST /api/scripts/run`. */
export interface ScriptRunStart {
  id: string
  name: string
  command: string
  startedAt: string
  status: ScriptRunStatus
}

/** Reply of `GET /api/scripts/:id` and `POST /api/scripts/:id/stop`. */
export interface ScriptRunSnapshot {
  id: string
  name: string
  command: string
  status: ScriptRunStatus
  exitCode: number | null
  startedAt: string
  endedAt?: string
  lines: ScriptLine[]
  nextSince: number
}

/** Short reference used by the "recent runs" strip. */
export interface ScriptRunRef {
  id: string
  name: string
  status: ScriptRunStatus
}

/** Declared scripts of the served project, in `package.json` order. */
export async function listScripts(): Promise<ScriptSummary[]> {
  const res = await fetch('/api/scripts')
  if (!res.ok) throw new Error(await httpError(res))
  const body = (await res.json()) as { scripts: ScriptSummary[] }
  return body.scripts
}

/** Start `<pm> run <name>`; 409 when that script is already running. */
export async function startScript(name: string): Promise<ScriptRunStart> {
  const res = await fetch('/api/scripts/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as ScriptRunStart
}

/** Incremental read: only lines with `seq > since`, plus the cursor for the next poll. */
export async function readScriptRun(id: string, since?: number): Promise<ScriptRunSnapshot> {
  const query = since === undefined ? '' : `?since=${since}`
  const res = await fetch(`/api/scripts/${encodeURIComponent(id)}${query}`)
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as ScriptRunSnapshot
}

/** SIGTERM the run (the server falls back to SIGKILL) and return its final snapshot. */
export async function stopScript(id: string): Promise<ScriptRunSnapshot> {
  const res = await fetch(`/api/scripts/${encodeURIComponent(id)}/stop`, { method: 'POST' })
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as ScriptRunSnapshot
}

/**
 * h3 errors are JSON (`{ statusMessage, message, stack }`). Local copy of `api.ts`'s helper: that
 * one is module-private and this file must stay self-contained.
 */
async function httpError(res: Response): Promise<string> {
  let raw = ''
  try {
    raw = await res.text()
  } catch {
    return `HTTP ${res.status}`
  }
  try {
    const body = JSON.parse(raw) as { statusMessage?: unknown; message?: unknown; error?: unknown }
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    const status = typeof body.statusMessage === 'string' ? body.statusMessage.trim() : ''
    // `statusMessage` is often the generic h3 "Server Error"; the `message` carries the cause.
    if (message.length > 0 && message !== 'Server Error') return message
    if (status.length > 0 && status !== 'Server Error') return status
    if (message.length > 0) return message
    if (status.length > 0) return status
    if (typeof body.error === 'string' && body.error.length > 0) return body.error
  } catch {
    // Plain-text error body: return it verbatim.
  }
  return raw.trim() !== '' ? raw : `HTTP ${res.status}`
}
