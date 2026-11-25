import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useNotifications } from '../lib/notifications'
import NotificationCenter from './NotificationCenter.vue'

describe('NotificationCenter', () => {
  const store = useNotifications()

  beforeEach(() => {
    store.clear()
  })

  afterEach(() => {
    store.clear()
  })

  it('opens an anchored empty menu without page scroll containers', async () => {
    const wrapper = mount(NotificationCenter)
    const button = wrapper.get('[data-testid="notifications-button"]')
    expect(button.attributes('aria-haspopup')).toBe('menu')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="notifications-menu"]').exists()).toBe(false)

    await button.trigger('click')

    const menu = wrapper.get('[data-testid="notifications-menu"]')
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(menu.attributes('role')).toBe('menu')
    expect(menu.classes()).toEqual(
      expect.arrayContaining([
        'absolute',
        'right-0',
        'top-full',
        'z-50',
        'mt-1',
        'w-80',
        'max-h-80',
        'overflow-y-auto',
      ]),
    )
    expect(menu.classes()).not.toContain('fixed')
    expect(wrapper.get('[data-testid="notifications-empty"]').text()).toBe('No notifications')

    await button.trigger('click')
    expect(wrapper.find('[data-testid="notifications-menu"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('shows the unread badge and opens from the bell', async () => {
    const wrapper = mount(NotificationCenter)
    store.push({ severity: 'info', title: 'First' })
    store.push({ severity: 'warning', title: 'Second' })
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="notifications-badge"]').text()).toBe('2')
    expect(wrapper.find('[data-testid="notifications-menu"]').exists()).toBe(false)

    await wrapper.get('[data-testid="notifications-button"]').trigger('click')
    expect(wrapper.find('[data-testid="notifications-menu"]').exists()).toBe(true)

    wrapper.unmount()
  })

  it('marks one notification read when its row is clicked', async () => {
    const wrapper = mount(NotificationCenter)
    const first = store.push({
      severity: 'success',
      title: 'Saved',
      source: 'run r1',
    })
    const second = store.push({ severity: 'info', title: 'Info' })
    await wrapper.vm.$nextTick()

    await wrapper.get('[data-testid="notifications-button"]').trigger('click')
    const row = wrapper.get(`[data-testid="notification-item-${first}"]`)
    expect(row.attributes('data-severity')).toBe('success')
    expect(row.text()).toContain('Saved')
    expect(row.text()).toContain('run r1')

    await row.trigger('click')

    expect(store.unreadCount).toBe(1)
    expect(store.notifications.find((entry) => entry.id === first)?.read).toBe(true)
    expect(store.notifications.find((entry) => entry.id === second)?.read).toBe(false)
    expect(wrapper.get('[data-testid="notifications-badge"]').text()).toBe('1')

    wrapper.unmount()
  })

  it('copies an entry from its own button without marking it read', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(NotificationCenter)
    const id = store.push({ severity: 'error', title: 'Run failed', message: 'Server Error' })
    await wrapper.vm.$nextTick()

    await wrapper.get('[data-testid="notifications-button"]').trigger('click')
    await wrapper.get(`[data-testid="notification-copy-${id}"]`).trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('Run failed\nServer Error')
    expect(store.unreadCount).toBe(1)
    expect(store.notifications.find((entry) => entry.id === id)?.read).toBe(false)

    wrapper.unmount()
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('marks all read, clears the list and returns to the empty state', async () => {
    const wrapper = mount(NotificationCenter)
    store.push({ severity: 'info', title: 'First' })
    store.push({ severity: 'error', title: 'Second' })
    await wrapper.vm.$nextTick()

    await wrapper.get('[data-testid="notifications-button"]').trigger('click')
    await wrapper.get('[data-testid="notifications-mark-all"]').trigger('click')
    expect(store.unreadCount).toBe(0)
    expect(wrapper.find('[data-testid="notifications-badge"]').exists()).toBe(false)
    expect(store.notifications.every((entry) => entry.read)).toBe(true)

    await wrapper.get('[data-testid="notifications-clear"]').trigger('click')
    expect(store.notifications).toEqual([])
    expect(wrapper.get('[data-testid="notifications-empty"]').text()).toBe('No notifications')

    wrapper.unmount()
  })

  it('closes on Escape and outside pointerdown', async () => {
    const wrapper = mount(NotificationCenter)
    const button = wrapper.get('[data-testid="notifications-button"]')

    await button.trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="notifications-menu"]').exists()).toBe(false)

    await button.trigger('click')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="notifications-menu"]').exists()).toBe(false)

    wrapper.unmount()
  })
})
