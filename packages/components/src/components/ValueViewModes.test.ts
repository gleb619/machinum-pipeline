import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { createUiSettingsStore } from '../lib/ui-settings'
import { provideUiSettings } from '../lib/ui-settings-context'
import { viewModeStorageKey } from '../lib/view-mode'
import ValueViewModes from './ValueViewModes.vue'

beforeEach(() => {
  localStorage.clear()
})

function view(
  props: Record<string, unknown> = {},
  store: ReturnType<typeof createUiSettingsStore> | null = null,
) {
  const Viewer = defineComponent({
    setup() {
      return () =>
        h(ValueViewModes, {
          surface: 'run-detail-debug',
          ...props,
        })
    },
  })
  const Host = defineComponent({
    setup(_, { slots }) {
      if (store) provideUiSettings(store)
      return () => slots.default?.()
    },
  })
  return mount(Host, { slots: { default: () => h(Viewer) } })
}

describe('ValueViewModes', () => {
  it('defaults to diff and hides unchanged rows', () => {
    const wrapper = view({
      value: { item: { a: 1, b: 2 }, meta: {}, variables: [] },
      compareWith: { item: { a: 1, b: 3 }, meta: {}, variables: [] },
    })

    expect(wrapper.get('section').attributes('data-view-mode')).toBe('diff')
    expect(wrapper.findAll('[data-diff-kind="changed"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-diff-kind="same"]')).toHaveLength(0)
    expect(wrapper.get('[data-diff-kind="changed"]').text()).toContain('b')
  })

  it('includes unchanged rows when asked', () => {
    const wrapper = view({
      value: { a: 1, b: 2 },
      compareWith: { a: 1, b: 3 },
      showUnchanged: true,
    })

    expect(wrapper.findAll('[data-diff-kind="same"]').length).toBeGreaterThan(0)
    expect(wrapper.findAll('[data-diff-kind="changed"]')).toHaveLength(1)
  })

  it('switches to the merged tree view and pretty JSON', async () => {
    const wrapper = view({ value: { name: 'chapter', count: 2 }, compareWith: {} })

    await wrapper.get('[data-testid="view-mode-pretty"]').trigger('click')
    expect(wrapper.get('section').attributes('data-view-mode')).toBe('pretty')
    expect(wrapper.find('[data-testid="json-tree"]').exists()).toBe(true)

    await wrapper.get('[data-testid="view-mode-raw"]').trigger('click')
    expect(wrapper.get('section').attributes('data-view-mode')).toBe('raw')
    const raw = wrapper.get('[data-testid="value-view-raw"]').text()
    expect(raw).toContain('"name": "chapter"')
    expect(raw).toContain('"count": 2')
  })

  it('hides the selector with a single mode', () => {
    const wrapper = view({ value: { a: 1 }, modes: ['raw'] })

    expect(wrapper.find('[data-testid="view-mode-diff"]').exists()).toBe(false)
    expect(wrapper.get('section').attributes('data-view-mode')).toBe('raw')
    expect(wrapper.find('[data-testid="value-view-raw"]').exists()).toBe(true)
  })

  it('shows a clear empty state when nothing changed', () => {
    const wrapper = view({ value: { a: 1 }, compareWith: { a: 1 } })

    expect(wrapper.get('[data-testid="value-view-diff-empty"]').text()).toBe('No changes.')
  })

  it('restores the mode from localStorage without a store', async () => {
    localStorage.setItem(viewModeStorageKey('run-detail-debug'), 'raw')
    const wrapper = view({ value: { a: 1 } })

    expect(wrapper.get('section').attributes('data-view-mode')).toBe('raw')
    expect(wrapper.get('[data-testid="view-mode-raw"]').attributes('aria-pressed')).toBe('true')

    await wrapper.get('[data-testid="view-mode-diff"]').trigger('click')
    expect(localStorage.getItem(viewModeStorageKey('run-detail-debug'))).toBe('diff')
  })

  it('persists through the provided store and keeps other surfaces', async () => {
    const store = createUiSettingsStore({ storage: null })
    store.set({ views: { other: 'pretty' } })
    const wrapper = view({ value: { a: 1 }, compareWith: { a: 2 } }, store)

    expect(wrapper.get('section').attributes('data-view-mode')).toBe('diff')
    await wrapper.get('[data-testid="view-mode-raw"]').trigger('click')

    expect(store.settings.views).toEqual({ other: 'pretty', 'run-detail-debug': 'raw' })
    expect(localStorage.getItem(viewModeStorageKey('run-detail-debug'))).toBeNull()
    store.dispose()
  })

  it('exposes the wrapper and button testids', () => {
    const wrapper = view({ value: { a: 1 }, testId: 'vv', modePrefix: 'vv-mode' })

    expect(wrapper.find('[data-testid="vv"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="vv-content"]').exists()).toBe(true)
    for (const mode of ['pretty', 'diff', 'raw']) {
      expect(wrapper.find(`[data-testid="vv-mode-${mode}"]`).exists()).toBe(true)
    }
  })
})
