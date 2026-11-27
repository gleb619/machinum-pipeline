/**
 * Per-surface viewer mode (`pretty` / `diff` / `raw`).
 *
 * Durable preferences live in `settings.ui.views[<surface>]` through the provided settings store;
 * without a provider the composable falls back to `localStorage['mt-view-mode:<surface>']` so
 * isolated previews and legacy hosts still remember the choice. `diff` is the default.
 */

import { type ComputedRef, computed, ref } from 'vue'
import { VIEW_MODES, type ViewMode, isViewMode } from './ui-settings'
import { useUiSettingsStore } from './ui-settings-context'

export { VIEW_MODES, isViewMode }
export type { ViewMode }

const STORAGE_PREFIX = 'mt-view-mode:'

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function viewModeStorageKey(surface: string): string {
  return `${STORAGE_PREFIX}${surface}`
}

export function readViewMode(surface: string, fallback: ViewMode = 'diff'): ViewMode {
  try {
    const value = storage()?.getItem(viewModeStorageKey(surface))
    return isViewMode(value) ? value : fallback
  } catch {
    return fallback
  }
}

export function writeViewMode(surface: string, mode: ViewMode): void {
  try {
    storage()?.setItem(viewModeStorageKey(surface), mode)
  } catch {
    // Private mode / quota / non-browser host: keep the in-memory mode.
  }
}

export interface ViewModeApi {
  /** Current mode (reactive; follows the settings store when one is provided). */
  mode: ComputedRef<ViewMode>
  /** Persist a new mode (store when provided, localStorage otherwise). */
  setMode: (next: ViewMode) => void
}

/**
 * Viewer mode for one surface (`run-detail-debug`, `tool-run`, ...). The surface is the
 * persistence namespace; unknown persisted values fall back to `defaultMode`.
 */
export function useViewMode(surface: string, defaultMode: ViewMode = 'diff'): ViewModeApi {
  const store = useUiSettingsStore()
  const local = ref<ViewMode>(store ? defaultMode : readViewMode(surface, defaultMode))

  const mode = computed<ViewMode>(() => {
    if (store) {
      const candidate = store.settings.views[surface]
      return isViewMode(candidate) ? candidate : defaultMode
    }
    return local.value
  })

  function setMode(next: ViewMode): void {
    if (!isViewMode(next)) return
    if (store) {
      // Deep-merged: one surface never drops another surface's mode.
      store.set({ views: { [surface]: next } })
      return
    }
    local.value = next
    writeViewMode(surface, next)
  }

  return { mode, setMode }
}
