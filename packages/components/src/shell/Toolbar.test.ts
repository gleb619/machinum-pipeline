import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { BUTTONS, HOTKEYS } from '../lib/contract'
import type { ProjectOption } from '../lib/projects-api'
import { AUTOSAVE_LABELS, AUTOSAVE_MODES, type AutosaveMode } from '../lib/ui-settings'
import Toolbar from './Toolbar.vue'
import type { ToolbarTarget } from './types'

function mountToolbar(target: ToolbarTarget | null, title = '', autosave: AutosaveMode = 'manual') {
  return mount(Toolbar, { props: { title, target, autosave } })
}

const CURRENT: ProjectOption = { id: 'demo', name: 'Demo', root: '/tmp/demo', current: true }
const OTHER: ProjectOption = { id: 'other', name: 'Other', root: '/tmp/other' }

function labels(wrapper: ReturnType<typeof mountToolbar>): string[] {
  return wrapper
    .findAll('button')
    .map((button) => button.text())
    .filter((text) => text.length > 0)
}

function isDisabled(wrapper: ReturnType<typeof mountToolbar>, id: string): boolean {
  return wrapper.get(`button[data-testid="${id}"]`).attributes('disabled') !== undefined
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
  it('renders the six actions in order', () => {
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

  it('renders the lowercase serif wordmark', () => {
    const wrapper = mountToolbar(null)
    const logo = wrapper.get('[data-testid="toolbar-logo"]')
    expect(logo.text()).toBe('mt')
    expect(logo.classes()).toContain('font-serif')
  })

  it('renders one inline SVG icon per button', () => {
    const wrapper = mountToolbar(null)
    for (const id of TEST_IDS) {
      expect(wrapper.find(`button[data-testid="${id}"] svg`).exists()).toBe(true)
    }
  })

  it('uses solid playback glyphs and keeps outline icons for layout and save', () => {
    const wrapper = mountToolbar({ kind: 'run', ref: 'r1', state: 'running' })
    for (const id of ['toolbar-run', 'toolbar-pause', 'toolbar-resume', 'toolbar-stop']) {
      const svg = wrapper.get(`button[data-testid="${id}"] svg`)
      expect(svg.attributes('fill')).toBe('currentColor')
      expect(svg.attributes('stroke')).toBe('none')
    }
    for (const id of ['toolbar-auto-layout', 'toolbar-save']) {
      const svg = wrapper.get(`button[data-testid="${id}"] svg`)
      expect(svg.attributes('fill')).toBe('none')
      expect(svg.attributes('stroke')).toBe('currentColor')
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

    expect(wrapper.find('button[data-testid="toolbar-toggle-graph"]').exists()).toBe(false)
  })

  it('keeps the actions visible but disabled without an active target', () => {
    const wrapper = mountToolbar(null)
    for (const id of TEST_IDS) expect(isDisabled(wrapper, id)).toBe(true)
  })

  it('enables Run and Save for a pipeline target and keeps Stop disabled', () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    expect(isDisabled(wrapper, 'toolbar-run')).toBe(false)
    expect(isDisabled(wrapper, 'toolbar-stop')).toBe(true)
    expect(isDisabled(wrapper, 'toolbar-save')).toBe(false)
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

  it('enables Auto-layout for a pipeline target; the layout mode lives in the header', () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    expect(isDisabled(wrapper, 'toolbar-auto-layout')).toBe(false)
    expect(wrapper.find('button[data-testid="toolbar-toggle-graph"]').exists()).toBe(false)
  })

  it('shows the active tab title next to the wordmark', () => {
    const wrapper = mountToolbar(null, 'demo.ts')
    expect(wrapper.text()).toContain('mt')
    expect(wrapper.text()).toContain('demo.ts')
  })

  it('hides the project selector with zero or one project', () => {
    const none = mount(Toolbar, { props: { title: '', target: null, projects: [] } })
    expect(none.find('[data-testid="project-select"]').exists()).toBe(false)

    const single = mount(Toolbar, { props: { title: '', target: null, projects: [CURRENT] } })
    expect(single.find('[data-testid="project-select"]').exists()).toBe(false)
  })

  it('lists every project and selects the current one', () => {
    const wrapper = mount(Toolbar, {
      props: { title: '', target: null, projects: [CURRENT, OTHER] },
    })
    const select = wrapper.get('select[data-testid="project-select"]')
    expect(select.attributes('aria-label')).toBe('Project')
    expect(
      select.findAll('option').map((option) => [option.attributes('value'), option.text()]),
    ).toEqual([
      ['demo', 'Demo'],
      ['other', 'Other'],
    ])
    expect((select.element as HTMLSelectElement).value).toBe('demo')
  })

  it('prefers the project prop over the current flag', () => {
    const wrapper = mount(Toolbar, {
      props: { title: '', target: null, projects: [CURRENT, OTHER], project: 'other' },
    })
    const select = wrapper.get('select[data-testid="project-select"]')
    expect((select.element as HTMLSelectElement).value).toBe('other')
  })

  it('emits select-project on change', async () => {
    const wrapper = mount(Toolbar, {
      props: { title: '', target: null, projects: [CURRENT, OTHER] },
    })
    await wrapper.get('select[data-testid="project-select"]').setValue('other')
    expect(wrapper.emitted('select-project')).toEqual([['other']])
  })

  it('emits run and auto-layout when enabled', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    await wrapper.get('button[data-testid="toolbar-auto-layout"]').trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
    expect(wrapper.emitted('auto-layout')).toHaveLength(1)
  })

  it('does not emit an intent while the action is disabled', async () => {
    const wrapper = mountToolbar(null)
    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    await wrapper.get('button[data-testid="toolbar-save"]').trigger('click')
    expect(wrapper.emitted('run')).toBeUndefined()
    expect(wrapper.emitted('save')).toBeUndefined()
  })

  it('saves the active pipeline and exposes the autosave mode on the menu toggle', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' }, '', 'delay-5s')
    const toggle = wrapper.get('button[data-testid="toolbar-save-menu-toggle"]')
    expect(toggle.attributes('data-autosave')).toBe('delay-5s')
    expect(toggle.attributes('title')).toBe('Save mode: 5s delay')
    await wrapper.get('button[data-testid="toolbar-save"]').trigger('click')
    expect(wrapper.emitted('save')).toHaveLength(1)
  })

  it('opens the save menu with every policy and marks the current one', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' }, '', 'on-blur')
    expect(wrapper.find('[data-testid="toolbar-save-menu"]').exists()).toBe(false)

    await wrapper.get('button[data-testid="toolbar-save-menu-toggle"]').trigger('click')
    const menu = wrapper.get('[data-testid="toolbar-save-menu"]')
    expect(menu.attributes('role')).toBe('menu')

    const options = wrapper.findAll('[role="menuitemradio"]')
    expect(options).toHaveLength(AUTOSAVE_MODES.length)
    expect(options.map((option) => option.text())).toEqual(
      AUTOSAVE_MODES.map((mode) =>
        mode === 'on-blur' ? `${AUTOSAVE_LABELS[mode]}\u2713` : AUTOSAVE_LABELS[mode],
      ),
    )
    for (const mode of AUTOSAVE_MODES) {
      expect(wrapper.find(`[data-testid="toolbar-save-mode-${mode}"]`).exists()).toBe(true)
      expect(
        wrapper.get(`[data-testid="toolbar-save-mode-${mode}"]`).attributes('aria-checked'),
      ).toBe(String(mode === 'on-blur'))
    }
  })

  it('emits select-autosave, closes the menu and stays usable without a pipeline', async () => {
    const wrapper = mountToolbar(null)
    await wrapper.get('button[data-testid="toolbar-save-menu-toggle"]').trigger('click')
    await wrapper.get('[data-testid="toolbar-save-mode-delay-60s"]').trigger('click')

    expect(wrapper.emitted('select-autosave')).toEqual([['delay-60s']])
    expect(wrapper.find('[data-testid="toolbar-save-menu"]').exists()).toBe(false)
  })

  it('closes the save menu on Escape and outside pointerdown', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    await wrapper.get('button[data-testid="toolbar-save-menu-toggle"]').trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="toolbar-save-menu"]').exists()).toBe(false)

    await wrapper.get('button[data-testid="toolbar-save-menu-toggle"]').trigger('click')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="toolbar-save-menu"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
