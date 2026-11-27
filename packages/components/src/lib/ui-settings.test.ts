import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SPLIT,
  UI_DEFAULTS,
  UI_SETTINGS_ENDPOINT,
  UI_SETTINGS_STORAGE_KEY,
  clampKeepAliveTabs,
  clampMaxOpenTabs,
  clampSplit,
  createUiSettingsStore,
  loadUiSettings,
  normalizeUiSettings,
} from './ui-settings'

interface MemoryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  has(key: string): boolean
  dump(): Map<string, string>
}

function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key: string) => map.delete(key),
    has: (key) => map.has(key),
    dump: () => map,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('normalizeUiSettings', () => {
  it('fills every missing field from the defaults', () => {
    expect(normalizeUiSettings(undefined)).toEqual(UI_DEFAULTS)
    expect(normalizeUiSettings({})).toEqual(UI_DEFAULTS)
    expect(normalizeUiSettings(null)).toEqual(UI_DEFAULTS)
    expect(UI_DEFAULTS.mode).toBe('editor')
    expect(UI_DEFAULTS.split).toBe(DEFAULT_SPLIT)
    expect(DEFAULT_SPLIT).toBe(60)
    expect(UI_DEFAULTS.views).toEqual({})
    expect(UI_DEFAULTS.drawerSizes).toEqual({})
    expect(UI_DEFAULTS.memory).toEqual({
      keepAliveTabs: 5,
      maxOpenTabs: 20,
      pauseBackground: true,
    })
  })

  it('keeps a valid document and clamps the splitter', () => {
    expect(
      normalizeUiSettings({
        mode: 'flow',
        split: 90,
        sidebar: { collapsed: true, panel: 'runs' },
        editor: { autosave: 'manual', wordWrap: true },
      }),
    ).toEqual({
      mode: 'flow',
      split: 75,
      sidebar: { collapsed: true, panel: 'runs', explorer: { expanded: [] } },
      editor: { autosave: 'manual', wordWrap: true },
      views: {},
      drawerSizes: {},
      memory: { keepAliveTabs: 5, maxOpenTabs: 20, pauseBackground: true },
      policies: {},
    })
    expect(clampSplit(10)).toBe(25)
    expect(clampSplit(Number.NaN)).toBe(60)
  })

  it('drops unknown modes, panels and non-object editors', () => {
    expect(
      normalizeUiSettings({
        mode: 'diagonal',
        split: 'wide',
        sidebar: { collapsed: 'yes', panel: 'nope' },
        editor: ['nope'],
      }),
    ).toEqual(UI_DEFAULTS)
  })

  it('defaults autosave to manual and accepts every known policy', () => {
    expect(normalizeUiSettings({}).editor.autosave).toBe('manual')
    for (const autosave of [
      'manual',
      'delay-5s',
      'delay-60s',
      'on-blur',
      'on-success-run',
    ] as const) {
      expect(normalizeUiSettings({ editor: { autosave } }).editor.autosave).toBe(autosave)
    }
    expect(normalizeUiSettings({ editor: { autosave: 'always' } }).editor.autosave).toBe('manual')
  })

  it('merges a partial document over an explicit base', () => {
    expect(
      normalizeUiSettings(
        { mode: 'split' },
        { mode: 'flow', split: 35, sidebar: { collapsed: true, panel: 'runs' } },
      ),
    ).toEqual({
      mode: 'split',
      split: 35,
      sidebar: { collapsed: true, panel: 'runs', explorer: { expanded: [] } },
      editor: { autosave: 'manual' },
      views: {},
      drawerSizes: {},
      memory: { keepAliveTabs: 5, maxOpenTabs: 20, pauseBackground: true },
      policies: {},
    })
  })

  it('normalizes viewer modes, drawer sizes and memory with clamps', () => {
    const normalized = normalizeUiSettings({
      views: { 'run-detail-debug': 'raw', tool: 'sideways', '': 'diff' },
      drawerSizes: { history: 'xl', run: 'huge' },
      memory: { keepAliveTabs: 0, maxOpenTabs: 500, pauseBackground: false },
    })

    expect(normalized.views).toEqual({ 'run-detail-debug': 'raw' })
    expect(normalized.drawerSizes).toEqual({ history: 'xl' })
    expect(normalized.memory).toEqual({
      keepAliveTabs: 1,
      maxOpenTabs: 100,
      pauseBackground: false,
    })
    expect(clampKeepAliveTabs(Number.NaN)).toBe(5)
    expect(clampMaxOpenTabs(Number.POSITIVE_INFINITY)).toBe(20)
  })

  it('deep-merges view/drawer records over the base document', () => {
    const base = normalizeUiSettings({
      views: { a: 'pretty', b: 'raw' },
      drawerSizes: { history: 'sm' },
    })
    const merged = normalizeUiSettings({ views: { b: 'diff', c: 'pretty' } }, base)

    expect(merged.views).toEqual({ a: 'pretty', b: 'diff', c: 'pretty' })
    // Untouched records survive a patch that does not mention them.
    expect(normalizeUiSettings({ memory: { keepAliveTabs: 3 } }, merged).drawerSizes).toEqual({
      history: 'sm',
    })
  })

  it('keeps zero maxOpenTabs meaning unlimited', () => {
    expect(normalizeUiSettings({ memory: { maxOpenTabs: 0 } }).memory.maxOpenTabs).toBe(0)
  })

  it('keeps flow policy overrides verbatim and ignores non-objects', () => {
    const policies = {
      global: {
        retry: { strategy: 'exp', max: 2, backoffMs: 100 },
        onError: 'skip-item',
        concurrency: 3,
      },
      nodes: { 'tool-1': { concurrency: 1 } },
    }

    expect(normalizeUiSettings({ policies }).policies).toEqual(policies)
    expect(normalizeUiSettings({ policies: 'nope' }).policies).toEqual({})
    expect(normalizeUiSettings({ policies: ['nope'] }).policies).toEqual({})
  })
})

