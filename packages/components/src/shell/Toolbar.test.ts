import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { BUTTONS, HOTKEYS } from '../lib/contract'
import Toolbar from './Toolbar.vue'
import type { ToolbarTarget } from './types'

function mountToolbar(target: ToolbarTarget | null, title = '', graphVisible = false) {
  return mount(Toolbar, { props: { title, target, graphVisible } })
}

function labels(wrapper: ReturnType<typeof mountToolbar>): string[] {
  return wrapper.findAll('button').map((button) => button.text())
}

function isDisabled(wrapper: ReturnType<typeof mountToolbar>, id: string): boolean {
  return wrapper.get(`button[data-testid="${id}"]`).attributes('disabled') !== undefined
}

const TEST_IDS = [
  'toolbar-run',
  'toolbar-pause',
  'toolbar-resume',
  'toolbar-stop',
  'toolbar-toggle-graph',
  'toolbar-auto-layout',
  'toolbar-save',
] as const

describe('Toolbar', () => {
  it('renders the six actions plus the compact flow toggle in order', () => {
    const wrapper = mountToolbar(null)
    expect(labels(wrapper)).toEqual([
      BUTTONS.run,
      BUTTONS.pause,
      BUTTONS.resume,
      BUTTONS.stop,
      '',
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
      expect(button.attributes('data-tooltip')).toBe(`${label} (${shortcut})`)
    }

    const graph = wrapper.get('button[data-testid="toolbar-toggle-graph"]')
    expect(graph.attributes('aria-keyshortcuts')).toBe(HOTKEYS.toggleGraph)
    expect(graph.attributes('title')).toBe(`Flow (${HOTKEYS.toggleGraph})`)
    expect(graph.attributes('data-tooltip')).toBe(`Flow (${HOTKEYS.toggleGraph})`)
    expect(graph.attributes('aria-label')).toBe('Toggle flow panel')
  })

  it('keeps the actions visible but disabled without an active target', () => {
    const wrapper = mountToolbar(null)
    for (const id of TEST_IDS) {
      if (id === 'toolbar-toggle-graph') continue
      expect(isDisabled(wrapper, id)).toBe(true)
    }
    expect(isDisabled(wrapper, 'toolbar-toggle-graph')).toBe(false)
  })

  it('enables Run for a pipeline target and keeps Stop/Save disabled', () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    expect(isDisabled(wrapper, 'toolbar-run')).toBe(false)
    expect(isDisabled(wrapper, 'toolbar-stop')).toBe(true)
    expect(isDisabled(wrapper, 'toolbar-save')).toBe(true)
    expect(isDisabled(wrapper, 'toolbar-pause')).toBe(true)
    expect(isDisabled(wrapper, 'toolbar-resume')).toBe(true)
  })

  it('enables Pause or Resume from the active run state', () => {
    const running = mountToolbar({ kind: 'run', ref: 'r1', state: 'running' })
    expect(isDisabled(running, 'toolbar-pause')).toBe(false)
    expect(isDisabled(running, 'toolbar-resume')).toBe(true)

    const paused = mountToolbar({ kind: 'run', ref: 'r1', state: 'paused' })
    expect(isDisabled(paused, 'toolbar-pause')).toBe(true)
    expect(isDisabled(paused, 'toolbar-resume')).toBe(false)
  })

  it('enables Auto-layout only while the flow panel is visible', () => {
    const hidden = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' }, '', false)
    expect(isDisabled(hidden, 'toolbar-auto-layout')).toBe(true)

    const shown = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' }, '', true)
    expect(isDisabled(shown, 'toolbar-auto-layout')).toBe(false)
    expect(shown.get('button[data-testid="toolbar-toggle-graph"]').attributes('aria-pressed')).toBe(
      'true',
    )
  })

  it('shows the active tab title next to the wordmark', () => {
    const wrapper = mountToolbar(null, 'demo.ts')
    expect(wrapper.text()).toContain('Mt')
    expect(wrapper.text()).toContain('demo.ts')
  })

  it('emits run, auto-layout and toggle-graph when enabled', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' }, '', true)
    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    await wrapper.get('button[data-testid="toolbar-auto-layout"]').trigger('click')
    await wrapper.get('button[data-testid="toolbar-toggle-graph"]').trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
    expect(wrapper.emitted('auto-layout')).toHaveLength(1)
    expect(wrapper.emitted('toggle-graph')).toHaveLength(1)
  })

  it('does not emit an intent while the action is disabled', async () => {
    const wrapper = mountToolbar(null)
    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    await wrapper.get('button[data-testid="toolbar-save"]').trigger('click')
    expect(wrapper.emitted('run')).toBeUndefined()
    expect(wrapper.emitted('save')).toBeUndefined()
  })
})
