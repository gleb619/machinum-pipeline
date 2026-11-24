import { TEXT } from './contract'

export interface PipelineInfo {
  path: string
  declared: string
}

export interface RunInfo {
  id: string
  state: string
  started?: string
}

export interface RouterDashboard {
  today: { calls: number; totalCost: number }
  month: { calls: number; totalCost: number }
  budgetRemaining: number
  budgetLimit: number
  clientBudgetLimit: number | null
}

export interface RouterPool {
  mockMode: boolean
  totalKeys: number
  activeKeys: number
  rateLimitedKeys: number
  blockedKeys: number
  upstreams: Array<{
    name: string
    kind: string
    keyless: boolean
    total: number
    available: number
    rateLimited: number
    disabled: number
  }>
}

export interface RouterLog {
  timestamp: string
  model: string
  promptTokens: number
  completionTokens: number
  cost: number
  client?: string
}

export interface RouterPanel {
  dashboard: RouterDashboard
  pool: RouterPool
  logs: RouterLog[]
}

/** Pipelines registered with the webui; HTTP failures surface to the caller. */
export async function listPipelines(): Promise<PipelineInfo[]> {
  const res = await fetch('/api/pipelines')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as PipelineInfo[]
}

/**
 * Runs list. Failures are silent by contract (layout.md §6): `null` means "keep the current list",
 * so a transient poll error never clears the screen.
 */
export async function listRuns(): Promise<RunInfo[] | null> {
  try {
    const res = await fetch('/api/runs')
    if (!res.ok) return null
    return (await res.json()) as RunInfo[]
  } catch {
    return null
  }
}

export async function startRun(declared: string): Promise<{ runId: string }> {
  const res = await fetch('/api/runs/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pipeline: declared }),
  })
  if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`)
  return (await res.json()) as { runId: string }
}

async function runAction(runId: string, action: 'pause' | 'resume'): Promise<void> {
  const res = await fetch(`/api/runs/${runId}/${action}`, { method: 'POST' })
  if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`)
}

export function pauseRun(runId: string): Promise<void> {
  return runAction(runId, 'pause')
}

export function resumeRun(runId: string): Promise<void> {
  return runAction(runId, 'resume')
}

/**
 * Router dashboard, key pool and recent logs in one call. A 401 on any endpoint means the token is
 * missing or invalid (layout.md §6).
 */
export async function fetchRouterPanel(token: string): Promise<RouterPanel> {
  const headers: Record<string, string> = {}
  const trimmed = token.trim()
  if (trimmed) headers.Authorization = `Bearer ${trimmed}`

  const responses = await Promise.all([
    fetch('/api/dashboard', { headers }),
    fetch('/api/pool', { headers }),
    fetch('/api/logs?limit=20', { headers }),
  ])
  if (responses.some((res) => res.status === 401)) {
    throw new Error(TEXT.routerTokenRequired)
  }
  const [dashRes, poolRes, logsRes] = responses
  if (!dashRes?.ok || !poolRes?.ok || !logsRes?.ok) {
    throw new Error(`HTTP ${dashRes?.status ?? poolRes?.status ?? logsRes?.status ?? 'error'}`)
  }

  const dashboard = (await dashRes.json()) as RouterDashboard
  const pool = (await poolRes.json()) as RouterPool
  const logs = (await logsRes.json()) as { entries: RouterLog[] }
  return { dashboard, pool, logs: logs.entries }
}
