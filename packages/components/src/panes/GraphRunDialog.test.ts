import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { GraphToolArg } from '../graph/api'
import GraphRunDialog from './GraphRunDialog.vue'

const ARGS: GraphToolArg[] = [
  {
    name: 'lang',
    target: 'meta',
    type: 'string',
    required: true,
    description: 'Target language',
    default: 'en',
  },
  {
    name: 'strict',
    target: 'variable',
    type: 'boolean',
    description: 'Fail on warnings',
  },
]

interface DialogNode {
  name: string
  version?: string
  args?: GraphToolArg[]
}

function dialog(node: DialogNode = { name: 'translate', version: '2.1.0', args: [] }, open = true) {
  return mount(GraphRunDialog, { props: { node, pipelineName: 'books', open } })
}

describe('GraphRunDialog', () => {
  it('renders the node name, version and a field per argument with defaults', () => {
    const wrapper = dialog({ name: 'translate', version: '2.1.0', args: ARGS })

    expect(wrapper.get('[data-testid="graph-run-dialog"]').text()).toContain('Run translate v2.1.0')
    expect(
      (wrapper.get('[data-testid="graph-run-arg-lang"]').element as HTMLInputElement).value,
    ).toBe('en')
    expect(
      (wrapper.get('[data-testid="graph-run-arg-strict"]').element as HTMLInputElement).value,
    ).toBe('')
    expect(wrapper.get('[data-testid="graph-run-dialog"]').text()).toContain('meta/string')
    expect(wrapper.get('[data-testid="graph-run-dialog"]').text()).toContain('*')
    expect(wrapper.find('[data-testid="json-input-editor"]').exists()).toBe(false)
  })

  it('emits args and closes on submit', async () => {
    const wrapper = dialog({ name: 'translate', args: ARGS })

    await wrapper.get('[data-testid="graph-run-arg-lang"]').setValue('de')
    await wrapper.get('[data-testid="graph-run-arg-strict"]').setValue('true')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')

    expect(wrapper.emitted('run')).toEqual([[{ args: { lang: 'de', strict: 'true' } }]])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('falls back to the JSON editor seeded with the input exchange shape', async () => {
    const wrapper = dialog({ name: 'translate', args: [] })

    const textarea = wrapper.get('[data-testid="json-input-editor-textarea"]')
    expect((textarea.element as HTMLTextAreaElement).value).toBe(
      '{\n  "item": null,\n  "meta": {},\n  "variables": {}\n}',
    )
    await textarea.setValue('{"item":"hello","meta":{},"variables":{}}')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')

    expect(wrapper.emitted('run')).toEqual([
      [{ json: '{"item":"hello","meta":{},"variables":{}}' }],
    ])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('blocks submit and shows the inline error for invalid JSON', async () => {
    const wrapper = dialog({ name: 'translate', args: [] })

    await wrapper.get('[data-testid="json-input-editor-textarea"]').setValue('{ nope')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')

    expect(wrapper.emitted('run')).toBeUndefined()
    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(wrapper.get('[data-testid="json-input-error"]').text().length).toBeGreaterThan(0)
  })

  it('closes on Escape, backdrop and cancel', async () => {
    const escapeDialog = dialog()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(escapeDialog.emitted('update:open')).toEqual([[false]])

    const backdrop = dialog()
    await backdrop.get('[data-testid="graph-run-dialog-backdrop"]').trigger('click')
    expect(backdrop.emitted('update:open')).toEqual([[false]])

    const cancel = dialog()
    await cancel.get('[data-testid="graph-run-dialog-cancel"]').trigger('click')
    expect(cancel.emitted('update:open')).toEqual([[false]])
  })

  it('stays closed when the open prop is false', () => {
    const wrapper = dialog({ name: 'translate', args: [] }, false)
    expect(wrapper.find('[data-testid="graph-run-dialog"]').exists()).toBe(false)
  })
})
