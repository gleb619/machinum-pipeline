import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { type UiSettingsStore, createUiSettingsStore } from './ui-settings'
import { provideUiSettings } from './ui-settings-context'
import { VIEW_MODES, isViewMode, readViewMode, useViewMode, viewModeStorageKey } from './view-mode'

beforeEach(() => {
  localStorage.clear()
})

interface Api {
  mode: string
  setMode: (next: 'pretty' | 'diff' | 'raw') => void
}

function mountProbe(
  surface: string,
  store: UiSettingsStore | null = null,
  defaultMode: 'pretty' | 'diff' | 'raw' = 'diff',
): { api: Api; wrapper: ReturnType<typeof mount> } {
  const api: Api = { mode: '', setMode: () => {} }
  const Probe = defineComponent({
    name: 'ViewModeProbe',
    setup() {
      const { mode, setMode } = useViewMode(surface, defaultMode)
      api.setMode = setMode
      return () => {
        api.mode = mode.value
        return h('div', { 'data-mode': mode.value })
      }
    },
  })
  const Host = defineComponent({
    setup(_, { slots }) {
      if (store) provideUiSettings(store)
      return () => slots.default?.()
    },
  })
  const wrapper = mount(Host, { slots: { default: () => h(Probe) } })
  return { api, wrapper }
}

describe('view-mode', () => {
  it('exposes the canonical mode union', () => {
    expect(VIEW_MODES).toEqual(['pretty', 'diff', 'raw'])
    expect(isViewMode('raw')).toBe(true)
    expect(isViewMode('tree')).toBe(false)
  })

  it('defaults to diff and persists through localStorage without a store', async () => {
    const { api, wrapper } = mountProbe('run-detail-debug')
    expect(wrapper.get('div').attributes('data-mode')).toBe('diff')
    expect(readViewMode('run-detail-debug')).toBe('diff')

    api.setMode('raw')
    await nextTick()
    expect(wrapper.get('div').attributes('data-mode')).toBe('raw')
    expect(localStorage.getItem(viewModeStorageKey('run-detail-debug'))).toBe('raw')
  })

  it('reads a persisted legacy value and ignores invalid ones', () => {
    localStorage.setItem(viewModeStorageKey('tool-run'), 'pretty')
    expect(mountProbe('tool-run').wrapper.get('div').attributes('data-mode')).toBe('pretty')

    localStorage.setItem(viewModeStorageKey('other'), 'tree')
    expect(readViewMode('other')).toBe('diff')
  })

  it('honours the per-surface default', () => {
    const { wrapper } = mountProbe('surface', null, 'pretty')
    expect(wrapper.get('div').attributes('data-mode')).toBe('pretty')
  })

  it('prefers the injected settings store and keeps other surfaces', async () => {
    const store = createUiSettingsStore({ storage: null })
    store.set({ views: { other: 'raw' } })
    const { api, wrapper } = mountProbe('run-detail-debug', store)

    expect(wrapper.get('div').attributes('data-mode')).toBe('diff')
    api.setMode('pretty')
    await nextTick()

    expect(store.settings.views).toEqual({ other: 'raw', 'run-detail-debug': 'pretty' })
    expect(wrapper.get('div').attributes('data-mode')).toBe('pretty')
    // The store is the only writer when provided: no legacy key appears.
    expect(localStorage.getItem(viewModeStorageKey('run-detail-debug'))).toBeNull()
    store.dispose()
  })
})
