/**
 * Durable cache for standalone tool runs (`POST /api/tools/run`).
 *
 * The route returns an ephemeral result; a `tool:<id>` tab restored after a reload (or a drawer
 * reopened later) would otherwise show "no longer in memory". We persist the request alongside
 * the result so the view can offer a one-click refresh, and keep a per-tool history list so a
 * later wave can compare successive calls (diff between requests/results).
 *
 * Storage layout:
 * - `mt-tool-run:<id>` -> {@link CachedToolRun}
 * - `mt-tool-history:<declared>::<toolName>` -> newest-first array of ids (max 20)
 * - `mt-tool-run-alias:<id>` -> replacement run id (one hop; a refreshed stale tab)
 *
 * Every access is guarded: the components bundle also renders in SSR / VS Code webview hosts and
 * private-mode browsers can throw on `localStorage`. Corrupt entries are removed, never surfaced.
 */
import type { ToolRunRequest, ToolRunResult } from './api'

export interface CachedToolRun {
  id: string
  request: ToolRunRequest
  result: ToolRunResult
  /** Epoch ms of the invocation that produced this entry. */
  at: number
}

export const TOOL_RUN_STORAGE_PREFIX = 'mt-tool-run:'
export const TOOL_HISTORY_STORAGE_PREFIX = 'mt-tool-history:'
export const TOOL_RUN_ALIAS_STORAGE_PREFIX = 'mt-tool-run-alias:'
export const TOOL_HISTORY_LIMIT = 20

type ReadResult = { present: false; value: null } | { present: true; value: unknown }

function getStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readRaw(key: string): ReadResult {
  const store = getStorage()
  if (!store) return { present: false, value: null }
  let raw: string | null
  try {
    raw = store.getItem(key)
  } catch {
    return { present: false, value: null }
  }
  if (raw === null) return { present: false, value: null }
  try {
    return { present: true, value: JSON.parse(raw) as unknown }
  } catch {
    return { present: true, value: undefined }
  }
}

