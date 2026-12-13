import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { AUTOSAVE_MODES, type UiSettings } from '../lib/ui-settings'
import { THEME_ATTRIBUTE, THEME_STORAGE_KEY } from '../theme'
import SettingsView from './SettingsView.vue'

function settings(overrides: Partial<UiSettings> = {}): UiSettings {
  return {
    mode: 'editor',
    split: 60,
    sidebar: { collapsed: false, panel: 'pipelines', explorer: { expanded: [] } },
    editor: { autosave: 'manual' },
    policies: {},
    ...overrides,
  }
}

function mountSettings(overrides: Partial<UiSettings> = {}) {
  return mount(SettingsView, { props: { settings: settings(overrides) } })
}

function select(wrapper: ReturnType<typeof mountSettings>, testId: string): HTMLSelectElement {
  return wrapper.get(`[data-testid="${testId}"]`).element as HTMLSelectElement
}

function input(wrapper: ReturnType<typeof mountSettings>, testId: string): HTMLInputElement {
  return wrapper.get(`[data-testid="${testId}"]`).element as HTMLInputElement
}

describe('SettingsView', () => {
  it('renders the current settings document in every control', () => {
    const wrapper = mountSettings({
      mode: 'split',
      split: 42,
      sidebar: { collapsed: true, panel: 'tools', explorer: { expanded: [] } },
      editor: { autosave: 'on-blur' },
    })

    expect(wrapper.find('[data-testid="settings-view"]').exists()).toBe(true)
    expect(select(wrapper, 'settings-mode').value).toBe('split')
    expect(input(wrapper, 'settings-split').value).toBe('42')
    expect(select(wrapper, 'settings-autosave').value).toBe('on-blur')
    expect(select(wrapper, 'settings-sidebar-panel').value).toBe('tools')
    expect(input(wrapper, 'settings-sidebar-collapsed').checked).toBe(true)
  })

  it('lists the mode, autosave and panel options', () => {
    const wrapper = mountSettings()

    expect(
      Array.from(select(wrapper, 'settings-mode').options).map((option) => option.value),
    ).toEqual(['editor', 'split', 'flow'])
    expect(
      Array.from(select(wrapper, 'settings-autosave').options).map((option) => option.value),
    ).toEqual([...AUTOSAVE_MODES])
    const panelOptions = Array.from(select(wrapper, 'settings-sidebar-panel').options)
    expect(panelOptions).toHaveLength(16)
    expect(panelOptions[0]?.textContent?.trim()).toBe('(none)')
    expect(panelOptions.map((option) => option.value)).toEqual(
      expect.arrayContaining(['settings', 'annotations']),
    )
  })

  it('emits a mode patch', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-testid="settings-mode"]').setValue('flow')
    expect(wrapper.emitted('change')).toEqual([[{ mode: 'flow' }]])
  })

  it('emits a split patch from the range input', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-testid="settings-split"]').setValue('40')
    expect(wrapper.emitted('change')).toEqual([[{ split: 40 }]])
  })

  it('emits an editor autosave patch', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-testid="settings-autosave"]').setValue('on-success-run')
    expect(wrapper.emitted('change')).toEqual([[{ editor: { autosave: 'on-success-run' } }]])
  })

  it('emits a sidebar panel patch, including (none)', async () => {
    const wrapper = mountSettings()
    const panel = wrapper.get('[data-testid="settings-sidebar-panel"]')
    await panel.setValue('tools')
    await panel.setValue('')
    expect(wrapper.emitted('change')).toEqual([
      [{ sidebar: { panel: 'tools' } }],
      [{ sidebar: { panel: null } }],
    ])
  })

  it('labels the panel picker as a fallback and explains when it applies', () => {
    const wrapper = mountSettings()
    expect(wrapper.text()).toContain('Fallback panel')
    expect(wrapper.text()).not.toContain('Default panel')
    const hint = wrapper.get('[data-testid="settings-sidebar-panel-hint"]')
    expect(hint.text()).toBe(
      'Used while the open screen has no panel of its own (a tool tab or a stale document tab).',
    )
  })

  it('emits a sidebar collapsed patch', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-testid="settings-sidebar-collapsed"]').setValue(true)
    expect(wrapper.emitted('change')).toEqual([[{ sidebar: { collapsed: true } }]])
  })

  it('renders the memory policy with built-in defaults when the block is absent', () => {
    const wrapper = mountSettings()
    expect(input(wrapper, 'settings-memory-keep-alive').value).toBe('5')
    expect(input(wrapper, 'settings-memory-max-tabs').value).toBe('20')
    expect(input(wrapper, 'settings-memory-pause').checked).toBe(true)
  })

  it('renders an explicit memory policy', () => {
    const wrapper = mountSettings({
      memory: { keepAliveTabs: 12, maxOpenTabs: 40, pauseBackground: false },
    })
    expect(input(wrapper, 'settings-memory-keep-alive').value).toBe('12')
    expect(input(wrapper, 'settings-memory-max-tabs').value).toBe('40')
    expect(input(wrapper, 'settings-memory-pause').checked).toBe(false)
  })

  it('emits clamped memory patches', async () => {
    const wrapper = mountSettings()

    await wrapper.get('[data-testid="settings-memory-keep-alive"]').setValue('30')
    await wrapper.get('[data-testid="settings-memory-max-tabs"]').setValue('250')
    await wrapper.get('[data-testid="settings-memory-pause"]').setValue(false)

    expect(wrapper.emitted('change')).toEqual([
      [{ memory: { keepAliveTabs: 20 } }],
      [{ memory: { maxOpenTabs: 100 } }],
      [{ memory: { pauseBackground: false } }],
    ])
  })

  it('clamps memory values up from below the minimum and treats 0 max tabs as unlimited', async () => {
    const wrapper = mountSettings()

    await wrapper.get('[data-testid="settings-memory-keep-alive"]').setValue('0')
    await wrapper.get('[data-testid="settings-memory-max-tabs"]').setValue('0')

    expect(wrapper.emitted('change')).toEqual([
      [{ memory: { keepAliveTabs: 1 } }],
      [{ memory: { maxOpenTabs: 0 } }],
    ])
  })

  it('renders the current global run policy', () => {
    const wrapper = mountSettings({
      policies: {
        global: {
          retry: { strategy: 'exp', max: 3, backoffMs: 250 },
          onError: 'skip-item',
          concurrency: 4,
        },
        nodes: { 'tool-1': { concurrency: 2 } },
      },
    })

    expect(select(wrapper, 'settings-policy-strategy').value).toBe('exp')
    expect(input(wrapper, 'settings-policy-retry-max').value).toBe('3')
    expect(input(wrapper, 'settings-policy-backoff-ms').value).toBe('250')
    expect(select(wrapper, 'settings-policy-on-error').value).toBe('skip-item')
    expect(input(wrapper, 'settings-policy-concurrency').value).toBe('4')
  })

  it('falls back to the built-in run policy defaults', () => {
    const wrapper = mountSettings()

    expect(select(wrapper, 'settings-policy-strategy').value).toBe('fixed')
    expect(input(wrapper, 'settings-policy-retry-max').value).toBe('0')
    expect(input(wrapper, 'settings-policy-backoff-ms').value).toBe('0')
    expect(select(wrapper, 'settings-policy-on-error').value).toBe('fail-run')
    expect(input(wrapper, 'settings-policy-concurrency').value).toBe('1')
  })

  it('emits a global policy patch that keeps per-node overrides', async () => {
    const nodes = { 'tool-1': { retry: { strategy: 'fixed', max: 2, backoffMs: 0 } } }
    const wrapper = mountSettings({
      policies: {
        global: {
          retry: { strategy: 'fixed', max: 3, backoffMs: 250 },
          onError: 'skip-item',
          concurrency: 4,
        },
        nodes,
      },
    })

    await wrapper.get('[data-testid="settings-policy-strategy"]').setValue('linear')

    expect(wrapper.emitted('change')).toEqual([
      [
        {
          policies: {
            global: {
              retry: { strategy: 'linear', max: 3, backoffMs: 250 },
              onError: 'skip-item',
              concurrency: 4,
            },
            nodes,
          },
        },
      ],
    ])
  })

  it('emits clamped numeric policy patches', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-testid="settings-policy-retry-max"]').setValue('5')
    await wrapper.get('[data-testid="settings-policy-concurrency"]').setValue('0')

    const emitted = wrapper.emitted('change') ?? []
    expect(emitted).toHaveLength(2)
    expect(emitted[0]?.[0]).toMatchObject({
      policies: { global: { retry: { max: 5, backoffMs: 0 } } },
    })
    expect(emitted[1]?.[0]).toMatchObject({
      policies: { global: { concurrency: 1 } },
    })
  })

  it('emits an on-error policy patch', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-testid="settings-policy-on-error"]').setValue('dead-letter')

    expect(wrapper.emitted('change')).toEqual([
      [
        {
          policies: {
            global: {
              retry: { strategy: 'fixed', max: 0, backoffMs: 0 },
              onError: 'dead-letter',
              concurrency: 1,
            },
          },
        },
      ],
    ])
  })

  it('emits reset from the reset button', async () => {
    const wrapper = mountSettings()
    await wrapper.get('[data-testid="settings-reset"]').trigger('click')
    expect(wrapper.emitted('reset')).toEqual([[]])
  })

  it('updates the displayed values when the settings prop changes', async () => {
    const wrapper = mountSettings()
    await wrapper.setProps({
      settings: settings({
        mode: 'flow',
        split: 30,
        sidebar: { collapsed: false, panel: null, explorer: { expanded: [] } },
        editor: { autosave: 'delay-5s' },
      }),
    })

    expect(select(wrapper, 'settings-mode').value).toBe('flow')
    expect(input(wrapper, 'settings-split').value).toBe('30')
    expect(select(wrapper, 'settings-autosave').value).toBe('delay-5s')
    expect(select(wrapper, 'settings-sidebar-panel').value).toBe('')
  })

  it('names where the settings live', () => {
    const wrapper = mountSettings()
    const storage = wrapper.get('[data-testid="settings-storage"]').text()
    expect(storage).toContain('.mt/ui-settings.json')
    expect(storage).toContain("localStorage['mt-ui-settings']")
  })
})

describe('SettingsView appearance', () => {
  afterEach(() => {
    document.documentElement.removeAttribute(THEME_ATTRIBUTE)
    localStorage.clear()
  })

  it('starts on light and offers both themes', () => {
    const wrapper = mountSettings()

    expect(input(wrapper, 'settings-theme-light').checked).toBe(true)
    expect(input(wrapper, 'settings-theme-dark').checked).toBe(false)
  })

  it('flips the document theme and stores the choice', async () => {
    const wrapper = mountSettings()

    await wrapper.get('[data-testid="settings-theme-dark"]').setValue()

    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(input(wrapper, 'settings-theme-dark').checked).toBe(true)
  })

  it('shows the admin URL read-only', () => {
    const wrapper = mountSettings()

    expect(wrapper.get('[data-testid="settings-admin-url"]').text()).toBe(window.location.origin)
  })
})
