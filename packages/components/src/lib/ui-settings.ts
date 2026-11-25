/**
 * Durable UI settings (layout.md §10.2, §10.6).
 *
 * One document for every shell preference:
 * `localStorage['mt-ui-settings']` is the immediate cache, `mt.json -> settings.ui` the durable
 * copy. Precedence is local > server > built-in. Writes land in local storage first and reach the
 * server through a debounced `PUT /api/ui/settings`.
 */

import { reactive } from 'vue'
import { type LegacyUiStorage, takeLegacyUiSettings } from '../shell/persist'
import { VIEW_TITLES, type ViewName } from '../workspace/routes'

export type UiMode = 'editor' | 'split' | 'flow'

/**
 * When the editor writes a dirty buffer to disk (`settings.ui.editor.autosave`).
 *
 * `manual` is the default: only an explicit Save (button, footer or `Ctrl/Cmd+S`) writes.
 */
export type AutosaveMode = 'manual' | 'delay-5s' | 'delay-60s' | 'on-blur' | 'on-success-run'

export const AUTOSAVE_MODES: readonly AutosaveMode[] = [
  'manual',
  'delay-5s',
  'delay-60s',
  'on-blur',
  'on-success-run',
]

/** Human labels for the toolbar Save menu. */
export const AUTOSAVE_LABELS: Readonly<Record<AutosaveMode, string>> = {
  manual: 'Manual',
  'delay-5s': '5s delay',
  'delay-60s': '60s delay',
  'on-blur': 'On Blur',
  'on-success-run': 'On Success Run',
}

export interface UiSidebar {
  collapsed: boolean
  panel: ViewName | null
}

/** Editor preferences; unknown keys round-trip so newer shells do not lose them. */
export interface UiEditorSettings {
  autosave: AutosaveMode
  [key: string]: unknown
}

export interface UiSettings {
  mode: UiMode
  split: number
  sidebar: UiSidebar
  editor: UiEditorSettings
  /** Flow policy overrides (T407): `{ global, nodes: { [nodeId]: ... } }`. */
  policies: Record<string, unknown>
}

export interface UiSettingsPatch {
  mode?: UiMode
  split?: number
  sidebar?: Partial<UiSidebar>
  editor?: Record<string, unknown>
  policies?: Record<string, unknown>
}

/** Compact 60 / 40 splitter out of the box; the editor-only mode still occupies the full width. */
export const DEFAULT_SPLIT = 60
export const MIN_SPLIT = 25
export const MAX_SPLIT = 75

export const UI_DEFAULTS: Readonly<UiSettings> = Object.freeze({
  mode: 'editor',
  split: DEFAULT_SPLIT,
  sidebar: Object.freeze({ collapsed: false, panel: 'pipelines' as const }),
  editor: Object.freeze({ autosave: 'manual' as AutosaveMode }),
  policies: Object.freeze({}),
})

export const UI_SETTINGS_STORAGE_KEY = 'mt-ui-settings'
export const UI_SETTINGS_ENDPOINT = '/api/ui/settings'

export interface UiStorage extends LegacyUiStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>

const MODES: readonly UiMode[] = ['editor', 'split', 'flow']

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isViewName(value: unknown): value is ViewName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(VIEW_TITLES, value)
}

function isMode(value: unknown): value is UiMode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value)
}

export function isAutosaveMode(value: unknown): value is AutosaveMode {
  return typeof value === 'string' && (AUTOSAVE_MODES as readonly string[]).includes(value)
}

export function clampSplit(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_SPLIT
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, size))
}

function cloneUi(source: UiSettings): UiSettings {
  return {
    mode: source.mode,
    split: source.split,
    sidebar: { ...source.sidebar },
    editor: { ...source.editor },
    policies: { ...source.policies },
  }
}

function applyEditor(value: unknown, fallback: UiEditorSettings): UiEditorSettings {
  const candidate = isPlainObject(value) ? value : {}
  return {
    ...fallback,
    ...candidate,
    autosave: isAutosaveMode(candidate.autosave) ? candidate.autosave : fallback.autosave,
  }
}

