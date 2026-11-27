import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { HOTKEYS } from '../lib/contract'
import type { EditorPaneHandle } from '../panes/types'
import WorkspaceHeader from './WorkspaceHeader.vue'

/** Minimal pane handle: the header only reads `footer` and calls the action methods. */
function stubEditor(): EditorPaneHandle {
  return {
    revealLine: vi.fn(),
    save: vi.fn().mockResolvedValue(undefined),
    revert: vi.fn(),
    format: vi.fn(),
    find: vi.fn(),
    problems: vi.fn(),
    footer: reactive({ dirty: true, saving: false, disabled: false, problems: 2, error: '' }),
  }
}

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

describe('WorkspaceHeader editor footer', () => {
  it('renders the editor footer inside the header when a pane handle is supplied', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor', editor: stubEditor() } })

    const header = wrapper.get('[data-testid="workspace-header"]')
    const footer = header.get('[data-testid="editor-footer"]')
    expect(footer.element.tagName).toBe('FOOTER')
    // Embedded variant: no own border/background, fills the free header space.
    expect(footer.classes()).not.toContain('border-t')
    expect(footer.classes()).not.toContain('bg-gray-100')
    expect(footer.classes()).toContain('flex-1')
    expect(header.get('[data-testid="editor-status"]').text()).toBe('Unsaved')
    expect(header.get('[data-testid="editor-problems-count"]').text()).toBe('2')
  })

  it('omits the footer without a pane handle and keeps the spacer', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor' } })
    expect(wrapper.find('[data-testid="editor-footer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="editor-status"]').exists()).toBe(false)
  })

  it('places the footer between the title and the header controls', () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor', editor: stubEditor() } })
    const footer = wrapper.get('[data-testid="editor-footer"]')
    const group = wrapper.get('[role="group"][aria-label="Workspace layout"]')
    expect(
      footer.element.compareDocumentPosition(group.element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('forwards every footer action to the pane handle', async () => {
    const editor = stubEditor()
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor', editor } })

    for (const id of [
      'editor-save',
      'editor-format',
      'editor-find',
      'editor-problems',
      'editor-revert',
    ]) {
      await wrapper.get(`[data-testid="${id}"]`).trigger('click')
    }

    expect(editor.save).toHaveBeenCalledTimes(1)
    expect(editor.format).toHaveBeenCalledTimes(1)
    expect(editor.find).toHaveBeenCalledTimes(1)
    expect(editor.problems).toHaveBeenCalledTimes(1)
    expect(editor.revert).toHaveBeenCalledTimes(1)
  })

  it('forwards the hints toggle and reflects the showHints prop', async () => {
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor', editor: stubEditor() } })
    const toggle = wrapper.get('[data-testid="editor-hints-toggle"]')
    expect(toggle.attributes('aria-pressed')).toBe('true')
    await toggle.trigger('click')
    expect(wrapper.emitted('toggle-hints')).toHaveLength(1)

    const off = mount(WorkspaceHeader, {
      props: { mode: 'editor', editor: stubEditor(), showHints: false },
    })
    expect(off.get('[data-testid="editor-hints-toggle"]').attributes('aria-pressed')).toBe('false')
  })

  it('tracks the reactive footer snapshot of the editor pane', async () => {
    const editor = stubEditor()
    const wrapper = mount(WorkspaceHeader, { props: { mode: 'editor', editor } })
    expect(wrapper.get('[data-testid="editor-status"]').text()).toBe('Unsaved')

    editor.footer.dirty = false
    await nextTick()
    expect(wrapper.get('[data-testid="editor-status"]').text()).toBe('Saved')

    editor.footer.saving = true
    await nextTick()
    expect(wrapper.get('[data-testid="editor-status"]').text()).toBe('Saving...')

    editor.footer.error = 'disk full'
    await nextTick()
    expect(wrapper.get('[data-testid="editor-save-error"]').text()).toBe('disk full')
  })
})
