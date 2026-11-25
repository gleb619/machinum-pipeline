import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ToastRow from './ToastRow.vue'

describe('ToastRow', () => {
  it('renders nothing without a message (layout.md §3)', () => {
    const wrapper = mount(ToastRow, { props: { message: null } })
    expect(wrapper.element).toHaveProperty('nodeName', '#comment')
    expect(wrapper.text()).toBe('')
  })

  it('shows one row with the message and a dismiss button', () => {
    const wrapper = mount(ToastRow, { props: { message: 'Run started: r-1' } })
    expect(wrapper.get('[data-testid="toast-message"]').text()).toBe('Run started: r-1')
    expect(wrapper.get('[data-testid="toast-dismiss"]').text()).toBe('×')
  })

  it('is green for success and red when the message starts with Error', () => {
    const success = mount(ToastRow, { props: { message: 'Run r-1 paused' } })
    expect(success.get('div').classes()).toContain('text-green-400')

    const failure = mount(ToastRow, { props: { message: 'Error: not live in this process' } })
    expect(failure.get('div').classes()).toContain('text-red-400')
  })

  it('emits dismiss from the × button', async () => {
    const wrapper = mount(ToastRow, { props: { message: 'Run started: r-1' } })
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('dismiss')).toHaveLength(1)
  })
})
