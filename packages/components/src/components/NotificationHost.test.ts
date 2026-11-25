import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { NOTIFICATION_TTL_MS, useNotifications } from '../lib/notifications'
import NotificationHost from './NotificationHost.vue'

describe('NotificationHost', () => {
  const store = useNotifications()

  beforeEach(() => {
    store.clear()
  })

  afterEach(() => {
    store.clear()
    vi.useRealTimers()
  })

  it('renders the fixed stack and severity-specific toast cards', async () => {
    const wrapper = mount(NotificationHost)
    const info = store.push({ severity: 'info', title: 'Info', message: 'All good' })
    const warning = store.push({ severity: 'warning', title: 'Warning' })
    const error = store.push({ severity: 'error', title: 'Error' })
    await nextTick()

    expect(wrapper.get('[data-testid="notifications-host"]').classes()).toEqual(
      expect.arrayContaining(['fixed', 'bottom-8', 'right-3', 'z-50', 'flex', 'w-80']),
    )

    const infoCard = wrapper.get(`[data-testid="notification-${info}"]`)
    expect(infoCard.attributes('role')).toBe('status')
    expect(infoCard.attributes('data-severity')).toBe('info')
    expect(infoCard.attributes('data-variant')).toBe('toast')
    for (const cls of ['border-blue-400', 'bg-blue-50', 'text-blue-700']) {
      expect(infoCard.classes()).toContain(cls)
    }

    const warningCard = wrapper.get(`[data-testid="notification-${warning}"]`)
    expect(warningCard.attributes('role')).toBe('alert')
    expect(warningCard.classes()).toContain('border-amber-400')

    const errorCard = wrapper.get(`[data-testid="notification-${error}"]`)
    expect(errorCard.attributes('role')).toBe('alert')
    expect(errorCard.classes()).toContain('border-red-400')
    expect(errorCard.classes()).not.toContain('border-green-400')

    wrapper.unmount()
  })

  it('renders an action entry as a snackbar and runs then dismisses it', async () => {
    const wrapper = mount(NotificationHost)
    const run = vi.fn()
    const id = store.push({
      severity: 'success',
      title: 'Run failed',
      action: { label: 'Retry run', run },
    })
    await nextTick()

    const card = wrapper.get(`[data-testid="notification-${id}"]`)
    expect(card.attributes('data-variant')).toBe('snackbar')
    expect(wrapper.get(`[data-testid="notification-action-${id}"]`).text()).toBe('Retry run')

    await wrapper.get(`[data-testid="notification-action-${id}"]`).trigger('click')

    expect(run).toHaveBeenCalledTimes(1)
    expect(store.notifications).toEqual([])
    expect(wrapper.find(`[data-testid="notification-${id}"]`).exists()).toBe(false)

    wrapper.unmount()
  })

  it('dismisses from the close button', async () => {
    const wrapper = mount(NotificationHost)
    const id = store.push({ severity: 'success', title: 'Saved' })
    await nextTick()

    await wrapper.get(`[data-testid="notification-dismiss-${id}"]`).trigger('click')

    expect(store.notifications).toEqual([])
    expect(wrapper.find(`[data-testid="notification-${id}"]`).exists()).toBe(false)

    wrapper.unmount()
  })

  it('auto-dismisses transient entries and keeps persistent severities', async () => {
    vi.useFakeTimers()
    const wrapper = mount(NotificationHost)
    store.push({ severity: 'info', title: 'Transient' })
    store.push({ severity: 'error', title: 'Persistent' })
    await nextTick()

    vi.advanceTimersByTime(NOTIFICATION_TTL_MS)
    await nextTick()

    expect(wrapper.text()).toContain('Persistent')
    expect(wrapper.text()).not.toContain('Transient')

    wrapper.unmount()
  })
})
