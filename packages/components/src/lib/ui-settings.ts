/**
 * Durable UI settings (layout.md §10.2, §10.6).
 *
 * One document for every shell preference:
 * `localStorage['mt-ui-settings']` is the immediate cache, `.mt/ui-settings.json` (gitignored) the
 * durable copy; `mt.json -> settings.ui` is a read-only base. Precedence is local > durable > base
 * > built-in. Writes land in local storage first and reach the server through a debounced
 * `PUT /api/ui/settings`.
 */

import { reactive } from 'vue'
import { type LegacyUiStorage, takeLegacyUiSettings } from '../shell/persist'
import { VIEW_TITLES, type ViewName } from '../workspace/routes'

export type UiMode = 'editor' | 'split' | 'flow'

/**
 * Rendering mode for a value viewer (exchanges, tool runs). `diff` is the default because the
 * question behind these panels is almost always "what changed?"; `pretty` is the merged tree
 * view; `raw` is pretty-printed JSON.
 */
export type ViewMode = 'pretty' | 'diff' | 'raw'

export const VIEW_MODES: readonly ViewMode[] = ['pretty', 'diff', 'raw']

export function isViewMode(value: unknown): value is ViewMode {
  return typeof value === 'string' && (VIEW_MODES as readonly string[]).includes(value)
}

/** Drawer width mode (`sm` / `md` / `xl`), shared by every right-hand drawer. */
export type DrawerSize = 'sm' | 'md' | 'xl'

export const DRAWER_SIZES: readonly DrawerSize[] = ['sm', 'md', 'xl']

export function isDrawerSizeValue(value: unknown): value is DrawerSize {
  return typeof value === 'string' && (DRAWER_SIZES as readonly string[]).includes(value)
}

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

/** Explorer tree persistence (`settings.ui.sidebar.explorer`): expanded directory paths. */
export interface UiExplorerState {
  expanded: string[]
}

export interface UiSidebar {
  collapsed: boolean
  /** Fallback panel body, used only while no active route screen fills the panel (tool tabs, stale doc ids). */
  panel: ViewName | null
  explorer: UiExplorerState
}

/** Editor preferences; unknown keys round-trip so newer shells do not lose them. */
export interface UiEditorSettings {
  autosave: AutosaveMode
  [key: string]: unknown
}

/** Memory / tab-retention policy; all three fields are clamped by the normalizer. */
export interface UiMemorySettings {
  /** Number of tabs kept alive in the `KeepAlive` caches (1-20). */
  keepAliveTabs: number
  /** Maximum simultaneously open document/run tabs (0 = unlimited, max 100). */
  maxOpenTabs: number
  /** Pause timers, polling and SSE while a tab is hidden. */
  pauseBackground: boolean
}

/**
 * Durable shell document. `views` / `drawerSizes` / `memory` are optional in the *type* so older
 * hand-built fixtures stay valid; {@link normalizeUiSettings} always materializes them, which is
 * why the store exposes {@link NormalizedUiSettings}.
 */
export interface UiSettings {
  mode: UiMode
  split: number
  sidebar: UiSidebar
  editor: UiEditorSettings
  /** Per-surface viewer mode, e.g. `{ 'run-detail-debug': 'diff' }`. */
  views?: Record<string, ViewMode>
  /** Per-drawer width, e.g. `{ history: 'xl' }`. */
  drawerSizes?: Record<string, DrawerSize>
  memory?: UiMemorySettings
  /** Flow policy overrides (T407): `{ global, nodes: { [nodeId]: ... } }`. */
  policies: Record<string, unknown>
}

/** A document after {@link normalizeUiSettings}: every optional block is present. */
export interface NormalizedUiSettings extends UiSettings {
  views: Record<string, ViewMode>
  drawerSizes: Record<string, DrawerSize>
  memory: UiMemorySettings
}

export interface UiSettingsPatch {
  mode?: UiMode
  split?: number
  sidebar?: Partial<UiSidebar>
  editor?: Record<string, unknown>
  /** Deep-merged: one surface keeps every other surface's mode. */
  views?: Record<string, ViewMode>
  /** Deep-merged: one drawer keeps every other drawer's width. */
  drawerSizes?: Record<string, DrawerSize>
  memory?: Partial<UiMemorySettings>
  policies?: Record<string, unknown>
}

