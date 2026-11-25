import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import AnnotationRegistryView from './AnnotationRegistryView.vue'

describe('AnnotationRegistryView', () => {
  it('renders the stub card with the cross-object summary', () => {
    const wrapper = mount(AnnotationRegistryView)
    const registry = wrapper.get('[data-testid="annotation-registry"]')
    expect(registry.text()).toContain('Cross-object search over annotated')
    expect(registry.text()).toContain('Annotations')
    expect(registry.text()).toContain('Tracked as T404')
  })

  it('offers the four annotation-type chips with a pressed state', async () => {
    const wrapper = mount(AnnotationRegistryView)
    const chips = wrapper.findAll('[role="group"][aria-label="Annotation types"] button')
    expect(chips.map((chip) => chip.text())).toEqual(['Tools', 'Waypoints', 'Use cases', 'Filters'])
    expect(chips.map((chip) => chip.attributes('data-testid'))).toEqual([
      'annotation-filter-tools',
      'annotation-filter-waypoints',
      'annotation-filter-use-cases',
      'annotation-filter-filters',
    ])
    expect(chips.every((chip) => chip.attributes('aria-pressed') === 'false')).toBe(true)

    await wrapper.get('[data-testid="annotation-filter-tools"]').trigger('click')
    expect(wrapper.get('[data-testid="annotation-filter-tools"]').attributes('aria-pressed')).toBe(
      'true',
    )
    await wrapper.get('[data-testid="annotation-filter-tools"]').trigger('click')
    expect(wrapper.get('[data-testid="annotation-filter-tools"]').attributes('aria-pressed')).toBe(
      'false',
    )
  })

  it('renders the search field and the T404 empty state', async () => {
    const wrapper = mount(AnnotationRegistryView)
    const search = wrapper.get('[data-testid="annotation-search"]')
    expect(search.attributes('placeholder')).toBe('Search annotations…')
    expect(search.attributes('aria-label')).toBe('Search annotations')
    expect(wrapper.get('[data-testid="annotation-empty"]').text()).toBe(
      'No annotations loaded — T404',
    )

    await search.setValue('chapter')
    expect((search.element as HTMLInputElement).value).toBe('chapter')
    expect(wrapper.get('[data-testid="annotation-empty"]').text()).toBe(
      'No annotations loaded — T404',
    )
  })
})
