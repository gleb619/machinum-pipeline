/**
 * Tab selection for scrape/upload.
 *
 * The extension must never target its own UI: when the popup is opened as a tab
 * (`chrome-extension://…/popup.html`) it *is* the active tab of the window, so a plain
 * `{ active: true, currentWindow: true }` query makes scrape read the popup's own DOM.
 */

/** The parts of `chrome.tabs.Tab` the resolver needs. */
export interface TabLike {
  active?: boolean
  url?: string
  lastAccessed?: number
}

/** A tab the extension can read or write: a web page, not a browser or extension UI tab. */
export function isWebTab(tab: TabLike): boolean {
  const url = tab.url ?? ''
  return url.startsWith('http://') || url.startsWith('https://')
}

/** The active web tab, else the most recently used web tab, else `undefined`. */
export function resolveTargetTab<T extends TabLike>(tabs: T[]): T | undefined {
  const candidates = tabs.filter(isWebTab)
  if (candidates.length === 0) return undefined
  const active = candidates.find((tab) => tab.active)
  if (active) return active
  return candidates.reduce((best, tab) =>
    (tab.lastAccessed ?? 0) > (best.lastAccessed ?? 0) ? tab : best,
  )
}

/**
 * Resolve the tab to drive: a web tab of the current window first, then any window —
 * a service worker has no window of its own, so `currentWindow` may yield nothing.
 * `query` is injected (usually `chrome.tabs.query`) to keep this unit-testable.
 */
export async function findTargetTab<T extends TabLike>(
  query: (info: Record<string, unknown>) => Promise<T[]>,
): Promise<T | undefined> {
  return resolveTargetTab(await query({ currentWindow: true })) ?? resolveTargetTab(await query({}))
}
