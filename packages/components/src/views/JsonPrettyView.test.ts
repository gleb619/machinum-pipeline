import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import JsonPrettyView from './JsonPrettyView.vue'

const VALUE = {
  name: 'chapter one',
  count: 3,
  ok: true,
  nothing: null,
  tags: ['a', 'b'],
  nested: { deep: { deeper: 1 } },
}

function pretty(value: unknown = VALUE, extra: Record<string, unknown> = {}) {
  return mount(JsonPrettyView, { props: { value, ...extra } })
}

describe('JsonPrettyView', () => {
  it('renders objects as a <dl> with key/value rows and typed leaves', () => {
    const wrapper = pretty()
    const root = wrapper.get('[data-testid="json-pretty"]')

    expect(root.find('[data-testid="json-pretty-object"]').element.tagName).toBe('DL')
    expect(root.findAll('[data-testid="json-pretty-key"]').map((node) => node.text())).toEqual(
      expect.arrayContaining(['name:', 'count:', 'ok:', 'nothing:', 'tags:']),
    )
    const values = root.findAll('[data-testid="json-pretty-value"]')
    expect(values.some((node) => node.text() === '"chapter one"')).toBe(true)
    expect(
      values.some((node) => node.text() === '3' && node.attributes('data-kind') === 'number'),
    ).toBe(true)
    expect(values.some((node) => node.text() === 'true')).toBe(true)
    expect(values.some((node) => node.text() === 'null')).toBe(true)
    expect(values.find((node) => node.text() === '"chapter one"')?.classes()).toEqual(
      expect.arrayContaining(['text-emerald-700']),
    )
  })

  it('renders arrays as an ordered list', () => {
    const wrapper = pretty()
    const list = wrapper.get('[data-testid="json-pretty-array"]')
    expect(list.element.tagName).toBe('OL')
    expect(list.findAll('li')).toHaveLength(2)
    expect(list.text()).toContain('"a"')
  })

  it('summarises branches and collapses below the expand depth', () => {
    const wrapper = pretty()
    const summaries = wrapper
      .findAll('[data-testid="json-pretty-summary"]')
      .map((node) => node.text())

    expect(summaries).toContain('{6}')
    expect(summaries).toContain('[2]')
    // `nested.deep` sits at depth 2, so it starts collapsed and its leaf is not rendered.
    expect(wrapper.text()).not.toContain('deeper')
    const collapsed = wrapper
      .findAll('[data-testid="json-pretty-toggle"]')
      .find((node) => node.attributes('aria-expanded') === 'false')
    expect(collapsed).toBeDefined()
    collapsed?.trigger('click')
  })

  it('truncates long strings until the reader expands them', async () => {
    const wrapper = pretty('x'.repeat(200))
    const leaf = wrapper.get('[data-testid="json-pretty-value"]')
    expect(leaf.text().length).toBeLessThan(170)
    expect(leaf.text().endsWith('…')).toBe(true)

    await wrapper.get('[data-testid="json-pretty-expand"]').trigger('click')
    expect(wrapper.get('[data-testid="json-pretty-value"]').text().length).toBeGreaterThan(190)
  })

  it('handles primitives and empty containers', () => {
    expect(pretty('hello').get('[data-testid="json-pretty-value"]').text()).toBe('"hello"')
    expect(pretty(42).get('[data-testid="json-pretty-value"]').text()).toBe('42')
    expect(pretty(null).get('[data-testid="json-pretty-value"]').text()).toBe('null')
    expect(pretty({}).get('[data-testid="json-pretty-empty"]').text()).toBe('empty')
    expect(pretty([]).get('[data-testid="json-pretty-summary"]').text()).toBe('[]')
  })
})