function applyUi(value: unknown, fallback: UiSettings): UiSettings {
  if (!isPlainObject(value)) return cloneUi(fallback)

  const sidebarValue = isPlainObject(value.sidebar) ? value.sidebar : undefined
  const sidebar: UiSidebar = {
    collapsed:
      typeof sidebarValue?.collapsed === 'boolean'
        ? sidebarValue.collapsed
        : fallback.sidebar.collapsed,
    panel:
      sidebarValue?.panel === null
        ? null
        : isViewName(sidebarValue?.panel)
          ? sidebarValue.panel
          : fallback.sidebar.panel,
  }

  return {
    mode: isMode(value.mode) ? value.mode : fallback.mode,
    split: typeof value.split === 'number' ? clampSplit(value.split) : fallback.split,
    sidebar,
    editor: applyEditor(value.editor, fallback.editor),
    policies: isPlainObject(value.policies) ? value.policies : fallback.policies,
  }
}

/** Coerce any payload into the full schema; `base` supplies fields the payload omits. */
export function normalizeUiSettings(value: unknown, base: unknown = UI_DEFAULTS): UiSettings {
  const fallback = isPlainObject(base) ? applyUi(base, cloneUi(UI_DEFAULTS)) : cloneUi(UI_DEFAULTS)
  return applyUi(value, fallback)
}

function isUiStorage(value: unknown): value is UiStorage {
  return (
    isPlainObject(value) &&
    typeof value.getItem === 'function' &&
    typeof value.setItem === 'function'
  )
}

function resolveStorage(storage?: UiStorage | null): UiStorage | null {
  if (storage !== undefined) return storage
  try {
    const global = globalThis as unknown as { localStorage?: unknown }
    return isUiStorage(global.localStorage) ? global.localStorage : null
  } catch {
    return null
  }
}

function legacyToUi(legacy: {
  sidebar?: { collapsed?: unknown; panel?: unknown }
  split?: unknown
  graphVisible?: boolean
}): Record<string, unknown> {
  const ui: Record<string, unknown> = {}
  if (legacy.graphVisible !== undefined) ui.mode = legacy.graphVisible ? 'split' : 'editor'
  if (typeof legacy.split === 'number' && Number.isFinite(legacy.split)) {
    ui.split = clampSplit(legacy.split)
  }
  if (legacy.sidebar) {
    ui.sidebar = {
      ...(typeof legacy.sidebar.collapsed === 'boolean'
        ? { collapsed: legacy.sidebar.collapsed }
        : {}),
      ...(isViewName(legacy.sidebar.panel) ? { panel: legacy.sidebar.panel } : {}),
    }
  }
  return ui
}

export interface LoadedUiSettings {
  settings: UiSettings
  /** The parsed local payload, or `undefined` when this is a first boot. */
  local: unknown
}

/**
 * Boot state: `mt-ui-settings` if present, else a one-time migration from the three old keys.
 * A corrupt document is ignored (defaults win) rather than breaking the shell.
 */
export function loadUiSettings(storage?: UiStorage | null): LoadedUiSettings {
  const target = resolveStorage(storage)
  let local: unknown
  let found = false

  try {
    const raw = target?.getItem(UI_SETTINGS_STORAGE_KEY) ?? null
    if (raw !== null) {
      local = JSON.parse(raw)
      found = true
    }
  } catch {
    found = false
  }

  if (!found) {
    const legacy = takeLegacyUiSettings(target)
    if (legacy) {
      local = legacyToUi(legacy)
      found = true
      try {
        target?.setItem(UI_SETTINGS_STORAGE_KEY, JSON.stringify(local))
      } catch {
        // Best effort; the in-memory settings still work for this session.
      }
    }
  } else {
    // A migrated document already exists; drop stale old keys left by an older tab.
    takeLegacyUiSettings(target)
  }

  return { settings: normalizeUiSettings(found ? local : undefined), local }
}

export interface UiSettingsStore {
  /** Reactive settings object; mutate only through {@link UiSettingsStore.set}. */
  settings: UiSettings
  set(patch: UiSettingsPatch): void
  hydrate(): Promise<void>
  flush(): Promise<void>
  dispose(): void
}

