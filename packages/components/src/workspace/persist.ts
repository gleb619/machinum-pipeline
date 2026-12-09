/**
 * `localStorage` persistence for the workspace (layout.md §10.9 rule 8).
 *
 * Only ids are stored; titles are re-resolved by {@link resolveRoute}. Every access is wrapped in
 * `try/catch`, because private mode, disabled storage and quota errors must never break the shell.
 */

import { type PersistedWorkspace, type WorkspaceState, tabFromId } from './routes'

export const WORKSPACE_STORAGE_KEY = 'mt-workspace'

export interface WorkspaceStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultWorkspace(): PersistedWorkspace {
  return { tabs: ['view:pipelines'], activeId: 'view:pipelines' }
}

function resolveStorage(storage: WorkspaceStorage | null | undefined): WorkspaceStorage | null {
  if (storage !== undefined) return storage
  try {
    const global = globalThis as unknown as { localStorage?: WorkspaceStorage }
    return global.localStorage ?? null
  } catch {
    // Accessing `localStorage` itself can throw in private/disabled modes.
    return null
  }
}

function normalizePersisted(value: unknown): PersistedWorkspace {
  if (value === null || typeof value !== 'object') return defaultWorkspace()
  const record = value as { tabs?: unknown; activeId?: unknown; rightTabId?: unknown }
  const rawTabs = Array.isArray(record.tabs) ? record.tabs : []
  const seen = new Set<string>()
  const tabs: string[] = []
  for (const entry of rawTabs) {
    if (typeof entry !== 'string' || seen.has(entry)) continue
    if (!tabFromId(entry)) continue
    seen.add(entry)
    tabs.push(entry)
  }
  if (tabs.length === 0) return defaultWorkspace()
  const activeId =
    typeof record.activeId === 'string' && tabs.includes(record.activeId)
      ? record.activeId
      : (tabs[0] ?? 'view:pipelines')
  const rightTabId =
    typeof record.rightTabId === 'string' && tabFromId(record.rightTabId) ? record.rightTabId : null
  return rightTabId === null ? { tabs, activeId } : { tabs, activeId, rightTabId }
}

/** Read `mt-workspace`; corrupted JSON, denied storage or garbage → the pipelines floor. */
export function loadWorkspace(storage?: WorkspaceStorage | null): PersistedWorkspace {
  const target = resolveStorage(storage)
  if (!target) return defaultWorkspace()
  try {
    const raw = target.getItem(WORKSPACE_STORAGE_KEY)
    if (!raw) return defaultWorkspace()
    return normalizePersisted(JSON.parse(raw))
  } catch {
    return defaultWorkspace()
  }
}

/** Persist ids only. A storage failure is swallowed: the in-memory workspace keeps working. */
export function saveWorkspace(state: WorkspaceState, storage?: WorkspaceStorage | null): void {
  const target = resolveStorage(storage)
  if (!target) return
  const persisted: PersistedWorkspace = {
    tabs: state.tabs.map((tab) => tab.id),
    activeId: state.activeId,
  }
  if (state.rightTabId) persisted.rightTabId = state.rightTabId
  try {
    target.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(persisted))
  } catch {
    // Private mode / quota: persistence is best-effort, never fatal.
  }
}