describe('loadUiSettings', () => {
  it('migrates mt-sidebar, mt-split and mt-graph-visible once, then removes them', () => {
    const storage = memoryStorage({
      'mt-sidebar': JSON.stringify({ collapsed: true, panel: 'runs' }),
      'mt-split': '35',
      'mt-graph-visible': 'true',
    })

    const loaded = loadUiSettings(storage)
    expect(loaded.settings).toEqual({
      mode: 'split',
      split: 35,
      sidebar: { collapsed: true, panel: 'runs', explorer: { expanded: [] } },
      editor: { autosave: 'manual' },
      views: {},
      drawerSizes: {},
      memory: { keepAliveTabs: 5, maxOpenTabs: 20, pauseBackground: true },
      policies: {},
    })
    expect(storage.has('mt-sidebar')).toBe(false)
    expect(storage.has('mt-split')).toBe(false)
    expect(storage.has('mt-graph-visible')).toBe(false)
    // Migration persists the legacy-mapped document; normalize fills the rest on read.
    expect(JSON.parse(storage.getItem(UI_SETTINGS_STORAGE_KEY) ?? '{}')).toEqual({
      mode: 'split',
      split: 35,
      sidebar: { collapsed: true, panel: 'runs' },
    })
  })

  it('maps a hidden legacy flow panel to editor mode', () => {
    const storage = memoryStorage({ 'mt-graph-visible': 'false' })
    expect(loadUiSettings(storage).settings.mode).toBe('editor')
  })

  it('lets the new document win and still removes stale old keys', () => {
    const storage = memoryStorage({
      'mt-graph-visible': 'true',
      [UI_SETTINGS_STORAGE_KEY]: JSON.stringify({ mode: 'editor', split: 30 }),
    })

    const loaded = loadUiSettings(storage)
    expect(loaded.settings.mode).toBe('editor')
    expect(loaded.settings.split).toBe(30)
    expect(storage.has('mt-graph-visible')).toBe(false)
  })

  it('falls back to defaults for corrupt JSON and denied storage', () => {
    const storage = memoryStorage({ [UI_SETTINGS_STORAGE_KEY]: '{ not json' })
    expect(loadUiSettings(storage).settings).toEqual(UI_DEFAULTS)

    const denied = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(loadUiSettings(denied).settings).toEqual(UI_DEFAULTS)
  })
})

