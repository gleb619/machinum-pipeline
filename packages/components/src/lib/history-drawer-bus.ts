/**
 * In-memory toggle channel between the shell hotkey (`Alt+H`, wired in App) and the
 * `HistoryDrawer`, which mounts deep inside the toolbar. No state, no network — just a Set of
 * callbacks.
 */

type Listener = () => void

const listeners = new Set<Listener>()

/** Subscribe to toggle requests; returns the unsubscribe function. */
export function onHistoryDrawerToggle(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Ask every mounted history drawer to toggle. */
export function toggleHistoryDrawer(): void {
  for (const listener of listeners) listener()
}
