/**
 * Shell chrome persistence (layout.md §10.2, §10.6).
 *
 * The sidebar state lives under `mt-sidebar`, the splitter size under `mt-split`. Every access is
 * wrapped in try/catch: private mode, disabled storage and quota errors must never break the shell.
 */

import type { WorkspaceStorage } from '../workspace/persist'
import { VIEW_TITLES, type ViewName } from '../workspace/routes'

export const SIDEBAR_STORAGE_KEY = 'mt-sidebar'
export const SPLIT_STORAGE_KEY = 'mt-split'
export const GRAPH_VISIBLE_STORAGE_KEY = 'mt-graph-visible'

/** §10.2: the sidebar is a 48 px rail that expands into a 240 px document panel. */
export interface SidebarState {
  collapsed: boolean
  /** Screen whose documents the panel lists. */
  panel: ViewName | null
}

/** §10.6: the editor pane gets 45 % on a cold load. */
export const DEFAULT_SPLIT = 45

/** §10.6: the flow panel is opt-in; its first open uses a compact 60 / 40 split. */
export const DEFAULT_GRAPH_SPLIT = 60

/** §10.6: neither side may shrink below 25 %. */
export const MIN_SPLIT = 25
export const MAX_SPLIT = 100 - MIN_SPLIT

export const DEFAULT_SIDEBAR: SidebarState = { collapsed: false, panel: 'pipelines' }

/** The flow panel is hidden until the user asks for it; the preference survives reloads. */
export const DEFAULT_GRAPH_VISIBLE = false

function resolveStorage(storage?: WorkspaceStorage | null): WorkspaceStorage | null {
  if (storage !== undefined) return storage
  try {
    const global = globalThis as unknown as { localStorage?: WorkspaceStorage }
    return global.localStorage ?? null
  } catch {
    // Accessing `localStorage` itself can throw in private/disabled modes.
    return null
  }
}

function isViewName(value: unknown): value is ViewName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(VIEW_TITLES, value)
}

/** Read `mt-sidebar`; a missing, corrupt or denied value falls back to the expanded panel. */
export function loadSidebar(storage?: WorkspaceStorage | null): SidebarState {
  const target = resolveStorage(storage)
  if (!target) return DEFAULT_SIDEBAR
  try {
    const raw = target.getItem(SIDEBAR_STORAGE_KEY)
    if (!raw) return DEFAULT_SIDEBAR
    const parsed = JSON.parse(raw) as { collapsed?: unknown; panel?: unknown }
    return {
      collapsed:
        typeof parsed.collapsed === 'boolean' ? parsed.collapsed : DEFAULT_SIDEBAR.collapsed,
      panel: isViewName(parsed.panel) ? parsed.panel : DEFAULT_SIDEBAR.panel,
    }
  } catch {
    return DEFAULT_SIDEBAR
  }
}

/** Persist the sidebar state; a storage failure is swallowed (best-effort). */
export function saveSidebar(state: SidebarState, storage?: WorkspaceStorage | null): void {
  const target = resolveStorage(storage)
  if (!target) return
  try {
    target.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Private mode / quota: persistence is best-effort, never fatal.
  }
}

/** Read `mt-split`; `null` means "use the default split". */
export function loadSplit(storage?: WorkspaceStorage | null): number | null {
  const target = resolveStorage(storage)
  if (!target) return null
  try {
    const raw = target.getItem(SPLIT_STORAGE_KEY)
    if (!raw) return null
    const value = Number.parseFloat(raw)
    if (!Number.isFinite(value)) return null
    return clampSplit(value)
  } catch {
    return null
  }
}

/** Persist the editor-pane share; a storage failure is swallowed (best-effort). */
export function saveSplit(size: number, storage?: WorkspaceStorage | null): void {
  const target = resolveStorage(storage)
  if (!target) return
  try {
    target.setItem(SPLIT_STORAGE_KEY, String(clampSplit(size)))
  } catch {
    // Private mode / quota: persistence is best-effort, never fatal.
  }
}

/** Keep the editor pane between 25 % and 75 % so the graph pane keeps its minimum too. */
export function clampSplit(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_SPLIT
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, size))
}

/** Read `mt-graph-visible`; a missing, corrupt or denied value means "hidden". */
export function loadGraphVisible(storage?: WorkspaceStorage | null): boolean {
  const target = resolveStorage(storage)
  if (!target) return DEFAULT_GRAPH_VISIBLE
  try {
    return target.getItem(GRAPH_VISIBLE_STORAGE_KEY) === 'true'
  } catch {
    return DEFAULT_GRAPH_VISIBLE
  }
}

/** Persist the flow-panel visibility; a storage failure is swallowed (best-effort). */
export function saveGraphVisible(visible: boolean, storage?: WorkspaceStorage | null): void {
  const target = resolveStorage(storage)
  if (!target) return
  try {
    target.setItem(GRAPH_VISIBLE_STORAGE_KEY, String(visible))
  } catch {
    // Private mode / quota: persistence is best-effort, never fatal.
  }
}
