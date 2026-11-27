import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ExchangeContextView from './ExchangeContextView.vue'

const EXCHANGE = {
  id: 'exchange-after',
  item: { name: 'item', text: 'hello world!' },
  meta: { name: 'chapter', chapterId: 'ch-1' },
  variables: [{ id: 'v1', name: 'chapter', qualifier: 'global', value: 2, ephemeral: false }],
}

function view(props: Record<string, unknown> = {}) {
  return mount(ExchangeContextView, { props: { exchange: EXCHANGE, testId: 'ctx', ...props } })
}

describe('ExchangeContextView', () => {
  it('renders Item / Meta / Variables sections under the testid prefix', () => {
    const wrapper = view()
    const root = wrapper.get('[data-testid="ctx"]')
    expect(root.attributes('data-side')).toBe('after')
    expect(root.attributes('data-view-mode')).toBe('pretty')
    expect(wrapper.get('[data-testid="ctx-item"]').attributes('data-part')).toBe('item')
    expect(wrapper.get('[data-testid="ctx-meta"]').attributes('data-part')).toBe('meta')
    expect(wrapper.get('[data-testid="ctx-variables"]').attributes('data-part')).toBe('variables')
    expect(wrapper.get('[data-testid="ctx-item"]').text()).toContain('hello world!')
  })

  it('renders recognized JSON tags as badges', () => {
    const wrapper = view()
    const tags = wrapper.findAll('[data-testid="ctx-item-tag"]')
    expect(tags.map((tag) => tag.text())).toEqual(['name: item'])
    expect(tags[0]?.attributes('data-tag-key')).toBe('name')
    const variableTags = wrapper.findAll('[data-testid="ctx-variables-tag"]')
    expect(variableTags.map((tag) => tag.text())).toEqual(
      expect.arrayContaining(['name: chapter', 'qualifier: global']),
    )
  })

  it('renders raw JSON on one line per section', () => {
    const wrapper = view({ mode: 'raw' })
    expect(wrapper.get('[data-testid="ctx-item"]').attributes('data-view-mode')).toBe('raw')
    expect(wrapper.get('[data-testid="ctx-item"]').text()).toBe(
      '{"name":"item","text":"hello world!"}',
    )
    expect(wrapper.get('[data-testid="ctx-meta"]').text()).toBe(
      '{"name":"chapter","chapterId":"ch-1"}',
    )
  })

  it('keeps the larger equal field heights', () => {
    const wrapper = view()
    expect(wrapper.get('[data-testid="ctx-item"]').classes()).toEqual(
      expect.arrayContaining(['min-h-[6rem]', 'max-h-[45vh]']),
    )
    for (const part of ['meta', 'variables']) {
      expect(wrapper.get(`[data-testid="ctx-${part}"]`).classes()).toEqual(
        expect.arrayContaining(['min-h-[8rem]', 'max-h-[40vh]']),
      )
    }
  })

  it('diffs against compareWith with coloured added / removed / changed rows', () => {
    const wrapper = view({
      exchange: { ...EXCHANGE, item: { name: 'item', text: 'hello world!', fresh: 'yes' } },
      mode: 'diff',
      compareWith: {
        id: 'exchange-before',
        item: { name: 'item', text: 'hello world', dropped: true },
        meta: { name: 'chapter', chapterId: 'ch-1' },
        variables: [{ id: 'v1', name: 'chapter', qualifier: 'global', value: 1 }],
      },
    })
    expect(wrapper.get('[data-testid="ctx"]').attributes('data-view-mode')).toBe('diff')
    expect(wrapper.get('[data-testid="ctx-item"]').attributes('data-view-mode')).toBe('diff')

    const changed = wrapper.get('[data-diff-kind="changed"]')
    expect(changed.text()).toContain('text')
    expect(changed.classes()).toEqual(expect.arrayContaining(['bg-amber-50', 'text-amber-800']))

    const removed = wrapper.get('[data-diff-kind="removed"]')
    expect(removed.text()).toContain('dropped')
    expect(removed.classes()).toEqual(expect.arrayContaining(['bg-rose-50', 'text-rose-800']))

    const added = wrapper.get('[data-diff-kind="added"]')
    expect(added.classes()).toEqual(expect.arrayContaining(['bg-emerald-50', 'text-emerald-800']))

    expect(wrapper.findAll('[data-testid="ctx-variables-row"]').length).toBeGreaterThan(0)
  })

  it('says Unchanged when both sides match', () => {
    const wrapper = view({ mode: 'diff', compareWith: EXCHANGE })
    expect(wrapper.get('[data-testid="ctx-item"]').text()).toContain('Unchanged')
  })

  it('treats a bare value as the item section', () => {
    const wrapper = mount(ExchangeContextView, { props: { exchange: 'just text', testId: 'bare' } })
    expect(wrapper.get('[data-testid="bare-item"]').text()).toContain('just text')
    expect(wrapper.get('[data-testid="bare-meta"]').text()).toContain('undefined')
  })
})
