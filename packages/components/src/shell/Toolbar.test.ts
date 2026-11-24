import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { BUTTONS } from '../lib/contract'
import Toolbar from './Toolbar.vue'
import type { ToolbarTarget } from './types'

function mountToolbar(target: ToolbarTarget | null, title = '') {
  return mount(Toolbar, { props: { title, target } })
}

function labels(wrapper: ReturnType<typeof mountToolbar>): string[] {
  return wrapper.findAll('button').map((button) => button.text())
}

describe('Toolbar', () => {
  it('renders all six buttons in the contract order', () => {
    const wrapper = mountToolbar(null)
    expect(labels(wrapper)).toEqual([
      BUTTONS.run,
      BUTTONS.pause,
      BUTTONS.resume,
      BUTTONS.stop,
      BUTTONS.autoLayout,
      BUTTONS.save,
    ])
  })

  it('keeps every button visible but disabled without an active target', () => {
    const wrapper = mountToolbar(null)
    for (const button of wrapper.findAll('button')) {
      expect(button.element.disabled).toBe(true)
    }
  })

  it('keeps every action disabled in T266 even with an active target', () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    const buttons = wrapper.findAll('button')
    for (const button of buttons) {
      expect(button.element.disabled).toBe(true)
    }
  })

  it('shows the active tab title next to the wordmark', () => {
    const wrapper = mountToolbar(null, 'demo.ts')
    expect(wrapper.text()).toContain('Mt')
    expect(wrapper.text()).toContain('demo.ts')
  })

  it('does not emit an intent while the action is disabled', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    await wrapper.findAll('button')[0]?.trigger('click')
    expect(wrapper.emitted('run')).toBeUndefined()
  })
})
