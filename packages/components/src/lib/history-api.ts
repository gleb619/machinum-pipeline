/**
 * Typed client for the project-history endpoints (T452 git, T454 snapshots; drawer UI T455).
 *
 * The endpoints may not exist on the server yet: a 404 or a `{ available: false }` body resolves
 * to a typed `HistoryUnavailable` result instead of throwing, so the drawer can render an inline
 * "not available" state. Any other non-OK status throws with the server's `error` message.
 *
 * GET requests are abortable (`AbortSignal`) and ETag-aware: responses carrying an `ETag` header
 * are kept in an in-memory per-session cache and revalidated with `If-None-Match`, so a 304
 * reuses the cached body without re-parsing.
 */

export interface HistoryUnavailable {
  available: false
  mode?: string
  reason: string
  hint?: string
}

export interface HistoryDirty {
  staged: number
  modified: number
  untracked: number
  conflicted: number
  submodules: number
}

export interface HistoryBranch {
  name: string
  current: boolean
  sha: string
  upstream: string | null
}

export interface HistorySnapshotsInfo {
  dir: string
  events: number
  objects: number
  bytes: number
  oldest?: string
  newest?: string
}

export interface HistoryStatusAvailable {
  available: true
  mode: 'git' | 'snapshot' | 'off'
  repoRoot: string
  projectPrefix: string
  shallow: boolean
  branch: string | null
  detached: boolean
  head: string | null
  unborn: boolean
  upstream: string | null
  ahead: number | null
  behind: number | null
  dirty: HistoryDirty
  branches: HistoryBranch[]
  snapshots?: HistorySnapshotsInfo
}

export type HistoryStatus = HistoryStatusAvailable | HistoryUnavailable

export interface HistoryCommit {
  sha: string
  shortSha: string
  subject: string
  author: string
  email: string
  date: string
  parents: string[]
  refs: string[]
}

export interface HistoryCommitsAvailable {
  available: true
  head: string | null
  unborn: boolean
  hasMore: boolean
  commits: HistoryCommit[]
}

export type HistoryCommits = HistoryCommitsAvailable | HistoryUnavailable

export interface DiffLine {
  kind: 'ctx' | 'add' | 'del'
  text: string
  oldLine?: number
  newLine?: number
}

export interface DiffHunk {
  header: string
  lines: DiffLine[]
}

export interface HistoryDiffAvailable {
  available: true
  path: string
  from: string | null
  to: string
  binary: boolean
  empty: boolean
  truncated: boolean
  tooLarge: boolean
  stats: { added: number; removed: number }
  hunks: DiffHunk[]
}

export type HistoryDiff = HistoryDiffAvailable | HistoryUnavailable

export interface HistoryRemoteBranch {
  name: string
  sha: string
  current: boolean
}

export interface HistoryBranchesAvailable {
  available: true
  head: string | null
  local: HistoryBranch[]
  remote: HistoryRemoteBranch[]
}

export type HistoryBranches = HistoryBranchesAvailable | HistoryUnavailable

export interface SnapshotEvent {
  id: string
  ts: string
  path: string
  bytes: number
  source: string
  deleted?: boolean
}

export interface SnapshotListAvailable {
  available: true
  events: SnapshotEvent[]
  hasMore: boolean
}

export type SnapshotList = SnapshotListAvailable | HistoryUnavailable

export interface SnapshotDiffAvailable {
  available: true
  path: string
  truncated: boolean
  stats: { added: number; removed: number }
  hunks: DiffHunk[]
}

export type SnapshotDiff = SnapshotDiffAvailable | HistoryUnavailable

export type RestoreResult =
  | { ok: true; path: string; id: string; head: string }
  | { ok: false; error: string; head?: string }

const NOT_IMPLEMENTED: HistoryUnavailable = {
  available: false,
  reason: 'not-implemented',
  hint: 'This server does not expose the history endpoints yet.',
}

interface CacheEntry {
  etag: string
  body: unknown
}

const cache = new Map<string, CacheEntry>()

/** Drop the per-session ETag cache (drawer close, tests). */
export function clearHistoryCache(): void {
  cache.clear()
}

type QueryValue = string | number | null | undefined

function url(path: string, query: Record<string, QueryValue>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== '') params.set(key, String(value))
  }
  const encoded = params.toString()
  return encoded === '' ? path : `${path}?${encoded}`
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

async function request<T extends { available: boolean }>(
  target: string,
  signal?: AbortSignal,
): Promise<T | HistoryUnavailable> {
  const cached = cache.get(target)
  const headers: Record<string, string> = {}
  if (cached) headers['If-None-Match'] = cached.etag
  const res = await fetch(target, { headers, signal })
  if (res.status === 304 && cached) return cached.body as T
  if (res.status === 404) return NOT_IMPLEMENTED
  if (!res.ok) throw new Error(await errorMessage(res))
  const body = (await res.json()) as T | HistoryUnavailable
  const etag = res.headers.get('ETag')
  if (etag) cache.set(target, { etag, body })
  return body
}

export function fetchHistoryStatus(signal?: AbortSignal): Promise<HistoryStatus> {
  return request<HistoryStatusAvailable>(url('/api/history/status', {}), signal)
}

export interface CommitsQuery {
  declared?: string | null
  ref?: string
  before?: string
  limit?: number
}

export function fetchHistoryCommits(
  query: CommitsQuery = {},
  signal?: AbortSignal,
): Promise<HistoryCommits> {
  return request<HistoryCommitsAvailable>(
    url('/api/history/commits', {
      declared: query.declared,
      ref: query.ref,
      before: query.before,
      limit: query.limit,
    }),
    signal,
  )
}

export interface DiffQuery {
  declared?: string | null
  from?: string
  to?: string
}

export function fetchHistoryDiff(query: DiffQuery, signal?: AbortSignal): Promise<HistoryDiff> {
  return request<HistoryDiffAvailable>(
    url('/api/history/diff', { declared: query.declared, from: query.from, to: query.to }),
    signal,
  )
}

export function fetchHistoryBranches(signal?: AbortSignal): Promise<HistoryBranches> {
  return request<HistoryBranchesAvailable>(url('/api/history/branches', {}), signal)
}

export interface SnapshotsQuery {
  declared: string
  limit?: number
  before?: string
}

export function fetchSnapshots(query: SnapshotsQuery, signal?: AbortSignal): Promise<SnapshotList> {
  return request<SnapshotListAvailable>(
    url('/api/history/snapshots', {
      declared: query.declared,
      limit: query.limit,
      before: query.before,
    }),
    signal,
  )
}

export interface SnapshotDiffQuery {
  declared: string
  id: string
  against?: string
}

export function fetchSnapshotDiff(
  query: SnapshotDiffQuery,
  signal?: AbortSignal,
): Promise<SnapshotDiff> {
  return request<SnapshotDiffAvailable>(
    url('/api/history/snapshots/diff', {
      declared: query.declared,
      id: query.id,
      against: query.against,
    }),
    signal,
  )
}

export interface RestoreInput {
  id: string
  path: string
  expectedHead: string
}

/** `POST /api/history/snapshots/restore`; a 409 resolves to `{ ok: false }` with the live head. */
export async function restoreSnapshot(input: RestoreInput): Promise<RestoreResult> {
  const res = await fetch('/api/history/snapshots/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; head?: string }
    return { ok: false, error: body.error ?? 'Conflict', head: body.head }
  }
  if (!res.ok) throw new Error(await errorMessage(res))
  return (await res.json()) as RestoreResult
}