/** Compact 60 / 40 splitter out of the box; the editor-only mode still occupies the full width. */
export const DEFAULT_SPLIT = 60
export const MIN_SPLIT = 25
export const MAX_SPLIT = 75

export const MEMORY_LIMITS = Object.freeze({
  keepAliveTabs: Object.freeze({ min: 1, max: 20, fallback: 5 }),
  maxOpenTabs: Object.freeze({ min: 0, max: 100, fallback: 20 }),
})

export const MEMORY_DEFAULTS: Readonly<UiMemorySettings> = Object.freeze({
  keepAliveTabs: MEMORY_LIMITS.keepAliveTabs.fallback,
  maxOpenTabs: MEMORY_LIMITS.maxOpenTabs.fallback,
  pauseBackground: true,
})

export const UI_DEFAULTS: Readonly<NormalizedUiSettings> = Object.freeze({
  mode: 'editor',
  split: DEFAULT_SPLIT,
  sidebar: Object.freeze({
    collapsed: false,
    panel: 'pipelines' as const,
    explorer: { expanded: [] as string[] },
  }),
  editor: Object.freeze({ autosave: 'manual' as AutosaveMode }),
  views: Object.freeze({}),
  drawerSizes: Object.freeze({}),
  memory: MEMORY_DEFAULTS,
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

/** `1..20`; non-finite input falls back to the default instead of throwing. */
export function clampKeepAliveTabs(value: number): number {
  const { min, max, fallback } = MEMORY_LIMITS.keepAliveTabs
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

/** `0..100`; `0` means unlimited. Non-finite input falls back to the default. */
export function clampMaxOpenTabs(value: number): number {
  const { min, max, fallback } = MEMORY_LIMITS.maxOpenTabs
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function cloneUi(source: UiSettings): NormalizedUiSettings {
  return {
    mode: source.mode,
    split: source.split,
    sidebar: { ...source.sidebar, explorer: { expanded: [...source.sidebar.explorer.expanded] } },
    editor: { ...source.editor },
    views: { ...(source.views ?? {}) },
    drawerSizes: { ...(source.drawerSizes ?? {}) },
    memory: { ...MEMORY_DEFAULTS, ...(source.memory ?? {}) },
    policies: { ...source.policies },
  }
}

function isSurfaceKey(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/** Merge a mode map over the fallback; unknown modes are dropped, known fallbacks survive. */
function applyViews(value: unknown, fallback: Record<string, ViewMode>): Record<string, ViewMode> {
  const out: Record<string, ViewMode> = { ...fallback }
  if (!isPlainObject(value)) return out
  for (const [surface, mode] of Object.entries(value)) {
    if (isSurfaceKey(surface) && isViewMode(mode)) out[surface] = mode
  }
  return out
}

function applyDrawerSizes(
  value: unknown,
  fallback: Record<string, DrawerSize>,
): Record<string, DrawerSize> {
  const out: Record<string, DrawerSize> = { ...fallback }
  if (!isPlainObject(value)) return out
  for (const [kind, size] of Object.entries(value)) {
    if (isSurfaceKey(kind) && isDrawerSizeValue(size)) out[kind] = size
  }
  return out
}

function applyMemory(value: unknown, fallback: UiMemorySettings): UiMemorySettings {
  const candidate = isPlainObject(value) ? value : {}
  return {
    keepAliveTabs:
      typeof candidate.keepAliveTabs === 'number'
        ? clampKeepAliveTabs(candidate.keepAliveTabs)
        : fallback.keepAliveTabs,
    maxOpenTabs:
      typeof candidate.maxOpenTabs === 'number'
        ? clampMaxOpenTabs(candidate.maxOpenTabs)
        : fallback.maxOpenTabs,
    pauseBackground:
      typeof candidate.pauseBackground === 'boolean'
        ? candidate.pauseBackground
        : fallback.pauseBackground,
  }
}

/** Explorer persistence cap, mirrored by `server/routes/api/ui/settings.ts`. */
const MAX_EXPLORER_EXPANDED = 200

function applyExplorer(value: unknown, fallback: UiExplorerState): UiExplorerState {
  if (!isPlainObject(value) || !Array.isArray(value.expanded)) {
    return { expanded: [...fallback.expanded] }
  }
  const expanded = value.expanded.filter(
    (entry): entry is string => typeof entry === 'string' && entry.length > 0,
  )
  return { expanded: expanded.slice(0, MAX_EXPLORER_EXPANDED) }
}

function applyEditor(value: unknown, fallback: UiEditorSettings): UiEditorSettings {
  const candidate = isPlainObject(value) ? value : {}
  return {
    ...fallback,
    ...candidate,
    autosave: isAutosaveMode(candidate.autosave) ? candidate.autosave : fallback.autosave,
  }
}

function applyUi(value: unknown, fallback: NormalizedUiSettings): NormalizedUiSettings {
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
    explorer: applyExplorer(sidebarValue?.explorer, fallback.sidebar.explorer),
  }

  return {
    mode: isMode(value.mode) ? value.mode : fallback.mode,
    split: typeof value.split === 'number' ? clampSplit(value.split) : fallback.split,
    sidebar,
    editor: applyEditor(value.editor, fallback.editor),
    views: applyViews(value.views, fallback.views),
    drawerSizes: applyDrawerSizes(value.drawerSizes, fallback.drawerSizes),
    memory: applyMemory(value.memory, fallback.memory),
    policies: isPlainObject(value.policies) ? value.policies : fallback.policies,
  }
}

/** Coerce any payload into the full schema; `base` supplies fields the payload omits. */
export function normalizeUiSettings(
  value: unknown,
  base: unknown = UI_DEFAULTS,
): NormalizedUiSettings {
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
  settings: NormalizedUiSettings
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
  settings: NormalizedUiSettings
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

const TOP_LEVEL_KEYS = [
  'mode',
  'split',
  'sidebar',
  'editor',
  'views',
  'drawerSizes',
  'memory',
  'policies',
] as const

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
  const settings = reactive<NormalizedUiSettings>(loaded.settings)
  const touched = new Set<(typeof TOP_LEVEL_KEYS)[number]>()
  let local = loaded.local
  let hydrated = false
  let pending = false
  let sending = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function apply(next: NormalizedUiSettings): void {
    settings.mode = next.mode
    settings.split = next.split
    settings.sidebar.collapsed = next.sidebar.collapsed
    settings.sidebar.panel = next.sidebar.panel
    settings.sidebar.explorer.expanded = next.sidebar.explorer.expanded
    for (const key of Object.keys(settings.editor)) delete settings.editor[key]
    Object.assign(settings.editor, next.editor)
    for (const key of Object.keys(settings.views)) delete settings.views[key]
    Object.assign(settings.views, next.views)
    for (const key of Object.keys(settings.drawerSizes)) delete settings.drawerSizes[key]
    Object.assign(settings.drawerSizes, next.drawerSizes)
    settings.memory.keepAliveTabs = next.memory.keepAliveTabs
    settings.memory.maxOpenTabs = next.memory.maxOpenTabs
    settings.memory.pauseBackground = next.memory.pauseBackground
    for (const key of Object.keys(settings.policies)) delete settings.policies[key]
    Object.assign(settings.policies, next.policies)
  }

  function snapshot(): NormalizedUiSettings {
    return {
      mode: settings.mode,
      split: settings.split,
      sidebar: {
        ...settings.sidebar,
        explorer: { expanded: [...settings.sidebar.explorer.expanded] },
      },
      editor: { ...settings.editor },
      views: { ...settings.views },
      drawerSizes: { ...settings.drawerSizes },
      memory: { ...settings.memory },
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
    if (touched.has('views')) patch.views = { ...current.views }
    if (touched.has('drawerSizes')) patch.drawerSizes = { ...current.drawerSizes }
    if (touched.has('memory')) patch.memory = { ...current.memory }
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