function writeJson(key: string, value: unknown): boolean {
  const store = getStorage()
  if (!store) return false
  try {
    store.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function removeKey(key: string): void {
  const store = getStorage()
  if (!store) return
  try {
    store.removeItem(key)
  } catch {
    // Storage is best-effort; a failed removal must not break the view.
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isToolRunRequest(value: unknown): value is ToolRunRequest {
  if (!isPlainRecord(value)) return false
  if (!isNonEmptyString(value.declared) || !isNonEmptyString(value.toolName)) return false
  if (!('input' in value)) return false
  return value.pipelineName === undefined || typeof value.pipelineName === 'string'
}

function isToolRunResult(value: unknown): value is ToolRunResult {
  if (!isPlainRecord(value)) return false
  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.toolName) &&
    typeof value.pipelineId === 'string' &&
    typeof value.durationMs === 'number' &&
    'output' in value &&
    Array.isArray(value.logs) &&
    value.logs.every((line) => typeof line === 'string')
  )
}

function isCachedToolRun(value: unknown): value is CachedToolRun {
  return (
    isPlainRecord(value) &&
    isNonEmptyString(value.id) &&
    isToolRunRequest(value.request) &&
    isToolRunResult(value.result) &&
    typeof value.at === 'number'
  )
}

function historyKey(declared: string, toolName: string): string {
  return `${TOOL_HISTORY_STORAGE_PREFIX}${declared}::${toolName}`
}

function readEntry(id: string): CachedToolRun | null {
  const key = `${TOOL_RUN_STORAGE_PREFIX}${id}`
  const { present, value } = readRaw(key)
  if (!present) return null
  if (!isCachedToolRun(value)) {
    removeKey(key)
    return null
  }
  return value
}

function aliasKey(id: string): string {
  return `${TOOL_RUN_ALIAS_STORAGE_PREFIX}${id}`
}

/**
 * Replacement run id for a stale tab, or `null` when absent/corrupt. Aliases exist because a
 * refresh produces a new run id while the open tab (and its URL hash) keeps the old one.
 */
export function readToolRunAlias(id: string | null | undefined): string | null {
  if (!id) return null
  const key = aliasKey(id)
  const { present, value } = readRaw(key)
  if (!present) return null
  if (!isNonEmptyString(value)) {
    removeKey(key)
    return null
  }
  return value
}

/**
 * Point an old run id at its replacement so reloading `tool:<oldId>` resolves the fresh result.
 * Followed for exactly one hop; the alias is not added to history (it is not a run of its own).
 */
export function rememberToolRunAlias(
  fromId: string | null | undefined,
  toId: string | null | undefined,
): boolean {
  if (!fromId || !toId || fromId === toId) return false
  // Never alias to a missing target: a dangling alias would just be another dead end.
  if (!readEntry(toId)) return false
  return writeJson(aliasKey(fromId), toId)
}

/** Drop the alias for one id (the old entry itself is left alone). */
export function forgetToolRunAlias(id: string | null | undefined): void {
  if (!id) return
  removeKey(aliasKey(id))
}

/**
 * Persisted run by id, or `null` when absent/corrupt (corrupt entries are removed). Follows one
 * {@link rememberToolRunAlias} hop, so a refreshed stale tab keeps rendering after a reload.
 */
export function readCachedToolRun(id: string | null | undefined): CachedToolRun | null {
  if (!id) return null
  const direct = readEntry(id)
  if (direct) return direct
  const target = readToolRunAlias(id)
  if (!target || target === id) return null
  return readEntry(target)
}

/** The request the tool ran with, which is what a refresh needs. */
export function readToolRunRequest(id: string | null | undefined): ToolRunRequest | null {
  return readCachedToolRun(id)?.request ?? null
}

function readHistoryIds(declared: string, toolName: string): string[] {
  const key = historyKey(declared, toolName)
  const { present, value } = readRaw(key)
  if (!present) return []
  if (!Array.isArray(value)) {
    removeKey(key)
    return []
  }
  const ids = value.filter(isNonEmptyString)
  // Dedupe while preserving newest-first order; rewrite only when the payload was dirty.
  const unique: string[] = []
  for (const id of ids) if (!unique.includes(id)) unique.push(id)
  if (unique.length !== value.length) writeJson(key, unique)
  return unique
}

/**
 * Persist one invocation and prepend it to the tool's history.
 * History is deduped by run id and capped at {@link TOOL_HISTORY_LIMIT}.
 */
export function rememberToolRun(request: ToolRunRequest, result: ToolRunResult): CachedToolRun {
  const entry: CachedToolRun = { id: result.id, request, result, at: Date.now() }
  writeJson(`${TOOL_RUN_STORAGE_PREFIX}${entry.id}`, entry)

  const key = historyKey(request.declared, request.toolName)
  const previous = readHistoryIds(request.declared, request.toolName)
  const next = [entry.id, ...previous.filter((id) => id !== entry.id)].slice(0, TOOL_HISTORY_LIMIT)
  writeJson(key, next)
  return entry
}

/**
 * Newest-first cached runs for one tool of one declared pipeline. Missing/corrupt per-run entries
 * are dropped from both the result and the stored history list.
 */
export function toolRunHistory(declared: string, toolName: string): CachedToolRun[] {
  const ids = readHistoryIds(declared, toolName)
  const runs: CachedToolRun[] = []
  const valid: string[] = []
  for (const id of ids) {
    const entry = readCachedToolRun(id)
    if (!entry) continue
    runs.push(entry)
    valid.push(id)
  }
  if (valid.length !== ids.length) writeJson(historyKey(declared, toolName), valid)
  return runs
}

/**
 * Forget the history list for one tool. Per-run entries stay so an already open `tool:<id>` tab
 * can still refresh itself; they are small and overwritten on the next run with the same id.
 */
export function clearToolRunHistory(declared: string, toolName: string): void {
  removeKey(historyKey(declared, toolName))
}
