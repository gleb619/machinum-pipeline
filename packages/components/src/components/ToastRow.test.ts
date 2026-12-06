import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ToastRow from './ToastRow.vue'

function stubClipboard(writeText = vi.fn().mockResolvedValue(undefined)): {
  writeText: ReturnType<typeof vi.fn>
} {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  return { writeText }
}

describe('ToastRow', () => {
  afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('renders nothing without a message (layout.md §3)', () => {
    const wrapper = mount(ToastRow, { props: { message: null } })
    expect(wrapper.element).toHaveProperty('nodeName', '#comment')
    expect(wrapper.text()).toBe('')
  })

  it('shows one row with the message, copy and dismiss buttons', () => {
    const wrapper = mount(ToastRow, { props: { message: 'Run started: r-1' } })
    expect(wrapper.get('[data-testid="toast-message"]').text()).toBe('Run started: r-1')
    expect(wrapper.get('[data-testid="toast-copy"]').text()).toBe('Copy')
    expect(wrapper.get('[data-testid="toast-dismiss"]').text()).toBe('×')
  })

  it('colours each explicit severity and exposes it as data-severity', () => {
    const success = mount(ToastRow, { props: { message: 'Run started', severity: 'success' } })
    expect(success.get('[data-testid="toast"]').attributes('data-severity')).toBe('success')
    expect(success.get('[data-testid="toast"]').classes()).toContain('text-green-700')
    expect(success.get('[data-testid="toast"]').attributes('role')).toBe('status')

    const info = mount(ToastRow, { props: { message: 'Run paused', severity: 'info' } })
    expect(info.get('[data-testid="toast"]').classes()).toContain('text-blue-700')

    const warning = mount(ToastRow, { props: { message: 'Save failed', severity: 'warning' } })
    expect(warning.get('[data-testid="toast"]').classes()).toContain('text-amber-700')
    expect(warning.get('[data-testid="toast"]').attributes('role')).toBe('alert')

    const error = mount(ToastRow, {
      props: { message: 'Run failed: Server Error', severity: 'error' },
    })
    const row = error.get('[data-testid="toast"]')
    expect(row.classes()).toContain('text-red-700')
    expect(row.classes()).toContain('border-red-300')
    expect(row.classes()).not.toContain('text-green-700')
    expect(row.attributes('role')).toBe('alert')
  })

  it('falls back to sniffing the message when no severity is passed', () => {
    const success = mount(ToastRow, { props: { message: 'Run r-1 paused' } })
    expect(success.get('[data-testid="toast"]').attributes('data-severity')).toBe('success')

    const failure = mount(ToastRow, { props: { message: 'Error: not live in this process' } })
    expect(failure.get('[data-testid="toast"]').attributes('data-severity')).toBe('error')
    expect(failure.get('[data-testid="toast"]').classes()).toContain('text-red-700')

    const failed = mount(ToastRow, { props: { message: 'Run failed: Server Error' } })
    expect(failed.get('[data-testid="toast"]').attributes('data-severity')).toBe('error')
  })

  it('emits dismiss from the × button', async () => {
    const wrapper = mount(ToastRow, { props: { message: 'Run started: r-1' } })
    await wrapper.get('[data-testid="toast-dismiss"]').trigger('click')
    expect(wrapper.emitted('dismiss')).toHaveLength(1)
  })

  it('copies the message to the clipboard and acknowledges it', async () => {
    const clipboard = stubClipboard()
    const wrapper = mount(ToastRow, {
      props: { message: 'Run failed: Server Error', severity: 'error' },
    })

    await wrapper.get('[data-testid="toast-copy"]').trigger('click')

    expect(clipboard.writeText).toHaveBeenCalledWith('Run failed: Server Error')
    expect(wrapper.get('[data-testid="toast-copy"]').text()).toBe('Copied')
  })

  it('stays silent when the clipboard API is unavailable', async () => {
    const wrapper = mount(ToastRow, { props: { message: 'Run started: r-1' } })

    await wrapper.get('[data-testid="toast-copy"]').trigger('click')

    expect(wrapper.get('[data-testid="toast-copy"]').text()).toBe('Copy')
    expect(wrapper.get('[data-testid="toast-message"]').text()).toBe('Run started: r-1')
  })

  it('auto-emits dismiss after the TTL', () => {
    vi.useFakeTimers()
    const wrapper = mount(ToastRow, { props: { message: 'Run started: run-1', ttlMs: 6000 } })

    vi.advanceTimersByTime(5999)
    expect(wrapper.emitted('dismiss')).toBeUndefined()

    vi.advanceTimersByTime(1)
    expect(wrapper.emitted('dismiss')).toHaveLength(1)
  })

  it('starts a fresh countdown when a new message remounts the row', () => {
    vi.useFakeTimers()
    const first = mount(ToastRow, { props: { message: 'Run started: run-1', ttlMs: 6000 } })
    vi.advanceTimersByTime(6000)
    expect(first.emitted('dismiss')).toHaveLength(1)

    // The shell keys the row by message: a new message mounts a fresh instance, not a prop swap.
    const second = mount(ToastRow, { props: { message: 'Paused: run-1', ttlMs: 6000 } })
    vi.advanceTimersByTime(6000)
    expect(second.emitted('dismiss')).toHaveLength(1)
  })

  it('pauses the TTL while hovered and resumes on leave', async () => {
    vi.useFakeTimers()
    const wrapper = mount(ToastRow, { props: { message: 'Run started: run-1', ttlMs: 6000 } })

    vi.advanceTimersByTime(3000)
    await wrapper.get('[data-testid="toast"]').trigger('mouseenter')
    vi.advanceTimersByTime(30000)
    expect(wrapper.emitted('dismiss')).toBeUndefined()

    await wrapper.get('[data-testid="toast"]').trigger('mouseleave')
    vi.advanceTimersByTime(2999)
    expect(wrapper.emitted('dismiss')).toBeUndefined()

    vi.advanceTimersByTime(1)
    expect(wrapper.emitted('dismiss')).toHaveLength(1)
  })

  it('treats ttlMs 0 as disabled', async () => {
    vi.useFakeTimers()
    const wrapper = mount(ToastRow, { props: { message: 'Run started: run-1', ttlMs: 0 } })

    vi.advanceTimersByTime(600000)

    expect(wrapper.emitted('dismiss')).toBeUndefined()
  })
})