describe('createUiSettingsStore', () => {
  it('boots from local storage before the server answers', () => {
    const storage = memoryStorage({
      [UI_SETTINGS_STORAGE_KEY]: JSON.stringify({ mode: 'flow', split: 40 }),
    })
    const store = createUiSettingsStore({ storage })
    expect(store.settings.mode).toBe('flow')
    expect(store.settings.split).toBe(40)
    store.dispose()
  })

  it('fills missing fields from GET /api/ui/settings, keeping local values on top', async () => {
    const storage = memoryStorage({
      [UI_SETTINGS_STORAGE_KEY]: JSON.stringify({ mode: 'split' }),
    })
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ui: { mode: 'flow', split: 30, sidebar: { collapsed: true, panel: 'runs' } },
      }),
    })
    const store = createUiSettingsStore({ storage, fetchImpl })

    await store.hydrate()

    expect(fetchImpl).toHaveBeenCalledWith(UI_SETTINGS_ENDPOINT)
    expect(store.settings).toEqual({
      mode: 'split',
      split: 30,
      sidebar: { collapsed: true, panel: 'runs', explorer: { expanded: [] } },
      editor: { autosave: 'manual' },
      views: {},
      drawerSizes: {},
      memory: { keepAliveTabs: 5, maxOpenTabs: 20, pauseBackground: true },
      policies: {},
    })
    store.dispose()
  })

  it('uses the server document when there is no local copy', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ui: { mode: 'flow', split: 55 } }),
    })
    const store = createUiSettingsStore({
      storage: memoryStorage(),
      fetchImpl,
    })

    await store.hydrate()

    expect(store.settings.mode).toBe('flow')
    expect(store.settings.split).toBe(55)
    store.dispose()
  })

  it('does not let a slow GET clobber a change made meanwhile', async () => {
    let resolve: (value: { ok: boolean; json(): Promise<unknown> }) => void = () => {}
    const pending = new Promise<{ ok: boolean; json(): Promise<unknown> }>((done) => {
      resolve = done
    })
    const store = createUiSettingsStore({
      storage: memoryStorage(),
      fetchImpl: vi.fn().mockReturnValue(pending),
    })

    const hydration = store.hydrate()
    store.set({ mode: 'flow' })
    resolve({
      ok: true,
      json: async () => ({ ui: { mode: 'editor', split: 30, sidebar: { collapsed: true } } }),
    })
    await hydration

    expect(store.settings.mode).toBe('flow')
    expect(store.settings.split).toBe(30)
    expect(store.settings.sidebar.collapsed).toBe(true)
    store.dispose()
  })

  it('writes local storage immediately and PUTs after the debounce', async () => {
    vi.useFakeTimers()
    const storage = memoryStorage()
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    const store = createUiSettingsStore({ storage, fetchImpl, debounceMs: 300 })

    store.set({ mode: 'split', split: 35 })
    expect(JSON.parse(storage.getItem(UI_SETTINGS_STORAGE_KEY) ?? '{}')).toEqual({
      mode: 'split',
      split: 35,
      sidebar: { collapsed: false, panel: 'pipelines', explorer: { expanded: [] } },
      editor: { autosave: 'manual' },
      views: {},
      drawerSizes: {},
      memory: { keepAliveTabs: 5, maxOpenTabs: 20, pauseBackground: true },
      policies: {},
    })
    expect(fetchImpl).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(299)
    expect(fetchImpl).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as [string, { method: string; body: string }]
    expect(url).toBe(UI_SETTINGS_ENDPOINT)
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({
      ui: {
        mode: 'split',
        split: 35,
        sidebar: { collapsed: false, panel: 'pipelines', explorer: { expanded: [] } },
        editor: { autosave: 'manual' },
        views: {},
        drawerSizes: {},
        memory: { keepAliveTabs: 5, maxOpenTabs: 20, pauseBackground: true },
        policies: {},
      },
    })
    store.dispose()
  })

  it('serializes PUTs so an older response cannot overwrite a newer document', async () => {
    vi.useFakeTimers()
    let finishFirst: () => void = () => {}
    const first = new Promise<{ ok: boolean; json(): Promise<unknown> }>((done) => {
      finishFirst = () => done({ ok: true, json: async () => ({}) })
    })
    const fetchImpl = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockResolvedValue({ ok: true, json: async () => ({}) })
    const store = createUiSettingsStore({
      storage: memoryStorage(),
      fetchImpl,
      debounceMs: 300,
    })

    store.set({ mode: 'split' })
    await vi.advanceTimersByTimeAsync(300)
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    store.set({ mode: 'flow' })
    await vi.advanceTimersByTimeAsync(300)
    // Still in flight: the second document must wait, not race the first.
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    finishFirst()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(300)

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const [, init] = fetchImpl.mock.calls[1] as [string, { body: string }]
    expect(JSON.parse(init.body)).toEqual({
      ui: {
        mode: 'flow',
        split: 60,
        sidebar: { collapsed: false, panel: 'pipelines', explorer: { expanded: [] } },
        editor: { autosave: 'manual' },
        views: {},
        drawerSizes: {},
        memory: { keepAliveTabs: 5, maxOpenTabs: 20, pauseBackground: true },
        policies: {},
      },
    })
    store.dispose()
  })

  it('deep-merges sidebar patches and can flush immediately', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    const store = createUiSettingsStore({
      storage: memoryStorage(),
      fetchImpl,
      debounceMs: 10_000,
    })

    store.set({ sidebar: { collapsed: true } })
    store.set({ sidebar: { panel: 'runs' } })
    await store.flush()

    expect(store.settings.sidebar).toEqual({
      collapsed: true,
      panel: 'runs',
      explorer: { expanded: [] },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    store.dispose()
  })

  it('persists policy patches without dropping per-node overrides', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    const store = createUiSettingsStore({
      storage: memoryStorage(),
      fetchImpl,
      debounceMs: 10_000,
    })

    store.set({ policies: { global: { concurrency: 2 }, nodes: { a: { concurrency: 1 } } } })
    store.set({ policies: { ...store.settings.policies, global: { concurrency: 4 } } })
    await store.flush()

    expect(store.settings.policies).toEqual({
      global: { concurrency: 4 },
      nodes: { a: { concurrency: 1 } },
    })
    store.dispose()
  })

  it('deep-merges viewer, drawer and memory patches into one document', async () => {
    const storage = memoryStorage()
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    const store = createUiSettingsStore({ storage, fetchImpl, debounceMs: 10_000 })

    store.set({ views: { a: 'raw' } })
    store.set({ views: { b: 'diff' } })
    store.set({ drawerSizes: { history: 'xl' } })
    store.set({ drawerSizes: { run: 'sm' } })
    store.set({ memory: { keepAliveTabs: 2 } })
    await store.flush()

    expect(store.settings.views).toEqual({ a: 'raw', b: 'diff' })
    expect(store.settings.drawerSizes).toEqual({ history: 'xl', run: 'sm' })
    expect(store.settings.memory).toEqual({
      keepAliveTabs: 2,
      maxOpenTabs: 20,
      pauseBackground: true,
    })
    expect(JSON.parse(storage.getItem(UI_SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      views: { a: 'raw', b: 'diff' },
      drawerSizes: { history: 'xl', run: 'sm' },
      memory: { keepAliveTabs: 2 },
    })
    store.dispose()
  })

  it('hydrates fresh surfaces from the server without losing local ones', async () => {
    const storage = memoryStorage()
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ui: {
          views: { server: 'pretty' },
          drawerSizes: { server: 'xl' },
          memory: { maxOpenTabs: 7 },
        },
      }),
    })
    const store = createUiSettingsStore({ storage, fetchImpl })

    store.set({ views: { local: 'raw' } })
    await store.hydrate()

    // The touched record keeps its local entry and absorbs the server-only entries.
    expect(store.settings.views).toEqual({ server: 'pretty', local: 'raw' })
    expect(store.settings.drawerSizes).toEqual({ server: 'xl' })
    expect(store.settings.memory).toEqual({
      keepAliveTabs: 5,
      maxOpenTabs: 7,
      pauseBackground: true,
    })
    store.dispose()
  })

  it('survives a failed GET/PUT and forgets a pending timer on dispose', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn().mockRejectedValue(new Error('offline'))
    const store = createUiSettingsStore({ storage: memoryStorage(), fetchImpl })

    await expect(store.hydrate()).resolves.toBeUndefined()
    store.set({ mode: 'flow' })
    await expect(store.flush()).resolves.toBeUndefined()
    expect(store.settings.mode).toBe('flow')

    store.set({ split: 40 })
    store.dispose()
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})

