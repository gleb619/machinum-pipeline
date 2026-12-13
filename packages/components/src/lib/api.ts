import { TEXT } from './contract'
import { noteApiDown, noteApiUp } from './online'

/**
 * Offline signal (T401): any response below 500 means the API is reachable; a 5xx or a network
 * failure marks it down so the shell shows the offline banner instead of a silent blank list.
 */
function trackApi(res: Response): Response {
  if (res.status >= 500) noteApiDown()
  else noteApiUp()
  return res
}

/** Every `/api/*` call goes through here so the offline banner sees the outcome. */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return trackApi(init === undefined ? await fetch(input) : await fetch(input, init))
  } catch (failure) {
    noteApiDown()
    throw failure
  }
}

export interface PipelineInfo {
  path: string
  declared: string
}

/** One declared pipeline's current source bytes (`GET/PUT /api/pipelines/source`). */
export interface PipelineSource {
  declared: string
  path: string
  text: string
}

export interface RunInfo {
  id: string
  state: string
  started?: string
  /** CRC-32 of the pipeline source text; every rerun of the same file shares it. */
  family?: string
  /** Friendly pipe label from `GET /api/runs` (file basename, else export name, else id). */
  pipelineName?: string
  /** Declared pipeline file behind `pipelineName`, when the run recorded one. */
  pipelineFile?: string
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

/** Registered `mt worker` peers (`GET /api/workers`, layout.md §1). */
export interface WorkerInfo {
  id: string
  name: string
  tags: string[]
  status: 'online' | 'lost'
  registeredAt: string
  lastSeen: string
  runs: string[]
}

/** One URI scheme from `GET /api/waypoints` (T377). */
export interface WaypointInfo {
  scheme: string
  /** `WT###` annotation id; source and target may carry different ids. */
  id: string
  category: string
  /** Source lifecycle; `null` for target-only schemes. */
  lifestyle: 'resumable' | 'long-lived' | null
  source: boolean
  target: boolean
  description: string
  example: string
  docs: string[]
  samples: string[]
}

/** Every waypoint registered by `@mt/waypoint`; HTTP failures surface to the caller. */
export async function listWaypoints(): Promise<WaypointInfo[]> {
  const res = await apiFetch('/api/waypoints')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as WaypointInfo[]
}

/** Pipelines registered with the webui; HTTP failures surface to the caller. */
export async function listPipelines(): Promise<PipelineInfo[]> {
  const res = await apiFetch('/api/pipelines')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as PipelineInfo[]
}

/**
 * Runs list. Failures are silent by contract (layout.md §6): `null` means "keep the current list",
 * so a transient poll error never clears the screen.
 */
export async function listRuns(): Promise<RunInfo[] | null> {
  try {
    const res = await apiFetch('/api/runs')
    if (!res.ok) return null
    return (await res.json()) as RunInfo[]
  } catch {
    return null
  }
}

/** One entry of `GET /api/fs/tree` (T419 explorer). */
export interface FsTreeEntry {
  name: string
  /** Project-root-relative POSIX path. */
  path: string
  type: 'file' | 'dir'
}

export interface FsTreeResult {
  path: string
  entries: FsTreeEntry[]
  truncated: boolean
}

export interface FsFileResult {
  path: string
  text: string
  /** Byte offset `text` starts at. */
  offset: number
  /** Offset of the next unread byte, or `null` when the file is fully read. */
  nextOffset: number | null
  /** Whole-file size in bytes. */
  size: number
  truncated: boolean
}

export interface FsFileRange {
  offset?: number
  limit?: number
}

async function fsError(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body.error === 'string' && body.error.length > 0) return new Error(body.error)
  } catch {
    // Non-JSON body: keep the status fallback.
  }
  return new Error(`HTTP ${res.status}`)
}

/** Depth-1 directory listing for the sidebar explorer; `''` lists the project root. */
export async function fsTree(path: string): Promise<FsTreeResult> {
  const res = await apiFetch(`/api/fs/tree?path=${encodeURIComponent(path)}`)
  if (!res.ok) throw await fsError(res)
  return (await res.json()) as FsTreeResult
}