export interface UiSettingsStoreOptions {
  storage?: UiStorage | null
  fetchImpl?: FetchLike
  debounceMs?: number
}

const TOP_LEVEL_KEYS = ['mode', 'split', 'sidebar', 'editor', 'policies'] as const

/**
 * One store per shell. It owns the reactive object, the local cache and the debounced PUT, so a
 * new preference is one field in `UiSettings`, not another bespoke storage key.
 */
export function createUiSettingsStore(options: UiSettingsStoreOptions = {}): UiSettingsStore {
  const storage = resolveStorage(options.storage)
  const fetchImpl: FetchLike =
    options.fetchImpl ??
    ((input, init) => {
      const global = globalThis as unknown as { fetch?: FetchLike }
      if (!global.fetch) return Promise.reject(new Error('fetch unavailable'))
      return global.fetch(input, init)
    })
  const debounceMs = options.debounceMs ?? 300

  const loaded = loadUiSettings(storage)
  const settings = reactive<UiSettings>(loaded.settings)
  const touched = new Set<(typeof TOP_LEVEL_KEYS)[number]>()
  let local = loaded.local
  let hydrated = false
  let pending = false
  let sending = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function apply(next: UiSettings): void {
    settings.mode = next.mode
    settings.split = next.split
    settings.sidebar.collapsed = next.sidebar.collapsed
    settings.sidebar.panel = next.sidebar.panel
    for (const key of Object.keys(settings.editor)) delete settings.editor[key]
    Object.assign(settings.editor, next.editor)
    for (const key of Object.keys(settings.policies)) delete settings.policies[key]
    Object.assign(settings.policies, next.policies)
  }

  function snapshot(): UiSettings {
    return {
      mode: settings.mode,
      split: settings.split,
      sidebar: { ...settings.sidebar },
      editor: { ...settings.editor },
      policies: { ...settings.policies },
    }
  }

  function persistLocal(): void {
    if (!storage) return
    try {
      storage.setItem(UI_SETTINGS_STORAGE_KEY, JSON.stringify(snapshot()))
    } catch {
      // Private mode / quota: persistence is best-effort, never fatal.
    }
  }

  function schedule(): void {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void flush()
    }, debounceMs)
  }

  function set(patch: UiSettingsPatch): void {
    apply(normalizeUiSettings(patch, snapshot()))
    for (const key of TOP_LEVEL_KEYS) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) touched.add(key)
    }
    local = snapshot()
    persistLocal()
    pending = true
    schedule()
  }

  async function hydrate(): Promise<void> {
    if (hydrated) return
    hydrated = true
    let server: unknown
    try {
      const response = await fetchImpl(UI_SETTINGS_ENDPOINT)
      if (!response.ok) return
      const body: unknown = await response.json()
      if (isPlainObject(body)) server = body.ui
    } catch {
      // Offline / older server: the local cache and built-in defaults are enough.
      return
    }
    if (server === undefined) return

    const fromServer = normalizeUiSettings(undefined, server)
    if (touched.size === 0) {
      apply(normalizeUiSettings(local, fromServer))
      return
    }
    const current = snapshot()
    const patch: UiSettingsPatch = {}
    if (touched.has('mode')) patch.mode = current.mode
    if (touched.has('split')) patch.split = current.split
    if (touched.has('sidebar')) patch.sidebar = { ...current.sidebar }
    if (touched.has('editor')) patch.editor = { ...current.editor }
    if (touched.has('policies')) patch.policies = { ...current.policies }
    apply(normalizeUiSettings(patch, fromServer))
  }

  async function flush(): Promise<void> {
    // Never overlap PUTs: an older request finishing last would overwrite a newer document.
    if (!pending || sending) return
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    pending = false
    sending = true
    try {
      await fetchImpl(UI_SETTINGS_ENDPOINT, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ui: snapshot() }),
      })
    } catch {
      // Keep the local copy; the next change (or reload) retries the durable write.
    } finally {
      sending = false
      // A change made while the request was in flight gets its own debounced write.
      if (pending) schedule()
    }
  }

  function dispose(): void {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    pending = false
  }

  return { settings, set, hydrate, flush, dispose }
}