describe('explorer state (ui.sidebar.explorer)', () => {
  it('defaults to no expanded paths and keeps a valid list', () => {
    expect(normalizeUiSettings(undefined).sidebar.explorer).toEqual({ expanded: [] })
    expect(
      normalizeUiSettings({ sidebar: { explorer: { expanded: ['chapters', 'pipelines'] } } })
        .sidebar.explorer,
    ).toEqual({ expanded: ['chapters', 'pipelines'] })
  })

  it('drops malformed explorer payloads back to the fallback', () => {
    expect(
      normalizeUiSettings({ sidebar: { explorer: { expanded: 'chapters' } } }).sidebar.explorer,
    ).toEqual({ expanded: [] })
    expect(
      normalizeUiSettings({ sidebar: { explorer: { expanded: ['ok', 7, ''] } } }).sidebar.explorer,
    ).toEqual({ expanded: ['ok'] })
  })

  it('persists explorer patches through the store snapshot', async () => {
    vi.useFakeTimers()
    const storage = memoryStorage()
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    const store = createUiSettingsStore({ storage, fetchImpl, debounceMs: 10 })

    store.set({ sidebar: { explorer: { expanded: ['chapters'] } } })
    expect(store.settings.sidebar.explorer.expanded).toEqual(['chapters'])
    await vi.advanceTimersByTimeAsync(10)

    const [, init] = fetchImpl.mock.calls[0] as [string, { body: string }]
    const body = JSON.parse(init.body) as { ui: { sidebar: { explorer: { expanded: string[] } } } }
    expect(body.ui.sidebar.explorer).toEqual({ expanded: ['chapters'] })
    store.dispose()
  })
})
