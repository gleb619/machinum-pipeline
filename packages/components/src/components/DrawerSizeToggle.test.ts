import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import DrawerSizeToggle from './DrawerSizeToggle.vue'

describe('DrawerSizeToggle', () => {
  it('renders the current size and cycles sm → md → xl → sm', async () => {
    const wrapper = mount(DrawerSizeToggle, { props: { size: 'sm' } })
    const button = wrapper.get('[data-testid="drawer-size-toggle"]')
    expect(button.attributes('aria-label')).toBe('Drawer size: sm')
    expect(button.attributes('title')).toBe('Drawer size: sm')
    expect(button.text()).toBe('S')

    await button.trigger('click')
    expect(wrapper.emitted('update:size')).toEqual([['md']])

    await wrapper.setProps({ size: 'md' })
    expect(button.text()).toBe('M')
    await button.trigger('click')
    expect(wrapper.emitted('update:size')).toEqual([['md'], ['xl']])

    await wrapper.setProps({ size: 'xl' })
    expect(button.text()).toBe('XL')
    expect(button.attributes('aria-label')).toBe('Drawer size: xl')
    await button.trigger('click')
    expect(wrapper.emitted('update:size')).toEqual([['md'], ['xl'], ['sm']])
  })
})
