import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { type UiSettingsStore, createUiSettingsStore } from './ui-settings'
import { provideUiSettings, useUiSettingsStore } from './ui-settings-context'

function probe(capture: { store: UiSettingsStore | null }) {
  return defineComponent({
    name: 'Probe',
    setup() {
      capture.store = useUiSettingsStore()
      return () => h('div', { 'data-has-store': String(capture.store !== null) })
    },
  })
}

describe('ui-settings-context', () => {
  it('returns null outside a component and without a provider', () => {
    expect(useUiSettingsStore()).toBeNull()

    const capture: { store: UiSettingsStore | null } = { store: null }
    const wrapper = mount(probe(capture))
    expect(capture.store).toBeNull()
    expect(wrapper.get('div').attributes('data-has-store')).toBe('false')
  })

  it('injects the provided store into descendants', () => {
    const store = createUiSettingsStore({ storage: null })
    const capture: { store: UiSettingsStore | null } = { store: null }
    const Host = defineComponent({
      name: 'Host',
      setup(_, { slots }) {
        provideUiSettings(store)
        return () => slots.default?.()
      },
    })

    const wrapper = mount(Host, { slots: { default: () => h(probe(capture)) } })

    expect(capture.store).toBe(store)
    expect(wrapper.get('div').attributes('data-has-store')).toBe('true')
    store.dispose()
  })

  it('returns the store from provideUiSettings for chaining', () => {
    const store = createUiSettingsStore({ storage: null })
    const Host = defineComponent({
      setup() {
        const provided = provideUiSettings(store)
        expect(provided).toBe(store)
        return () => h('div')
      },
    })
    mount(Host)
    store.dispose()
  })
})
