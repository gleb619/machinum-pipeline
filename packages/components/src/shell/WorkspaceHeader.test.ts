import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { HOTKEYS } from '../lib/contract'
import WorkspaceHeader from './WorkspaceHeader.vue'

describe('WorkspaceHeader', () => {
  it('renders the three mode buttons in editor, split, flow order', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    const buttons = wrapper.findAll('[role="group"] button')
    expect(buttons.map((button) => button.text())).toEqual(['Editor', 'Split', 'Flow'])
    expect(buttons.map((button) => button.attributes('data-testid'))).toEqual([
      'mode-editor',
      'toolbar-toggle-graph',
      'mode-flow',
    ])
    expect(wrapper.find('[data-testid="mode-split"]').exists()).toBe(true)
  })

  it('marks exactly the active mode as pressed', () => {
    for (const mode of ['editor', 'split', 'flow'] as const) {
      const wrapper = mount(WorkspaceHeader, { props: { mode } })
      const selector =
        mode === 'split'
          ? 'button[data-testid="toolbar-toggle-graph"]'
          : `button[data-testid="mode-${mode}"]`
      expect(wrapper.get(selector).attributes('aria-pressed')).toBe('true')
      const pressed = wrapper
        .findAll('button')
        .filter((button) => button.attributes('aria-pressed') === 'true')
      expect(pressed).toHaveLength(1)
    }
  })

  it('keeps the legacy toolbar graph test id on the split button', async () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    const compat = wrapper.get('button[data-testid="toolbar-toggle-graph"]')
    expect(compat.attributes('aria-pressed')).toBe('false')
    await compat.trigger('click')
    expect(wrapper.emitted('select-mode')).toEqual([['split']])
  })

  it('emits the selected mode', async () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    await wrapper.get('button[data-testid="mode-flow"]').trigger('click')
    await wrapper.get('button[data-testid="mode-editor"]').trigger('click')
    expect(wrapper.emitted('select-mode')).toEqual([['flow'], ['editor']])
  })

  it('advertises the Alt+G cycle on the split button', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    const split = wrapper.get('button[data-testid="toolbar-toggle-graph"]')
    expect(split.attributes('aria-keyshortcuts')).toBe(HOTKEYS.toggleGraph)
    expect(split.attributes('title')).toBe(`Split (${HOTKEYS.toggleGraph})`)
  })

  it('places Explain and Arrange before the layout group', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'flow' } })
    const order = wrapper
      .findAll('header > button')
      .map((button) => button.attributes('data-testid'))
    expect(order).toEqual(['explain-button', 'workspace-header-auto-layout'])

    const group = wrapper.get('[role="group"][aria-label="Workspace layout"]')
    for (const id of ['explain-button', 'workspace-header-auto-layout']) {
      const button = wrapper.get(`[data-testid="${id}"]`)
      expect(
        button.element.compareDocumentPosition(group.element) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(button.find('svg').exists()).toBe(true)
    }

    expect(wrapper.get('[data-testid="explain-button"]').text()).toBe('Explain')
    expect(wrapper.get('[data-testid="workspace-header-auto-layout"]').text()).toBe('Arrange')
    expect(wrapper.get('[data-testid="explain-button"]').attributes('title')).toBe(
      'Explain the pipeline as JSON',
    )
    expect(wrapper.get('[data-testid="workspace-header-auto-layout"]').attributes('title')).toBe(
      'Auto-layout the flow',
    )
  })

  it('removes the Inspect and Install header entries', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'flow' } })
    expect(wrapper.find('[data-testid="inspect-button"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="install-button"]').exists()).toBe(false)
    expect(wrapper.emitted('inspect')).toBeUndefined()
    expect(wrapper.emitted('install')).toBeUndefined()
  })

  it('hides Arrange in editor mode and emits auto-layout otherwise', async () => {
    const editor = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    expect(editor.find('[data-testid="workspace-header-auto-layout"]').exists()).toBe(false)

    for (const mode of ['split', 'flow'] as const) {
      const wrapper = mount(WorkspaceHeader, { props: { mode } })
      const arrange = wrapper.get('[data-testid="workspace-header-auto-layout"]')
      expect(arrange.find('svg').exists()).toBe(true)
      await arrange.trigger('click')
      expect(wrapper.emitted('auto-layout')).toHaveLength(1)
    }
  })

  it('disables Explain until a pipeline is active', () => {
    const disabled = mount(WorkspaceHeader, { props: { mode: 'editor', canExplain: false } })
    expect(disabled.get('[data-testid="explain-button"]').attributes('disabled')).toBeDefined()

    const enabled = mount(WorkspaceHeader, {
      props: { mode: 'editor', canExplain: true },
    })
    expect(enabled.get('[data-testid="explain-button"]').attributes('disabled')).toBeUndefined()
  })

  it('emits explain and disables the button without an active pipeline', async () => {
    const enabled = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    await enabled.get('[data-testid="explain-button"]').trigger('click')
    expect(enabled.emitted('explain')).toHaveLength(1)

    const disabled = mount(WorkspaceHeader, {
      props: { mode: 'editor', canExplain: false },
    })
    expect(disabled.get('[data-testid="explain-button"]').attributes('disabled')).toBeDefined()
  })
})
