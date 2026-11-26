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
      'editor-run',
      'editor-replay',
      'editor-save',
      'editor-format',
      'editor-find',
      'editor-problems',
      'editor-revert',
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

  it('places Run and Replay before Save with the shared shortcuts in their titles', () => {
    const wrapper = mount(EditorFooter, { props: { hasStep: true } })
    const buttons = wrapper
      .findAll('[data-testid^="editor-"]')
      .filter((node) => node.element.tagName === 'BUTTON')
    const ids = buttons.map((node) => node.attributes('data-testid'))
    expect(ids.indexOf('editor-run')).toBeLessThan(ids.indexOf('editor-save'))
    expect(ids.indexOf('editor-replay')).toBeLessThan(ids.indexOf('editor-save'))
    expect(wrapper.get('[data-testid="editor-run"]').text()).toBe('▶ Run')
    expect(wrapper.get('[data-testid="editor-run"]').attributes('title')).toBe(
      'Run step (Ctrl+Enter)',
    )
    expect(wrapper.get('[data-testid="editor-replay"]').text()).toBe('↻ Replay')
    expect(wrapper.get('[data-testid="editor-replay"]').attributes('title')).toBe(
      'Replay to this step (Ctrl+Shift+Enter)',
    )
  })

  it('disables Run/Replay without a cursor step or while loading or saving', async () => {
    const noStep = mount(EditorFooter)
    expect(noStep.get('[data-testid="editor-run"]').attributes('disabled')).toBeDefined()
    expect(noStep.get('[data-testid="editor-replay"]').attributes('disabled')).toBeDefined()

    const enabled = mount(EditorFooter, { props: { hasStep: true } })
    expect(enabled.get('[data-testid="editor-run"]').attributes('disabled')).toBeUndefined()
    expect(enabled.get('[data-testid="editor-replay"]').attributes('disabled')).toBeUndefined()

    await enabled.setProps({ saving: true })
    expect(enabled.get('[data-testid="editor-run"]').attributes('disabled')).toBeDefined()
    expect(enabled.get('[data-testid="editor-replay"]').attributes('disabled')).toBeDefined()

    await enabled.setProps({ saving: false, disabled: true })
    expect(enabled.get('[data-testid="editor-run"]').attributes('disabled')).toBeDefined()
    expect(enabled.get('[data-testid="editor-replay"]').attributes('disabled')).toBeDefined()
  })

  it('forwards Run/Replay clicks', async () => {
    const wrapper = mount(EditorFooter, { props: { hasStep: true } })
    await wrapper.get('[data-testid="editor-run"]').trigger('click')
    await wrapper.get('[data-testid="editor-replay"]').trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
    expect(wrapper.emitted('replay')).toHaveLength(1)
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
