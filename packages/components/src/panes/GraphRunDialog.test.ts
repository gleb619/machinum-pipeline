import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import type { GraphToolArg } from '../graph/api'
import type { ToolRunResult } from '../lib/api'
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

const RESULT: ToolRunResult = {
  id: 'tool-abc',
  toolName: 'translate',
  pipelineId: 'books',
  toolVersion: '2.1.0',
  output: { id: 'ex-1', variables: [{ name: 'lang', value: 'de' }] },
  durationMs: 7,
  inputBytes: 42,
  outputBytes: 128,
  logCount: 2,
  logs: ['2026-01-01T00:00:00.000Z [INFO] translating', '2026-01-01T00:00:00.100Z [INFO] done'],
}

interface DialogNode {
  name: string
  version?: string
  args?: GraphToolArg[]
}

function dialog(node: DialogNode = { name: 'translate', version: '2.1.0', args: [] }, open = true) {
  return mount(GraphRunDialog, { props: { node, pipelineName: 'books', open } })
}

beforeEach(() => {
  localStorage.clear()
})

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

  it('emits args and keeps the drawer open in a pending state', async () => {
    const wrapper = dialog({ name: 'translate', args: ARGS })

    await wrapper.get('[data-testid="graph-run-arg-lang"]').setValue('de')
    await wrapper.get('[data-testid="graph-run-arg-strict"]').setValue('true')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')

    expect(wrapper.emitted('run')).toEqual([[{ args: { lang: 'de', strict: 'true' } }]])
    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('waiting')
    expect(wrapper.get('[data-testid="graph-run-dialog-pending"]').text()).toContain('Starting')
    expect(wrapper.find('[data-testid="graph-run-dialog-details"]').exists()).toBe(false)
  })

  it('switches phase 1 to phase 2 in place once the parent supplies a result', async () => {
    const wrapper = dialog({ name: 'translate', args: ARGS })
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-run-dialog-summary"]').exists()).toBe(false)

    await wrapper.setProps({ result: RESULT })

    const dialogEl = wrapper.get('[data-testid="graph-run-dialog"]')
    expect(dialogEl.attributes('data-phase')).toBe('result')
    expect(wrapper.find('[data-testid="graph-run-dialog-pending"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-run-dialog-summary"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="graph-run-summary-tool"]').text()).toBe('translate')
    expect(wrapper.get('[data-testid="graph-run-summary-version"]').text()).toBe('2.1.0')
    expect(wrapper.get('[data-testid="graph-run-summary-pipeline"]').text()).toBe('books')
    expect(wrapper.get('[data-testid="graph-run-summary-duration"]').text()).toBe('7ms')
    expect(wrapper.get('[data-testid="graph-run-summary-input-bytes"]').text()).toBe('42 B')
    expect(wrapper.get('[data-testid="graph-run-summary-output-bytes"]').text()).toBe('128 B')
    expect(wrapper.get('[data-testid="graph-run-summary-logs"]').text()).toBe('2')
    expect(wrapper.get('[data-testid="graph-run-summary-run"]').text()).toBe('tool-abc')

    // The tab view renders in the drawer (compact: no page header).
    const view = wrapper.get('[data-testid="graph-run-dialog"] [data-testid="tool-run-view"]')
    expect(view.text()).toContain('Output exchange')
    expect(wrapper.find('[data-testid="tool-run-duration"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="tool-run-output"]').text()).toContain('ex-1')
  })

  it('shows the drawer-scoped input exchange in the inline tool run view', async () => {
    const wrapper = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: ARGS }, open: true },
    })
    await wrapper.get('[data-testid="graph-run-arg-lang"]').setValue('de')
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    await wrapper.setProps({ result: RESULT })

    const input = JSON.parse(wrapper.get('[data-testid="tool-run-input"]').text()) as {
      meta: { lang: string }
      item?: string
    }
    expect(input.meta.lang).toBe('de')
  })

  it('renders a failure in place and offers Again/Close only', async () => {
    const wrapper = dialog({ name: 'translate', args: [] })
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    await wrapper.setProps({ error: "Tool 'translate' failed: kaboom" })

    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('result')
    expect(wrapper.get('[data-testid="graph-run-dialog-error"]').text()).toContain('kaboom')
    expect(wrapper.find('[data-testid="graph-run-dialog-summary"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-run-dialog-details"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-run-dialog-again"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="graph-run-dialog-done"]').exists()).toBe(true)
  })

  it('returns to phase 1 through Again and resets when the node changes', async () => {
    const wrapper = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: ARGS }, open: true, result: RESULT },
    })
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('result')

    await wrapper.get('[data-testid="graph-run-dialog-again"]').trigger('click')
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('form')
    expect(wrapper.find('[data-testid="graph-run-dialog-summary"]').exists()).toBe(false)
    // Values survive the round-trip so a retry is one edit away.
    expect(
      (wrapper.get('[data-testid="graph-run-arg-lang"]').element as HTMLInputElement).value,
    ).toBe('en')

    await wrapper.setProps({ result: null })
    await wrapper.setProps({ node: { name: 'summarize', args: [] } })
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('form')
    expect(wrapper.find('[data-testid="json-input-editor"]').exists()).toBe(true)
  })

  it('closes through the phase-2 Close button', async () => {
    const wrapper = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: [] }, open: true, result: RESULT },
    })
    await wrapper.get('[data-testid="graph-run-dialog-done"]').trigger('click')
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
    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('waiting')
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
    const order = [...(footer.element as HTMLElement).children].map((child) =>
      child.getAttribute('data-testid'),
    )
    expect(order).toEqual([
      'graph-run-generate',
      'graph-run-dialog-cancel',
      'graph-run-dialog-submit',
    ])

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

  it('cycles the drawer width from the header', async () => {
    const wrapper = dialog({ name: 'translate', args: ARGS })
    const drawer = wrapper.get('[data-testid="graph-run-dialog"]')
    expect(drawer.classes()).toContain('w-[480px]')

    await wrapper.get('[data-testid="drawer-size-toggle"]').trigger('click')
    expect(drawer.classes()).toContain('w-1/2')
    expect(localStorage.getItem('mt-drawer-size:graph-run')).toBe('xl')
  })

  it('opens in the form phase; another node means a fresh instance, not a reset callback', async () => {
    const wrapper = dialog({ name: 'translate', version: '2.1.0', args: ARGS })

    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('form')
    expect(
      (wrapper.get('[data-testid="graph-run-arg-lang"]').element as HTMLInputElement).value,
    ).toBe('en')

    await wrapper.get('[data-testid="graph-run-arg-lang"]').setValue('de')
    await wrapper.setProps({ open: false })
    expect(wrapper.find('[data-testid="graph-run-dialog"]').exists()).toBe(false)

    // GraphPane keys the drawer by node identity (T469), so switching nodes mounts a form seeded
    // from the new node's args instead of mutating the old one.
    const next = dialog({ name: 'summarize', version: '1.0.0', args: ARGS })
    expect(next.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('form')
    expect((next.get('[data-testid="graph-run-arg-lang"]').element as HTMLInputElement).value).toBe(
      'en',
    )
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
    // Default drawer mode `md`; the header toggle cycles sm → md → xl.
    expect(drawer.classes()).toEqual(
      expect.arrayContaining(['h-full', 'w-[480px]', 'max-w-[94vw]']),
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

  it('offers Details only in phase 2 and emits details to open the run tab', async () => {
    const form = dialog({ name: 'translate', args: [] })
    expect(form.find('[data-testid="graph-run-dialog-details"]').exists()).toBe(false)
    expect(form.find('[data-testid="graph-run-dialog-again"]').exists()).toBe(false)

    const wrapper = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: [] }, open: true, result: RESULT },
    })
    const footer = wrapper.get('[data-testid="graph-run-dialog"] footer')
    expect(
      [...(footer.element as HTMLElement).children].map((child) =>
        child.getAttribute('data-testid'),
      ),
    ).toEqual(['graph-run-dialog-again', 'graph-run-dialog-details', 'graph-run-dialog-done'])

    const button = wrapper.get('[data-testid="graph-run-dialog-details"]')
    expect(button.attributes('disabled')).toBeUndefined()
    await button.trigger('click')
    expect(wrapper.emitted('details')).toEqual([[]])
    // The drawer never opens the tab itself: the parent does.
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(true)
  })

  it('stays closed when the open prop is false', () => {
    const wrapper = dialog({ name: 'translate', args: [] }, false)
    expect(wrapper.find('[data-testid="graph-run-dialog"]').exists()).toBe(false)
  })

  it('clears the previous phase-2 block on Again and does not resurface it on re-submit', async () => {
    const wrapper = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: ARGS }, open: true, result: RESULT },
    })
    await wrapper.get('[data-testid="graph-run-dialog-again"]').trigger('click')

    // Again drops every phase-2 artefact at once.
    expect(wrapper.find('[data-testid="graph-run-dialog-summary"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-run-dialog-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-run-dialog-pending"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="tool-run-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('form')

    // Re-submitting while the parent still holds the old result shows `pending`, not the old one.
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('waiting')
    expect(wrapper.find('[data-testid="graph-run-dialog-pending"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="graph-run-dialog-summary"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="graph-run-dialog-error"]').exists()).toBe(false)

    // A genuinely new result (new id) brings phase 2 back.
    await wrapper.setProps({ result: { ...RESULT, id: 'tool-next' } })
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('result')
    expect(wrapper.get('[data-testid="graph-run-summary-run"]').text()).toBe('tool-next')
  })

  it('does not let a stale error resurface after Again', async () => {
    const wrapper = dialog({ name: 'translate', args: [] })
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    await wrapper.setProps({ error: 'boom' })
    expect(wrapper.find('[data-testid="graph-run-dialog-error"]').exists()).toBe(true)

    await wrapper.get('[data-testid="graph-run-dialog-again"]').trigger('click')
    expect(wrapper.find('[data-testid="graph-run-dialog-error"]').exists()).toBe(false)
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('waiting')
    expect(wrapper.find('[data-testid="graph-run-dialog-pending"]').exists()).toBe(true)
  })

  it('renders the Again arrow as a glyph, never as a literal escape', async () => {
    const wrapper = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: ARGS }, open: true, result: RESULT },
    })
    const again = wrapper.get('[data-testid="graph-run-dialog-again"]')
    expect(again.text()).toContain('←')
    expect(wrapper.html()).not.toMatch(/\\u[0-9a-fA-F]{4}/)
  })

  it('hides the inline ToolRunView Again in the drawer and keeps the dialog Again', async () => {
    const wrapper = mount(GraphRunDialog, {
      props: { node: { name: 'translate', args: ARGS }, open: true, result: RESULT },
    })
    expect(wrapper.find('[data-testid="tool-run-again"]').exists()).toBe(false)
    await wrapper.get('[data-testid="graph-run-dialog-again"]').trigger('click')

    expect(wrapper.get('[data-testid="graph-run-dialog"]').attributes('data-phase')).toBe('form')
    expect(wrapper.emitted('run')).toBeUndefined()
  })

  it('keeps the pending glyph as a real ellipsis', async () => {
    const wrapper = dialog({ name: 'translate', args: [] })
    await wrapper.get('[data-testid="graph-run-dialog-submit"]').trigger('click')
    const pending = wrapper.get('[data-testid="graph-run-dialog-pending"]')
    expect(pending.text()).toContain('Starting…')
    expect(pending.text()).not.toContain('\\u')
  })
})
