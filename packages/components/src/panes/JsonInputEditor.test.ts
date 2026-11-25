import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import JsonInputEditor from './JsonInputEditor.vue'

function editor(value = '{}') {
  return mount(JsonInputEditor, { props: { modelValue: value } })
}

describe('JsonInputEditor', () => {
  it('renders a line-number gutter and the current value', () => {
    const wrapper = editor('{\n  "item": null\n}')
    expect(wrapper.get('[data-testid="json-input-editor"]').text()).toContain('1')
    expect(wrapper.get('[data-testid="json-input-editor"]').text()).toContain('3')
    expect(
      (wrapper.get('[data-testid="json-input-editor-textarea"]').element as HTMLTextAreaElement)
        .value,
    ).toBe('{\n  "item": null\n}')
  })

  it('emits update:modelValue on input', async () => {
    const wrapper = editor()
    await wrapper.get('[data-testid="json-input-editor-textarea"]').setValue('{"a":1}')
    expect(wrapper.emitted('update:modelValue')).toEqual([['{"a":1}']])
  })

  it('shows a red inline error on invalid JSON blur and clears it when valid', async () => {
    const wrapper = editor('{')
    expect(wrapper.find('[data-testid="json-input-error"]').exists()).toBe(false)

    await wrapper.get('[data-testid="json-input-editor-textarea"]').trigger('blur')
    expect(wrapper.get('[data-testid="json-input-error"]').text().length).toBeGreaterThan(0)

    await wrapper.setProps({ modelValue: '{"ok":true}' })
    await wrapper.get('[data-testid="json-input-editor-textarea"]').trigger('blur')
    expect(wrapper.find('[data-testid="json-input-error"]').exists()).toBe(false)
  })

  it('exposes validate() for the run button', async () => {
    const wrapper = editor('{')
    expect((wrapper.vm as unknown as { validate: () => boolean }).validate()).toBe(false)
    await wrapper.setProps({ modelValue: '[]' })
    expect((wrapper.vm as unknown as { validate: () => boolean }).validate()).toBe(true)
  })
})
