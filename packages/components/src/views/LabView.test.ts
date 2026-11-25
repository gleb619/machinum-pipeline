import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import LabView from './LabView.vue'

describe('LabView', () => {
  it('renders the arena stub, its search and the sample tools', () => {
    const wrapper = mount(LabView)
    const view = wrapper.get('[data-testid="lab-view"]')
    expect(view.text()).toContain('Lab')
    expect(view.text()).toContain('Tool arena')
    expect(wrapper.get('[data-testid="lab-view-search"]').attributes('aria-label')).toBe(
      'Search tools',
    )
    expect(wrapper.get('[data-testid="lab-view-list"]').text()).toContain('word-counter')
    expect(wrapper.get('[data-testid="lab-view-list"]').text()).toContain(
      'Counts words, characters and symbols',
    )
    expect(wrapper.get('[data-testid="lab-view-card"]').text()).toContain('T415/T416')
    expect(wrapper.find('[data-testid="lab-view-empty"]').exists()).toBe(false)
  })

  it('narrows the tool list by name or description', async () => {
    const wrapper = mount(LabView)
    const search = wrapper.get('[data-testid="lab-view-search"]')

    await search.setValue('GRAMMAR')
    const list = wrapper.get('[data-testid="lab-view-list"]')
    expect(list.text()).toContain('ru-grammar')
    expect(list.text()).not.toContain('word-counter')

    await search.setValue('markdown')
    expect(wrapper.get('[data-testid="lab-view-list"]').text()).toContain('markdown-tool')
  })

  it('shows the empty state when nothing matches', async () => {
    const wrapper = mount(LabView)
    await wrapper.get('[data-testid="lab-view-search"]').setValue('zzz')

    expect(wrapper.get('[data-testid="lab-view-empty"]').text()).toBe('No matching tools.')
    expect(wrapper.get('[data-testid="lab-view-list"]').text()).toBe('')
  })
})
