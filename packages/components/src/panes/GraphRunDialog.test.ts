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

  it('places the Generate button left of Cancel and fills every arg with varying test values', async () => {
    const wrapper = dialog({ name: 'translate', args: ARGS })
    const footer = wrapper.get('[data-testid="graph-run-dialog"] footer')
    const order = (footer.element as HTMLElement).children
    expect(order[0]?.getAttribute('data-testid')).toBe('graph-run-generate')
    expect(order[1]?.getAttribute('data-testid')).toBe('graph-run-dialog-cancel')

    const generate = wrapper.get('[data-testid="graph-run-generate"]')
    await generate.trigger('click')
    const first = {
      lang: (wrapper.get('[data-testid="graph-run-arg-lang"]').element as HTMLInputElement).value,
      strict: (wrapper.get('[data-testid="graph-run-arg-strict"]').element as HTMLInputElement)
        .value,
    }
    expect(first.lang.length).toBeGreaterThan(0)
    expect(first.lang).not.toBe('en')
    expect(['true', 'false']).toContain(first.strict)

    await generate.trigger('click')
    const second = {
      lang: (wrapper.get('[data-testid="graph-run-arg-lang"]').element as HTMLInputElement).value,
      strict: (wrapper.get('[data-testid="graph-run-arg-strict"]').element as HTMLInputElement)
        .value,
    }
    expect(second.lang).not.toBe(first.lang)
    expect(second.strict).not.toBe(first.strict)
  })

  it('generates type-shaped values for numbers, urls, json, arrays and id-like fields', async () => {
    const typed: GraphToolArg[] = [
      { name: 'count', target: 'meta', type: 'integer', description: 'Count' },
      { name: 'endpoint', target: 'meta', type: 'url', description: 'URL' },
      { name: 'options', target: 'meta', type: 'json', description: 'Options' },
      { name: 'tags', target: 'meta', type: 'array', description: 'Tags' },
      { name: 'chapterId', target: 'variable', type: 'string', description: 'Chapter id' },
      { name: 'notes', target: 'item', type: 'markdown', description: 'Notes' },
    ]
    const wrapper = dialog({ name: 'typed', args: typed })
    await wrapper.get('[data-testid="graph-run-generate"]').trigger('click')

    const value = (name: string) =>
      (wrapper.get(`[data-testid="graph-run-arg-${name}"]`).element as HTMLInputElement).value

    expect(Number.isInteger(Number(value('count')))).toBe(true)
    expect(value('endpoint')).toMatch(/^https:\/\/example\.com\//)
    expect(() => JSON.parse(value('options'))).not.toThrow()
    expect(Array.isArray(JSON.parse(value('tags')))).toBe(true)
    expect(value('chapterId')).toMatch(/^chapter-id-[a-z]+-\d+$/)
    expect(value('notes').split(' ').length).toBeGreaterThan(2)
  })

  it('fills the JSON editor with a distinct, parseable sample exchange when there are no args', async () => {
    const wrapper = dialog({ name: 'translate', args: [] })
    const generate = wrapper.get('[data-testid="graph-run-generate"]')
    const textarea = () => wrapper.get('[data-testid="json-input-editor-textarea"]')

    await generate.trigger('click')
    const first = (textarea().element as HTMLTextAreaElement).value
    const parsed = JSON.parse(first) as { item: string; meta: { chapterId: string } }
    expect(parsed.meta.chapterId).toBe('gen-1')
    expect(parsed.item.length).toBeGreaterThan(0)

    await generate.trigger('click')
    const second = (textarea().element as HTMLTextAreaElement).value
    expect(second).not.toBe(first)
    expect((JSON.parse(second) as { meta: { chapterId: string } }).meta.chapterId).toBe('gen-2')
    expect(wrapper.find('[data-testid="json-input-error"]').exists()).toBe(false)

    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    expect(wrapper.emitted('run')).toEqual([[{ json: second }]])
  })

  it('renders as a right-side drawer with a brief node/version/pipeline/args block', () => {
    const wrapper = mount(GraphRunDialog, {
      props: {
        node: { name: 'translate', version: '2.1.0', args: ARGS },
        pipelineName: 'books',
        container: 'practical-stats',
        open: true,
      },
    })

    const drawer = wrapper.get('[data-testid="graph-run-dialog"]')
    expect(drawer.classes()).toEqual(
      expect.arrayContaining(['h-full', 'w-[420px]', 'max-w-[92vw]']),
    )
    expect(
      wrapper.get('[data-testid="graph-run-dialog"]').element.parentElement?.className,
    ).toContain('justify-end')

    const brief = wrapper.get('[data-testid="graph-run-dialog-brief"]')
    expect(brief.text()).toContain('translate')
    expect(wrapper.get('[data-testid="graph-run-dialog-brief-node"]').text()).toBe('translate')
    expect(wrapper.get('[data-testid="graph-run-dialog-brief-version"]').text()).toBe('2.1.0')
    expect(wrapper.get('[data-testid="graph-run-dialog-brief-container"]').text()).toBe(
      'practical-stats',
    )
    expect(wrapper.get('[data-testid="graph-run-dialog-brief-args"]').text()).toBe('2 args')
  })

  it('offers a Details button next to Run only for a tool node and gates it on a result', async () => {
    const plain = dialog({ name: 'translate', args: [] })
    expect(plain.find('[data-testid="graph-run-dialog-details"]').exists()).toBe(false)

    const pending = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: [] }, open: true, showDetails: true },
    })
    const button = pending.get('[data-testid="graph-run-dialog-details"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('title')).toBe('Run the tool first')
    await button.trigger('click')
    expect(pending.emitted('details')).toBeUndefined()

    // The button sits immediately before Run (after Generate and Cancel).
    const footer = pending.get('[data-testid="graph-run-dialog"] footer')
    const order = [...(footer.element as HTMLElement).children].map((child) =>
      child.getAttribute('data-testid'),
    )
    expect(order).toEqual([
      'graph-run-generate',
      'graph-run-dialog-cancel',
      'graph-run-dialog-details',
      'graph-run-dialog-submit',
    ])
  })

  it('emits details once a tool run produced a result', async () => {
    const wrapper = mount(GraphRunDialog, {
      props: {
        node: { name: 'translate', args: [] },
        open: true,
        showDetails: true,
        detailsEnabled: true,
      },
    })
    const button = wrapper.get('[data-testid="graph-run-dialog-details"]')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('title')).toBe('Open the tool run details')

    await button.trigger('click')
    expect(wrapper.emitted('details')).toEqual([[]])
  })

  it('stays closed when the open prop is false', () => {
    const wrapper = dialog({ name: 'translate', args: [] }, false)
    expect(wrapper.find('[data-testid="graph-run-dialog"]').exists()).toBe(false)
  })
})
