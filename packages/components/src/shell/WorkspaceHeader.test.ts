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

  it('places the Explain button immediately before the layout group', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    const explain = wrapper.get('[data-testid="explain-button"]')
    const group = wrapper.get('[role="group"][aria-label="Workspace layout"]')
    expect(
      explain.element.compareDocumentPosition(group.element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(explain.text()).toBe('Explain')
    expect(explain.find('svg').exists()).toBe(true)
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
