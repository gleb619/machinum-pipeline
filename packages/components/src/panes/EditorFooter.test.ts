import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import EditorFooter from './EditorFooter.vue'
import { EDITOR_TEXT } from './editor-text'

describe('EditorFooter', () => {
  it('uses the 24 px status-bar row language', () => {
    const wrapper = mount(EditorFooter)
    const footer = wrapper.get('[data-testid="editor-footer"]')
    expect(footer.element.tagName).toBe('FOOTER')
    for (const className of ['h-6', 'shrink-0', 'border-t', 'bg-gray-100', 'text-[11px]']) {
      expect(footer.classes()).toContain(className)
    }
    expect(footer.attributes('role')).toBe('toolbar')
  })

  it('shows Saved when clean and Unsaved when dirty', async () => {
    const wrapper = mount(EditorFooter)
    expect(wrapper.get('[data-testid="editor-status"]').text()).toBe(EDITOR_TEXT.saved)

    await wrapper.setProps({ dirty: true })
    expect(wrapper.get('[data-testid="editor-status"]').text()).toBe(EDITOR_TEXT.unsaved)
    expect(wrapper.get('[data-testid="editor-status"]').classes()).toContain('text-amber-600')
  })

  it('shows Saving... while a write is in flight', () => {
    const wrapper = mount(EditorFooter, { props: { dirty: true, saving: true } })
    expect(wrapper.get('[data-testid="editor-status"]').text()).toBe(EDITOR_TEXT.saving)
  })

  it('exposes one test id per editor action and the marker count', () => {
    const wrapper = mount(EditorFooter, { props: { problems: 4 } })
    for (const id of [
      'editor-save',
      'editor-format',
      'editor-find',
      'editor-problems',
      'editor-revert',
      'editor-hints-toggle',
    ]) {
      expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(true)
    }
    expect(wrapper.get('[data-testid="editor-problems-count"]').text()).toBe('4')
  })

  it('disables Save/Revert without edits and all actions while loading', async () => {
    const clean = mount(EditorFooter)
    expect(clean.get('[data-testid="editor-save"]').attributes('disabled')).toBeDefined()
    expect(clean.get('[data-testid="editor-revert"]').attributes('disabled')).toBeDefined()
    expect(clean.get('[data-testid="editor-format"]').attributes('disabled')).toBeUndefined()

    const loading = mount(EditorFooter, { props: { disabled: true } })
    expect(loading.get('[data-testid="editor-format"]').attributes('disabled')).toBeDefined()
    expect(loading.get('[data-testid="editor-find"]').attributes('disabled')).toBeDefined()
  })

  it('emits each action from its button', async () => {
    const wrapper = mount(EditorFooter, { props: { dirty: true, problems: 1 } })
    await wrapper.get('[data-testid="editor-save"]').trigger('click')
    await wrapper.get('[data-testid="editor-format"]').trigger('click')
    await wrapper.get('[data-testid="editor-find"]').trigger('click')
    await wrapper.get('[data-testid="editor-problems"]').trigger('click')
    await wrapper.get('[data-testid="editor-revert"]').trigger('click')

    expect(wrapper.emitted('save')).toHaveLength(1)
    expect(wrapper.emitted('format')).toHaveLength(1)
    expect(wrapper.emitted('find')).toHaveLength(1)
    expect(wrapper.emitted('problems')).toHaveLength(1)
    expect(wrapper.emitted('revert')).toHaveLength(1)
  })

  it('no longer offers the always-disabled Replay button', () => {
    const wrapper = mount(EditorFooter, { props: { hasStep: true } })
    expect(wrapper.find('[data-testid="editor-replay"]').exists()).toBe(false)
    // The pane's CodeLens rows own Run/Replay now; the footer keeps only buffer actions.
    const ids = wrapper
      .findAll('[data-testid^="editor-"]')
      .filter((node) => node.element.tagName === 'BUTTON')
      .map((node) => node.attributes('data-testid'))
    expect(ids).toEqual([
      'editor-save',
      'editor-format',
      'editor-find',
      'editor-problems',
      'editor-revert',
      'editor-hints-toggle',
    ])
  })

  it('toggles the run hints from the button right after Revert', async () => {
    const wrapper = mount(EditorFooter)
    const toggle = wrapper.get('[data-testid="editor-hints-toggle"]')
    expect(
      wrapper.get('[data-testid="editor-revert"]').element.compareDocumentPosition(toggle.element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(toggle.attributes('aria-pressed')).toBe('true')
    expect(toggle.attributes('title')).toBe('Hide run hints')
    expect(toggle.attributes('aria-label')).toBe('Hide run hints')
    expect(toggle.classes()).toContain('bg-gray-200')

    await toggle.trigger('click')
    expect(wrapper.emitted('toggle-hints')).toHaveLength(1)

    const off = mount(EditorFooter, { props: { hints: false } })
    const offToggle = off.get('[data-testid="editor-hints-toggle"]')
    expect(offToggle.attributes('aria-pressed')).toBe('false')
    expect(offToggle.attributes('title')).toBe('Show run hints')
    expect(offToggle.classes()).not.toContain('bg-gray-200')
  })

  it('drops its own chrome and fills the row when embedded in the workspace header', () => {
    const wrapper = mount(EditorFooter, { props: { embedded: true } })
    const footer = wrapper.get('[data-testid="editor-footer"]')
    expect(footer.classes()).toContain('h-6')
    expect(footer.classes()).toContain('flex-1')
    expect(footer.classes()).toContain('min-w-0')
    expect(footer.classes()).not.toContain('border-t')
    expect(footer.classes()).not.toContain('bg-gray-100')
    expect(footer.classes()).not.toContain('shrink-0')
  })

  it('shows a truncated save error with the full text in the title', () => {
    const wrapper = mount(EditorFooter, { props: { error: 'EACCES: permission denied' } })
    const error = wrapper.get('[data-testid="editor-save-error"]')
    expect(error.text()).toBe('EACCES: permission denied')
    expect(error.attributes('title')).toBe('EACCES: permission denied')
    expect(error.attributes('role')).toBe('alert')
  })
})
