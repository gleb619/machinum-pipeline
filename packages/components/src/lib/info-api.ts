export interface InfoSizeEntry {
  name: string
  type: 'dir' | 'file'
  bytes: number
  mb: number
  files: number
}

export interface InfoRun {
  runId: string
  pipelineId: string
  state: string
  startedAt: string
  updatedAt: string
  durationMs: number
}

export interface InfoRunSummary {
  total: number
  byState: Record<string, number>
  latest: { runId: string; pipelineId: string; state: string; startedAt: string } | null
}

/** `GET /api/info` — the `mt info` document with secrets already masked server-side. */
export interface InfoDocument {
  schemaVersion: 1
  project: {
    name: string
    root: string
    configPath: string
    configExists: boolean
    imports: string[]
  }
  config: Record<string, unknown>
  state: {
    root: string
    exists: boolean
    totalBytes: number
    totalMb: number
    entries: InfoSizeEntry[]
    runs: InfoRunSummary
    runList: InfoRun[]
  }
  secrets: {
    envFile: string
    envFilePresent: boolean
    vaultFile: string
    vaultPresent: boolean
    masterKey: 'project' | 'user' | 'default'
  }
  runtime: { node: string; platform: string; arch: string }
  warnings: string[]
}

export async function fetchInfo(): Promise<InfoDocument> {
  const res = await fetch('/api/info')
  if (!res.ok) throw new Error(await errorMessage(res))
  return (await res.json()) as InfoDocument
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body.error === 'string' && body.error.length > 0) return body.error
  } catch {
    // Non-JSON body: keep the status fallback.
  }
  return `HTTP ${res.status}`
}
