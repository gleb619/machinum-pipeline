import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import JsonTreeView from './JsonTreeView.vue'

const VALUE = {
  name: 'chapter one',
  count: 3,
  ok: true,
  nothing: null,
  tags: ['a', 'b'],
  nested: { deep: { deeper: 1 } },
}

function tree(value: unknown = VALUE, extra: Record<string, unknown> = {}) {
  return mount(JsonTreeView, { props: { value, ...extra } })
}

function keys(wrapper: ReturnType<typeof tree>): string[] {
  return wrapper.findAll('[data-testid="json-tree-key"]').map((node) => node.text())
}

describe('JsonTreeView', () => {
  it('renders keys and typed leaves for a nested object', () => {
    const wrapper = tree()
    const text = wrapper.get('[data-testid="json-tree"]').text()

    expect(text).toContain('name:')
    expect(text).toContain('"chapter one"')
    expect(text).toContain('3')
    expect(text).toContain('true')
    expect(text).toContain('null')
    expect(
      wrapper.get('[data-testid="json-tree"]').findAll('[data-testid="json-tree-row"]').length,
    ).toBeGreaterThan(5)
  })

  it('summarises arrays and objects by entry count', () => {
    const wrapper = tree()
    const rows = wrapper.findAll('[data-testid="json-tree-row"]')
    const summaries = wrapper
      .findAll('[data-testid="json-tree-summary"]')
      .map((node) => node.text())

    expect(rows.length).toBeGreaterThan(5)
    expect(summaries).toContain('{6}')
    expect(summaries).toContain('[2]')
    expect(summaries).toContain('{1}')
  })

  it('starts expanded two levels deep and keeps deeper branches collapsed', () => {
    const wrapper = tree()

    expect(keys(wrapper)).toContain('nested:')
    expect(keys(wrapper)).toContain('deep:')
    // `nested.deep` is depth 2, below the default expandDepth of 2.
    expect(keys(wrapper)).not.toContain('deeper:')
    const toggle = wrapper
      .findAll('[data-testid="json-tree-toggle"]')
      .find((node) => node.attributes('aria-expanded') === 'false')
    expect(toggle).toBeDefined()
  })

  it('collapses and expands a branch on toggle', async () => {
    const wrapper = tree()
    const root = wrapper.findAll('[data-testid="json-tree-toggle"]')[0]
    expect(root?.attributes('aria-expanded')).toBe('true')

    await root?.trigger('click')
    expect(wrapper.findAll('[data-testid="json-tree-key"]').length).toBe(0)
    expect(wrapper.get('[data-testid="json-tree"]').text()).toContain('{6}')

    await wrapper.findAll('[data-testid="json-tree-toggle"]')[0]?.trigger('click')
    expect(keys(wrapper)).toContain('name:')
  })

  it('truncates long strings until expanded', async () => {
    const long = 'x'.repeat(200)
    const wrapper = tree({ note: long })

    const leaf = wrapper.findAll('[data-testid="json-tree-leaf"]')[0]
    expect(leaf?.text()).toContain('\u2026')
    expect(leaf?.text().length).toBeLessThan(long.length)

    await wrapper.get('[data-testid="json-tree-expand"]').trigger('click')
    const expanded = wrapper.findAll('[data-testid="json-tree-leaf"]')[0]
    expect(expanded?.text()).toBe(JSON.stringify(long))
  })

  it('marks an empty object and an empty array', () => {
    const wrapper = tree({ empty: {}, list: [] })
    expect(wrapper.findAll('[data-testid="json-tree-empty"]').length).toBe(2)
    expect(wrapper.findAll('[data-testid="json-tree-summary"]').map((node) => node.text())).toEqual(
      expect.arrayContaining(['{2}', '{}', '[]']),
    )
  })

  it('renders a scalar root and an array root', () => {
    expect(tree('plain').get('[data-testid="json-tree"]').text()).toContain('"plain"')
    expect(tree(42).get('[data-testid="json-tree"]').text()).toContain('42')
    const arrayRoot = tree([1, 2])
    expect(arrayRoot.get('[data-testid="json-tree-summary"]').text()).toBe('[2]')
    expect(keys(arrayRoot)).toEqual(['0:', '1:'])
  })
})
