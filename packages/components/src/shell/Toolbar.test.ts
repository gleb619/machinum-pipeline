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

  it('enables Run for a pipeline target only', () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    const buttons = wrapper.findAll('button')
    expect(buttons[0]?.element.disabled).toBe(false)
    expect(buttons[1]?.element.disabled).toBe(true)
    expect(buttons[2]?.element.disabled).toBe(true)
  })

  it('enables Pause on a running run and Resume on a paused run', () => {
    const running = mountToolbar({ kind: 'run', ref: 'r1', state: 'running' })
    expect(running.findAll('button')[1]?.element.disabled).toBe(false)
    expect(running.findAll('button')[2]?.element.disabled).toBe(true)

    const paused = mountToolbar({ kind: 'run', ref: 'r1', state: 'paused' })
    expect(paused.findAll('button')[1]?.element.disabled).toBe(true)
    expect(paused.findAll('button')[2]?.element.disabled).toBe(false)
  })

  it('keeps Stop, Auto-layout and Save disabled in v1', () => {
    const wrapper = mountToolbar({ kind: 'run', ref: 'r1', state: 'running' })
    const buttons = wrapper.findAll('button')
    expect(buttons[3]?.element.disabled).toBe(true)
    expect(buttons[4]?.element.disabled).toBe(true)
    expect(buttons[5]?.element.disabled).toBe(true)
  })

  it('shows the active tab title next to the wordmark', () => {
    const wrapper = mountToolbar(null, 'demo.ts')
    expect(wrapper.text()).toContain('Mt')
    expect(wrapper.text()).toContain('demo.ts')
  })

  it('emits the intent of a clicked button', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    await wrapper.findAll('button')[0]?.trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
  })
})