/** Read-only file body for the `file:<path>` viewer tab; `range` reads one byte slice. */
export async function fsFile(path: string, range: FsFileRange = {}): Promise<FsFileResult> {
  const params = new URLSearchParams({ path })
  if (range.offset !== undefined) params.set('offset', String(range.offset))
  if (range.limit !== undefined) params.set('limit', String(range.limit))
  const res = await apiFetch(`/api/fs/file?${params.toString()}`)
  if (!res.ok) throw await fsError(res)
  return (await res.json()) as FsFileResult
}

/** Atomically write one whitelisted pipeline source file. */
export async function savePipelineSource(declared: string, text: string): Promise<PipelineSource> {
  const res = await apiFetch(`/api/pipelines/source?declared=${encodeURIComponent(declared)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  if (!res.ok) {
    let message = `HTTP ${res.status}`
    try {
      const body = (await res.json()) as { error?: unknown }
      if (typeof body.error === 'string' && body.error.length > 0) message = body.error
    } catch {
      // Non-JSON body: keep the status fallback.
    }
    throw new Error(message)
  }
  return (await res.json()) as PipelineSource
}

/** Minimum severity kept by one run's logger (`POST /api/runs/start` `logLevel`, T459). */
export type RunLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent'

/** Every value accepted by the start route, in picker order. */
export const RUN_LOG_LEVELS: readonly RunLogLevel[] = ['debug', 'info', 'warn', 'error', 'silent']

/**
 * `localStorage` key holding the studio's sticky "next run log level".
 *
 * Local-only on purpose: the durable `UiSettings` document (`.mt/ui-settings.json`, T445) owns its
 * whole payload, so a run-level extra key would be dropped on the next settings write.
 */
export const RUN_LOG_LEVEL_STORAGE_KEY = 'mt-run-log-level'

export function isRunLogLevel(value: unknown): value is RunLogLevel {
  return typeof value === 'string' && (RUN_LOG_LEVELS as readonly string[]).includes(value)
}

/** Read the stored next-run level; `null` means "keep the server default". */
export function readRunLogLevel(): RunLogLevel | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(RUN_LOG_LEVEL_STORAGE_KEY)
    return isRunLogLevel(raw) ? raw : null
  } catch {
    return null
  }
}

/** Persist (or clear, with `null`) the next-run level. Best effort, never throws. */
export function writeRunLogLevel(level: RunLogLevel | null): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (level === null) localStorage.removeItem(RUN_LOG_LEVEL_STORAGE_KEY)
    else localStorage.setItem(RUN_LOG_LEVEL_STORAGE_KEY, level)
  } catch {
    // Private mode / quota: the in-memory value still applies for this session.
  }
}

export interface StartRunOptions {
  /** Child pipeline inside a `defineProcess` runnable (graph node "Run" action). */
  pipelineName?: string
  /** Tool inputs from the graph run sheet (T405); the server may ignore unknown keys. */
  args?: Record<string, string>
  /** Whole-exchange JSON input when a tool declares no args (T405). */
  input?: unknown
  /** Replay: pause after this 1-based engine step (T406). */
  stopAfter?: { stepIndex: number }
  /** Override the stored next-run log level for this launch. */
  logLevel?: RunLogLevel
}

/**
 * `POST /api/runs/start` result. A `defineProcess` default start without `pipelineName` runs
 * every child pipeline: `runId` is the first child, `runIds` lists all of them in declaration
 * order and `family` is shared by the batch (and every rerun of the same source text).
 */
export interface StartRunResult {
  runId: string
  runIds?: string[]
  family?: string
}

export async function startRun(
  declared: string,
  options: StartRunOptions = {},
): Promise<StartRunResult> {
  const body: {
    pipeline: string
    pipelineName?: string
    args?: Record<string, string>
    input?: unknown
    stopAfter?: { stepIndex: number }
    logLevel?: RunLogLevel
  } = { pipeline: declared }
  const pipelineName = options.pipelineName?.trim()
  if (pipelineName) body.pipelineName = pipelineName
  if (options.args && Object.keys(options.args).length > 0) body.args = options.args
  if (options.input !== undefined) body.input = options.input
  if (options.stopAfter) body.stopAfter = options.stopAfter
  // Studio-wide preference from the run drawer; explicit callers win.
  const logLevel = options.logLevel ?? readRunLogLevel()
  if (logLevel !== null) body.logLevel = logLevel
  const res = await apiFetch('/api/runs/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as StartRunResult
}

/** One tool invocation from the graph drawer (`POST /api/tools/run`). */
export interface ToolRunRequest {
  /** Canonical `declared` of the pipeline file the tool step lives in. */
  declared: string
  /** Narrow the lookup to one exported pipeline of that file. */
  pipelineName?: string
  toolName: string
  /** JSON exchange envelope, matching the `mt tool` stdin contract. */
  input: unknown
}

/** Result of one standalone tool invocation; `output` is the persisted exchange projection. */
export interface ToolRunResult {
  id: string
  toolName: string
  pipelineId: string
  /** `Tool.version` of the invoked tool, when the route could report it. */
  toolVersion?: string
  output: unknown
  durationMs: number
  /** UTF-8 byte length of the JSON-encoded exchange the tool received. */
  inputBytes?: number
  /** UTF-8 byte length of the JSON-encoded persisted output. */
  outputBytes?: number
  /** Number of log lines the tool emitted. */
  logCount?: number
  logs: string[]
}

/**
 * Invoke one tool standalone through the same code path as `mt tool`. The tool is resolved
 * server-side from the declared pipeline's tool steps, so the client only names it.
 */
export async function runTool(request: ToolRunRequest): Promise<ToolRunResult> {
  const body: {
    declared: string
    pipelineName?: string
    toolName: string
    input: unknown
  } = { declared: request.declared, toolName: request.toolName, input: request.input }
  const pipelineName = request.pipelineName?.trim()
  if (pipelineName) body.pipelineName = pipelineName
  const res = await apiFetch('/api/tools/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as ToolRunResult
}

/** One declared argument of a tool, as normalised by `GET /api/tools` (T376). */
export interface ToolRegistryArg {
  name: string
  target: 'item' | 'meta' | 'variable'
  direction: 'in' | 'out'
  type: string | null
  required: boolean
  default: string | null
  description: string
}

/** One catalogue row: a tool plus the pipelines of the served project that use it. */
export interface ToolRegistryEntry {
  name: string
  /** Declared path of the pipeline module that first uses the tool. */
  source: string
  version: string
  /** `category([...])` annotations of the tool; empty when unannotated. */
  categories: string[]
  description: string | null
  cacheable: boolean
  idempotent: boolean
  args: ToolRegistryArg[]
  /** Declared paths of every pipeline module using the tool; links to the editor. */
  usedBy: string[]
}

export interface ToolRegistry {
  schemaVersion: number
  tools: ToolRegistryEntry[]
  /** Pipeline modules the server could not import; the rest of the catalogue still renders. */
  warnings: string[]
}

/** Tool catalogue of the served project. Failures surface to the caller like other lists. */
export async function listTools(): Promise<ToolRegistry> {
  const res = await apiFetch('/api/tools')
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as ToolRegistry
}

/** One declared parameter of a filter, as normalised by `GET /api/filters` (T378). */
export interface FilterRegistryParam {
  name: string
  /** `path` filters take it as a segment (`filter://gt/100`), `query` as an option. */
  in: 'path' | 'query'
  type: string
  required: boolean
  default: string | null
  min: number | null
  max: number | null
}

/** One catalogue row: a `filter://` name plus the pipelines that use it. */
export interface FilterRegistryEntry {
  name: string
  /** `filter://<name>` — the URI an author starts from. */
  uri: string
  /** Parameterised spelling: `filter://gt/<n>`, `filter://no-repetition?min=<number>`. */
  usage: string
  /** `code` registry, `alias` registry alias, `project` mt.json declaration. */
  kind: 'code' | 'alias' | 'project'
  /** Binding kind of a project row. */
  binding: 'builtin' | 'module' | null
  /** URI the name expands to (alias target, builtin binding). */
  target: string | null
  description: string | null
  appliesTo: string | null
  /** True for a `prepare` filter: it derives its predicate from the stream. */
  stateful: boolean
  params: FilterRegistryParam[]
  /** Copyable `filter://` URIs, the project's own spellings first. */
  examples: string[]
  /** Declared paths of every pipeline using the name; links to the editor. */
  usedBy: string[]
}

export interface FilterRegistry {
  schemaVersion: number
  filters: FilterRegistryEntry[]
  /** Pipeline modules or declarations the server could not resolve. */
  warnings: string[]
}

/** Filter catalogue of the served project. */
export async function listFilters(): Promise<FilterRegistry> {
  const res = await apiFetch('/api/filters')
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as FilterRegistry
}

/** Kinds carried by the annotation registry (`GET /api/annotations`, T404). */
export const ANNOTATION_KINDS = ['tool', 'waypoint', 'useCase', 'category', 'filter'] as const

export type AnnotationKind = (typeof ANNOTATION_KINDS)[number]

/** One annotation registry row: a generated annotation plus its target. */
export interface AnnotationRegistryRow {
  /** Stable row key: `<kind>:<annotationId|categories>:<target>`. */
  id: string
  kind: AnnotationKind
  /** `TL###` / `WT###` / `UC###` / `FT###`; empty for a category row. */
  annotationId: string
  categories: string[]
  name: string
  description: string | null
  refs: string[]
  /** Name of the annotated value. */
  target: string
}

export interface AnnotationRegistry {
  schemaVersion: number
  /** False when the generated manifest is missing or malformed; `rows` is then empty. */
  available: boolean
  generatedAt: string | null
  rows: AnnotationRegistryRow[]
  warnings: string[]
}

/** Generated annotation manifest shared by the Annotations screen and sidebar panel. */
export async function listAnnotations(): Promise<AnnotationRegistry> {
  const res = await apiFetch('/api/annotations')
  if (!res.ok) throw new Error(await httpError(res))
  return (await res.json()) as AnnotationRegistry
}

async function runAction(runId: string, action: 'pause' | 'resume' | 'stop'): Promise<void> {
  const res = await apiFetch(`/api/runs/${runId}/${action}`, { method: 'POST' })
  if (!res.ok) throw new Error(await httpError(res))
}

/**
 * h3 errors are JSON (`{ statusMessage, message, stack }`). Surface the readable message instead
 * of the raw body so notifications can distinguish a run/API failure from a transport failure.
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

export function pauseRun(runId: string): Promise<void> {
  return runAction(runId, 'pause')
}

export function resumeRun(runId: string): Promise<void> {
  return runAction(runId, 'resume')
}

/**
 * Abort a live run at its last checkpoint (`POST /api/runs/:id/stop`, layout.md §10.3).
 * Destructive: callers confirm first. The run stays resumable and its `.mt/runs/<id>` tree
 * is never removed.
 */
export function stopRun(runId: string): Promise<void> {
  return runAction(runId, 'stop')
}

/** Registered workers; HTTP failures surface to the caller like every other list endpoint. */
export async function listWorkers(): Promise<WorkerInfo[]> {
  const res = await apiFetch('/api/workers')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as WorkerInfo[]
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

/**
 * Today's router cost for the status bar (layout.md §10.7). `null` when the router is
 * unreachable or the token is missing — the status bar then omits the segment.
 */
export async function fetchRouterCost(token: string): Promise<number | null> {
  const headers: Record<string, string> = {}
  const trimmed = token.trim()
  if (trimmed) headers.Authorization = `Bearer ${trimmed}`
  try {
    const res = await fetch('/api/dashboard', { headers })
    if (!res.ok) return null
    const dashboard = (await res.json()) as RouterDashboard
    return dashboard.today.totalCost
  } catch {
    return null
  }
}
