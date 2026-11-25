/**
 * Legacy shell storage keys (layout.md §10.2, §10.6).
 *
 * `mt-ui-settings` is the single settings document now. These three keys predate it; the
 * migration in `lib/ui-settings.ts` reads them once and removes them, so no shell code should
 * write them again.
 */

import type { WorkspaceStorage } from '../workspace/persist'

export const SIDEBAR_STORAGE_KEY = 'mt-sidebar'
export const SPLIT_STORAGE_KEY = 'mt-split'
export const GRAPH_VISIBLE_STORAGE_KEY = 'mt-graph-visible'

export const LEGACY_UI_STORAGE_KEYS = [
  SIDEBAR_STORAGE_KEY,
  SPLIT_STORAGE_KEY,
  GRAPH_VISIBLE_STORAGE_KEY,
] as const

/** Storage that can also forget a key; browsers always can, the test doubles only sometimes. */
export interface LegacyUiStorage extends WorkspaceStorage {
  removeItem?(key: string): void
}

/** Raw old-key payload before it is translated into the `ui` settings document. */
export interface LegacyUiValues {
  sidebar?: { collapsed?: unknown; panel?: unknown }
  split?: unknown
  graphVisible?: boolean
}

function resolveStorage(storage?: LegacyUiStorage | null): LegacyUiStorage | null {
  if (storage !== undefined) return storage
  try {
    const global = globalThis as unknown as { localStorage?: LegacyUiStorage }
    return global.localStorage ?? null
  } catch {
    // Accessing `localStorage` itself can throw in private/disabled modes.
    return null
  }
}

function read(target: LegacyUiStorage, key: string): string | null {
  try {
    return target.getItem(key)
  } catch {
    return null
  }
}

function forget(target: LegacyUiStorage, key: string): void {
  try {
    target.removeItem?.(key)
  } catch {
    // Private mode / denied storage: the old key simply stays behind, never fatal.
  }
}

/**
 * Read the pre-`mt-ui-settings` values and remove all three keys.
 *
 * `null` means "no legacy payload at all", so the caller keeps the built-in defaults. The first
 * successful migration owns the values: later boots see only `mt-ui-settings`.
 */
export function takeLegacyUiSettings(storage?: LegacyUiStorage | null): LegacyUiValues | null {
  const target = resolveStorage(storage)
  if (!target) return null

  const sidebarRaw = read(target, SIDEBAR_STORAGE_KEY)
  const splitRaw = read(target, SPLIT_STORAGE_KEY)
  const graphRaw = read(target, GRAPH_VISIBLE_STORAGE_KEY)
  forget(target, SIDEBAR_STORAGE_KEY)
  forget(target, SPLIT_STORAGE_KEY)
  forget(target, GRAPH_VISIBLE_STORAGE_KEY)

  if (sidebarRaw === null && splitRaw === null && graphRaw === null) return null

  const legacy: LegacyUiValues = {}
  if (sidebarRaw !== null) {
    try {
      const parsed: unknown = JSON.parse(sidebarRaw)
      if (parsed && typeof parsed === 'object') {
        legacy.sidebar = parsed as { collapsed?: unknown; panel?: unknown }
      }
    } catch {
      // Corrupt sidebar JSON is dropped, like any other bad setting.
    }
  }
  if (splitRaw !== null) legacy.split = Number.parseFloat(splitRaw)
  if (graphRaw !== null) legacy.graphVisible = graphRaw === 'true'
  return legacy
}
