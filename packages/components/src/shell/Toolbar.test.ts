import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUTTONS, HOTKEYS } from '../lib/contract'
import type { ProjectOption } from '../lib/projects-api'
import { AUTOSAVE_LABELS, AUTOSAVE_MODES, type AutosaveMode } from '../lib/ui-settings'
import Toolbar from './Toolbar.vue'
import { ICONS } from './icons'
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
  'toolbar-save',
] as const

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Toolbar', () => {
  it('renders the five actions in order', () => {
    const wrapper = mountToolbar(null)
    expect(labels(wrapper)).toEqual([
      BUTTONS.run,
      BUTTONS.pause,
      BUTTONS.resume,
      BUTTONS.stop,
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

  it('uses solid playback glyphs and keeps an outline icon for save', () => {
    const wrapper = mountToolbar({ kind: 'run', ref: 'r1', state: 'running' })
    for (const id of ['toolbar-run', 'toolbar-pause', 'toolbar-resume', 'toolbar-stop']) {
      const svg = wrapper.get(`button[data-testid="${id}"] svg`)
      expect(svg.attributes('fill')).toBe('currentColor')
      expect(svg.attributes('stroke')).toBe('none')
    }
    const save = wrapper.get('button[data-testid="toolbar-save"] svg')
    expect(save.attributes('fill')).toBe('none')
    expect(save.attributes('stroke')).toBe('currentColor')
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

  it('enables Stop only for a live (running or paused) run', () => {
    const cases: Array<[ToolbarTarget | null, boolean]> = [
      [null, false],
      [{ kind: 'pipeline', ref: 'samples/demo.ts' }, false],
      [{ kind: 'tool', ref: 'tool-1' }, false],
      [{ kind: 'run', ref: 'r1', state: 'running' }, true],
      [{ kind: 'run', ref: 'r1', state: 'paused' }, true],
      [{ kind: 'run', ref: 'r1', state: 'pending' }, false],
      [{ kind: 'run', ref: 'r1', state: 'done' }, false],
      [{ kind: 'run', ref: 'r1', state: 'failed' }, false],
    ]
    for (const [target, expected] of cases) {
      const wrapper = mountToolbar(target)
      const stop = wrapper.get('button[data-testid="toolbar-stop"]')
      expect(isDisabled(wrapper, 'toolbar-stop')).toBe(!expected)
      expect(stop.text()).toBe(BUTTONS.stop)
      expect(stop.classes()).toContain('bg-red-400')
      wrapper.unmount()
    }
  })

  it('confirms before emitting stop and stays put on cancel', async () => {
    const wrapper = mountToolbar({ kind: 'run', ref: 'r1', state: 'running' })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const stop = wrapper.get('button[data-testid="toolbar-stop"]')

    await stop.trigger('click')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0]?.[0]).toContain('r1')
    expect(wrapper.emitted('stop')).toBeUndefined()

    confirm.mockReturnValue(true)
    await stop.trigger('click')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('stop')).toHaveLength(1)
    wrapper.unmount()
  })

  it('never confirms or emits stop while the button is disabled', async () => {
    const wrapper = mountToolbar({ kind: 'run', ref: 'r1', state: 'done' })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await wrapper.get('button[data-testid="toolbar-stop"]').trigger('click')
    expect(confirm).not.toHaveBeenCalled()
    expect(wrapper.emitted('stop')).toBeUndefined()
    wrapper.unmount()
  })

  it('shows the active tab title next to the wordmark', () => {
    const wrapper = mountToolbar(null, 'demo.ts')
    expect(wrapper.text()).toContain('mt')
    expect(wrapper.text()).toContain('demo.ts')
  })

  it('renders the title even when no projects are discovered', () => {
    const wrapper = mount(Toolbar, { props: { title: 'demo.ts', target: null, projects: [] } })
    expect(wrapper.get('span.truncate').text()).toBe('▸ demo.ts')
    expect(wrapper.find('[data-testid="project-select"]').exists()).toBe(false)
  })

  it('orders logo, project selector and title inside the first header row', () => {
    const wrapper = mount(Toolbar, {
      props: { title: 'demo.ts', target: null, projects: [CURRENT, OTHER] },
    })
    const row = wrapper.get('header > div')
    const order = Array.from(row.element.children).map(
      (el) => el.getAttribute('data-testid') ?? el.textContent?.trim(),
    )
    expect(order.slice(0, 3)).toEqual(['toolbar-logo', 'project-select-wrap', '▸ demo.ts'])
  })

  it('rests like plain text and only looks like a select on interaction', () => {
    const wrapper = mount(Toolbar, {
      props: { title: '', target: null, projects: [CURRENT, OTHER] },
    })
    const wrap = wrapper.get('[data-testid="project-select-wrap"]')
    for (const cls of [
      'relative',
      'inline-flex',
      'items-center',
      'h-6',
      'max-w-[180px]',
      'rounded-md',
      'border',
      'border-transparent',
      'bg-transparent',
      'shadow-none',
      'transition-colors',
    ]) {
      expect(wrap.classes()).toContain(cls)
    }
    // Resting chrome must be gone: no grey border, white fill or shadow at rest.
    expect(wrap.classes()).not.toContain('border-gray-300')
    expect(wrap.classes()).not.toContain('bg-white')
    expect(wrap.classes()).not.toContain('shadow-sm')
    expect(wrap.classes()).not.toContain('ring-1')
    // Hover / active / focus restore the select look.
    for (const cls of [
      'hover:border-gray-300',
      'hover:bg-white',
      'hover:shadow-sm',
      'active:border-gray-300',
      'active:bg-white',
      'focus-within:border-gray-300',
      'focus-within:bg-white',
      'focus-within:shadow-sm',
      'focus-within:ring-1',
      'focus-within:ring-blue-400/40',
    ]) {
      expect(wrap.classes()).toContain(cls)
    }

    const dot = wrap.get('span[aria-hidden="true"]')
    expect(dot.classes()).toEqual(
      expect.arrayContaining([
        'h-1.5',
        'w-1.5',
        'rounded-full',
        'bg-blue-400/70',
        'group-hover:bg-blue-500',
        'group-focus-within:bg-blue-500',
      ]),
    )
    expect(wrap.classes()).toContain('group')
  })

  it('keeps the native select transparent and adds a passive chevron', () => {
    const wrapper = mount(Toolbar, {
      props: { title: '', target: null, projects: [CURRENT, OTHER] },
    })
    const wrap = wrapper.get('[data-testid="project-select-wrap"]')
    const select = wrap.get('select[data-testid="project-select"]')
    for (const cls of [
      'appearance-none',
      'bg-transparent',
      'py-0',
      'pl-1.5',
      'pr-5',
      'text-[11px]',
      'font-medium',
      'text-gray-700',
      'focus:outline-none',
    ]) {
      expect(select.classes()).toContain(cls)
    }
    expect(select.classes()).not.toContain('border')
    expect(select.classes()).not.toContain('bg-white')

    const chevron = wrap.get('svg[data-testid="project-select-chevron"]')
    expect(chevron.classes()).toEqual(
      expect.arrayContaining([
        'absolute',
        'right-1',
        'pointer-events-none',
        'text-gray-300',
        'group-hover:text-gray-500',
        'group-focus-within:text-gray-500',
      ]),
    )
    expect(chevron.findAll('path')).toHaveLength(ICONS.chevronDown.length)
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

  it('emits run when enabled', async () => {
    const wrapper = mountToolbar({ kind: 'pipeline', ref: 'samples/demo.ts' })
    await wrapper.get('button[data-testid="toolbar-run"]').trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
  })

  it('re-runs the active run once it has finished', async () => {
    for (const state of ['done', 'failed']) {
      const wrapper = mountToolbar({ kind: 'run', ref: 'run-1', state })
      const button = wrapper.get('button[data-testid="toolbar-run"]')
      expect(button.attributes('disabled')).toBeUndefined()
      expect(button.attributes('data-run-mode')).toBe('rerun')
      expect(button.text()).toBe('Run again')
      await button.trigger('click')
      expect(wrapper.emitted('run')).toHaveLength(1)
      wrapper.unmount()
    }
  })

  it('turns Run into Rerun for a tool-run target', async () => {
    const wrapper = mountToolbar({ kind: 'tool', ref: 'tool-1' })
    const button = wrapper.get('button[data-testid="toolbar-run"]')

    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('data-run-mode')).toBe('tool-rerun')
    expect(button.text()).toBe('Rerun')
    expect(button.attributes('data-tooltip')).toBe(`Rerun (${HOTKEYS.run})`)
    expect(isDisabled(wrapper, 'toolbar-save')).toBe(true)
    expect(isDisabled(wrapper, 'toolbar-pause')).toBe(true)

    await button.trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
  })

  it('keeps Run disabled for live runs', () => {
    for (const state of ['running', 'paused', 'pending']) {
      const wrapper = mountToolbar({ kind: 'run', ref: 'run-1', state })
      expect(isDisabled(wrapper, 'toolbar-run')).toBe(true)
      expect(wrapper.get('button[data-testid="toolbar-run"]').attributes('data-run-mode')).toBe(
        'rerun',
      )
      wrapper.unmount()
    }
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

  it('keeps the notification bell and removes the layout action', () => {
    const wrapper = mountToolbar(null)
    const bells = wrapper.findAll('[data-testid="notifications-button"]')
    expect(bells).toHaveLength(1)
    expect(bells[0]?.attributes('aria-haspopup')).toBe('menu')
    expect(wrapper.find('[data-testid="toolbar-auto-layout"]').exists()).toBe(false)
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

describe('Toolbar history entry', () => {
  it('places the history button immediately left of the notification bell', () => {
    const wrapper = mountToolbar(null)
    const cluster = wrapper.findAll(
      '[data-testid="history-button"], [data-testid="notifications-button"]',
    )
    expect(cluster.map((node) => node.attributes('data-testid'))).toEqual([
      'history-button',
      'notifications-button',
    ])
    const button = wrapper.get('[data-testid="history-button"]')
    expect(button.attributes('aria-label')).toBe('Project history')
    expect(button.attributes('title')).toBe('Project history (Alt+H)')
    expect(button.attributes('data-tooltip')).toBe('Project history (Alt+H)')
    expect(button.attributes('aria-haspopup')).toBe('dialog')
    expect(button.find('svg').exists()).toBe(true)
  })

  it('opens the history drawer from the toolbar button', async () => {
    const wrapper = mountToolbar(null)
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('Toolbar offline (T401)', () => {
  function mountOffline(target: ToolbarTarget | null) {
    return mount(Toolbar, { props: { title: '', target, offline: true } })
  }

  it('disables every mutation for a runnable pipeline target', () => {
    const wrapper = mountOffline({ kind: 'pipeline', ref: 'p.ts' })
    for (const id of TEST_IDS) {
      expect(isDisabled(wrapper, id)).toBe(true)
    }
  })

  it('disables pause/resume/stop for a live run target', () => {
    const wrapper = mountOffline({ kind: 'run', ref: 'r1', state: 'running' })
    for (const id of TEST_IDS) {
      expect(isDisabled(wrapper, id)).toBe(true)
    }
  })

  it('explains the disabled state in the tooltip', () => {
    const wrapper = mountOffline({ kind: 'pipeline', ref: 'p.ts' })
    expect(wrapper.get('[data-testid="toolbar-run"]').attributes('title')).toContain(
      'offline: the server is unreachable',
    )
  })
})
