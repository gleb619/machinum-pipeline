/**
 * Last-known-good cache for the shell's lists (T401).
 *
 * `localStorage` so an offline reload still renders pipelines/runs instead of a blank screen.
 * Entries carry the write time, which the offline banner shows as the stale timestamp. All
 * access is best-effort: private mode or a corrupt entry behaves like an empty cache.
 */

const PREFIX = 'mt-list-cache:'

export interface CachedList<T> {
  /** ISO timestamp of the write. */
  at: string
  data: T
}

export function readListCache<T>(key: string): CachedList<T> | null {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as { at?: unknown; data?: unknown }
    if (typeof parsed.at !== 'string' || !('data' in parsed)) return null
    return { at: parsed.at, data: parsed.data as T }
  } catch {
    return null
  }
}

export function writeListCache<T>(key: string, data: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ at: new Date().toISOString(), data }))
  } catch {
    // Private mode / quota: the in-memory lists still work for this session.
  }
}
