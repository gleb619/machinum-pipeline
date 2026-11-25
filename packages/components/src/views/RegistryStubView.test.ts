import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import RegistryStubView from './RegistryStubView.vue'

describe('RegistryStubView', () => {
  it('renders the title, summary, bullets and the kanban reference', () => {
    const wrapper = mount(RegistryStubView, {
      props: {
        title: 'Tools',
        taskId: 'T376',
        summary: 'Tool catalogue: searchable list of registered tools.',
        bullets: ['Search by name.', 'Category filters.'],
      },
    })

    expect(wrapper.get('[data-testid="registry-stub"]')).toBeTruthy()
    expect(wrapper.get('[data-testid="registry-stub-title"]').text()).toBe('Tools')
    expect(wrapper.text()).toContain('Tool catalogue: searchable list of registered tools.')
    expect(wrapper.findAll('li').map((item) => item.text())).toEqual([
      'Search by name.',
      'Category filters.',
    ])
    expect(wrapper.text()).toContain('Tracked as T376 in docs/kanban.md — this screen is a stub.')
  })

  it('defaults the bullet list to empty', () => {
    const wrapper = mount(RegistryStubView, {
      props: { title: 'MCP', taskId: 'T381', summary: 'Placeholder.' },
    })

    expect(wrapper.findAll('li')).toHaveLength(0)
    expect(wrapper.text()).toContain('Tracked as T381 in docs/kanban.md')
  })
})
