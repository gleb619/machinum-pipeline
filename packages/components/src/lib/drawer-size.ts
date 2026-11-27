/**
 * Drawer width modes (`sm` / `md` / `xl`) shared by every right-hand drawer.
 *
 * The chosen size is a per-drawer UI preference. It is persisted in
 * `settings.ui.drawerSizes[<kind>]` through the provided settings store; without a provider the
 * composable falls back to the legacy `localStorage['mt-drawer-size:<kind>']` key. Storage access
 * is guarded because the components bundle also renders in non-browser hosts (SSR / VS Code
 * webview bootstrap) and private-mode browsers can throw on `localStorage`.
 *
 * `xl` is genuinely half the viewport on wide screens (`w-1/2`); the min/max bounds only kick in
 * on narrow viewports so the drawer never covers the whole app.
 */

import { type ComputedRef, type Ref, computed, ref } from 'vue'
import { type DrawerSize, isDrawerSizeValue } from './ui-settings'
import { useUiSettingsStore } from './ui-settings-context'

export type { DrawerSize } from './ui-settings'

/** Cycle order used by the header toggle. */
export const DRAWER_SIZE_ORDER: readonly DrawerSize[] = ['sm', 'md', 'xl']

/**
 * Width classes for each mode. `max-w-[94vw]` is repeated so a drawer never exceeds the viewport;
 * `xl` adds a floor so the half-screen width stays usable on mid-size windows.
 */
export const DRAWER_WIDTH_CLASS: Readonly<Record<DrawerSize, string>> = Object.freeze({
  sm: 'w-[360px] max-w-[94vw]',
  md: 'w-[480px] max-w-[94vw]',
  xl: 'w-1/2 min-w-[560px] max-w-[94vw]',
})

/** Short labels rendered inside the header toggle. */
export const DRAWER_SIZE_LABELS: Readonly<Record<DrawerSize, string>> = Object.freeze({
  sm: 'S',
  md: 'M',
  xl: 'XL',
})

const STORAGE_PREFIX = 'mt-drawer-size:'

/** Re-exported from the settings schema so there is one source of truth for the union. */
export const isDrawerSize = isDrawerSizeValue

/** `sm → md → xl → sm`: the next mode in {@link DRAWER_SIZE_ORDER}. */
export function nextDrawerSize(size: DrawerSize): DrawerSize {
  const index = DRAWER_SIZE_ORDER.indexOf(size)
  return DRAWER_SIZE_ORDER[(index + 1) % DRAWER_SIZE_ORDER.length] ?? 'md'
}

export function drawerSizeLabel(size: DrawerSize): string {
  return DRAWER_SIZE_LABELS[size]
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readDrawerSize(kind: string, fallback: DrawerSize = 'md'): DrawerSize {
  try {
    const value = storage()?.getItem(`${STORAGE_PREFIX}${kind}`)
    return isDrawerSize(value) ? value : fallback
  } catch {
    return fallback
  }
}

export function writeDrawerSize(kind: string, size: DrawerSize): void {
  try {
    storage()?.setItem(`${STORAGE_PREFIX}${kind}`, size)
  } catch {
    // Storage can be unavailable (private mode, quota, non-browser host): keep the in-memory size.
  }
}

export interface DrawerSizeApi {
  /** Current mode (reactive). */
  size: Ref<DrawerSize>
  /** Tailwind classes for the drawer container. */
  widthClass: ComputedRef<string>
  /** Short label for the toggle (`S` / `M` / `XL`). */
  label: ComputedRef<string>
  /** Advance one step and persist the result; returns the new size. */
  cycle: () => DrawerSize
  /** Jump to a specific mode and persist it. */
  setSize: (next: DrawerSize) => void
}

/**
 * Per-drawer size state. `kind` is the persistence namespace (`history`, `agent-chat`, ...).
 * Returns plain refs/computed values, so templates auto-unwrap them.
 */
export function useDrawerSize(kind: string, fallback: DrawerSize = 'md'): DrawerSizeApi {
  const store = useUiSettingsStore()
  const local = ref<DrawerSize>(readDrawerSize(kind, fallback))

  const size = computed<DrawerSize>(() => {
    if (store) {
      const candidate = store.settings.drawerSizes[kind]
      return isDrawerSize(candidate) ? candidate : readDrawerSize(kind, fallback)
    }
    return local.value
  })
  const widthClass = computed(() => DRAWER_WIDTH_CLASS[size.value])
  const label = computed(() => drawerSizeLabel(size.value))

  function setSize(next: DrawerSize): void {
    if (store) {
      // Deep-merged: one drawer never drops another drawer's width.
      store.set({ drawerSizes: { [kind]: next } })
      return
    }
    local.value = next
    writeDrawerSize(kind, next)
  }

  function cycle(): DrawerSize {
    const next = nextDrawerSize(size.value)
    setSize(next)
    return next
  }

  return { size, widthClass, label, cycle, setSize }
}
