import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import {
  DRAWER_SIZE_ORDER,
  DRAWER_WIDTH_CLASS,
  type DrawerSizeApi,
  drawerSizeLabel,
  isDrawerSize,
  nextDrawerSize,
  readDrawerSize,
  useDrawerSize,
  writeDrawerSize,
} from './drawer-size'
import { createUiSettingsStore } from './ui-settings'
import { provideUiSettings } from './ui-settings-context'

beforeEach(() => {
  localStorage.clear()
})

describe('drawer-size', () => {
  it('cycles sm → md → xl → sm', () => {
    expect(DRAWER_SIZE_ORDER).toEqual(['sm', 'md', 'xl'])
    expect(nextDrawerSize('sm')).toBe('md')
    expect(nextDrawerSize('md')).toBe('xl')
    expect(nextDrawerSize('xl')).toBe('sm')
  })

  it('renders short labels', () => {
    expect(drawerSizeLabel('sm')).toBe('S')
    expect(drawerSizeLabel('md')).toBe('M')
    expect(drawerSizeLabel('xl')).toBe('XL')
  })

  it('guards the size union', () => {
    expect(isDrawerSize('sm')).toBe(true)
    expect(isDrawerSize('xl')).toBe(true)
    expect(isDrawerSize('lg')).toBe(false)
    expect(isDrawerSize(null)).toBe(false)
  })

  it('maps widths, with xl as half the viewport', () => {
    expect(DRAWER_WIDTH_CLASS.sm).toContain('w-[360px]')
    expect(DRAWER_WIDTH_CLASS.md).toContain('w-[480px]')
    expect(DRAWER_WIDTH_CLASS.xl).toContain('w-1/2')
    for (const value of Object.values(DRAWER_WIDTH_CLASS)) {
      expect(value).toContain('max-w-[94vw]')
    }
  })

  it('persists per drawer kind and falls back for unknown values', () => {
    expect(readDrawerSize('history')).toBe('md')
    writeDrawerSize('history', 'xl')
    expect(readDrawerSize('history')).toBe('xl')
    expect(readDrawerSize('history', 'sm')).toBe('xl')
    expect(readDrawerSize('agent-chat', 'sm')).toBe('sm')

    localStorage.setItem('mt-drawer-size:inspect', 'huge')
    expect(readDrawerSize('inspect')).toBe('md')
  })

  it('exposes a reactive composable with cycle and setSize', () => {
    const drawer = useDrawerSize('run-inspect')
    expect(drawer.size.value).toBe('md')
    expect(drawer.widthClass.value).toBe(DRAWER_WIDTH_CLASS.md)
    expect(drawer.label.value).toBe('M')

    expect(drawer.cycle()).toBe('xl')
    expect(drawer.size.value).toBe('xl')
    expect(drawer.widthClass.value).toContain('w-1/2')
    expect(readDrawerSize('run-inspect')).toBe('xl')

    drawer.setSize('sm')
    expect(drawer.size.value).toBe('sm')
    expect(drawer.label.value).toBe('S')
    expect(readDrawerSize('run-inspect')).toBe('sm')
  })

  it('honours an explicit fallback', () => {
    const drawer = useDrawerSize('custom', 'xl')
    expect(drawer.size.value).toBe('xl')
  })

  function mountWithStore(store: ReturnType<typeof createUiSettingsStore>, kind: string) {
    const api: { drawer: DrawerSizeApi | null } = { drawer: null }
    const Probe = defineComponent({
      name: 'DrawerSizeProbe',
      setup() {
        api.drawer = useDrawerSize(kind)
        return () =>
          h('div', {
            'data-size': api.drawer?.size.value,
            class: api.drawer?.widthClass.value,
          })
      },
    })
    const Host = defineComponent({
      setup(_, { slots }) {
        provideUiSettings(store)
        return () => slots.default?.()
      },
    })
    return { api, wrapper: mount(Host, { slots: { default: () => h(Probe) } }) }
  }

  it('reads the legacy key when the store has no entry, then persists to the store', async () => {
    writeDrawerSize('history', 'sm')
    const store = createUiSettingsStore({ storage: null })
    const { api, wrapper } = mountWithStore(store, 'history')

    expect(wrapper.get('div').attributes('data-size')).toBe('sm')
    api.drawer?.setSize('xl')
    await nextTick()

    expect(store.settings.drawerSizes).toEqual({ history: 'xl' })
    expect(wrapper.get('div').attributes('data-size')).toBe('xl')
    expect(wrapper.get('div').classes()).toContain('w-1/2')
    // Store wins: the legacy key is not touched when a provider exists.
    expect(readDrawerSize('history')).toBe('sm')
    store.dispose()
  })

  it('keeps other drawers when one drawer changes size', () => {
    const store = createUiSettingsStore({ storage: null })
    store.set({ drawerSizes: { run: 'sm' } })
    const { api } = mountWithStore(store, 'history')

    api.drawer?.setSize('xl')
    expect(store.settings.drawerSizes).toEqual({ run: 'sm', history: 'xl' })
    store.dispose()
  })

  it('falls back when the store holds an unknown width', () => {
    const store = createUiSettingsStore({ storage: null })
    // Simulate a hand-edited mt.json value that bypassed normalization.
    ;(store.settings.drawerSizes as Record<string, string>).history = 'huge'
    const { wrapper } = mountWithStore(store, 'history')

    expect(wrapper.get('div').attributes('data-size')).toBe('md')
    store.dispose()
  })
})
