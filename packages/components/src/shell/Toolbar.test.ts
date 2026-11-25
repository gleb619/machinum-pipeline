import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { BUTTONS, HOTKEYS } from '../lib/contract'
import Toolbar from './Toolbar.vue'
import type { ToolbarTarget } from './types'

function mountToolbar(target: ToolbarTarget | null, title = '') {
  return mount(Toolbar, { props: { title, target } })
}

function labels(wrapper: ReturnType<typeof mountToolbar>): string[] {
  return wrapper.findAll('button').map((button) => button.text())
}

const TEST_IDS = [
  'toolbar-run',
  'toolbar-pause',
  'toolbar-resume',
  'toolbar-stop',
  'toolbar-auto-layout',
  'toolbar-save',
] as const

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

  it('renders word-only labels without Unicode glyphs', () => {
    const wrapper = mountToolbar(null)
    for (const label of labels(wrapper)) {
      expect(label).not.toMatch(/[▶⏸■]/)
    }
  })

  it('renders one inline SVG icon per button', () => {
    const wrapper = mountToolbar(null)
    for (const id of TEST_IDS) {
      expect(wrapper.find(`button[data-testid="${id}"] svg`).exists()).toBe(true)
    }
  })

  it('exposes the toolbar and per-button test ids', () => {
    const wrapper = mountToolbar(null)
    expect(wrapper.find('[data-testid="toolbar"]').exists()).toBe(true)
    for (const id of TEST_IDS) {
      expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(true)
    }
  })

  it('publishes the hotkey as aria-keyshortcuts and in the tooltip', () => {
    const wrapper = mountToolbar(null)
    const expectations = [
      ['toolbar-run', BUTTONS.run, HOTKEYS.run],
      ['toolbar-pause', BUTTONS.pause, HOTKEYS.pause],
      ['toolbar-resume', BUTTONS.resume, HOTKEYS.resume],
      ['toolbar-stop', BUTTONS.stop, HOTKEYS.stop],
      ['toolbar-auto-layout', BUTTONS.autoLayout, HOTKEYS.autoLayout],
      ['toolbar-save', BUTTONS.save, HOTKEYS.save],
    ] as const
    for (const [id, label, shortcut] of expectations) {
      const button = wrapper.get(`button[data-testid="${id}"]`)
      expect(button.attributes('aria-keyshortcuts')).toBe(shortcut)
      expect(button.attributes('title')).toBe(`${label} (${shortcut})`)
    }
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
    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    expect(wrapper.emitted('run')).toBeUndefined()
  })
})
