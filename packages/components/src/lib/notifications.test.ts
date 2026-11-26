import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NOTIFICATION_ERROR_TTL_MS,
  NOTIFICATION_TTL_MS,
  copyText,
  severityClass,
  useNotifications,
} from './notifications'

describe('notifications store', () => {
  const store = useNotifications()

  beforeEach(() => {
    store.clear()
  })

  afterEach(() => {
    store.clear()
    vi.useRealTimers()
  })

  it('pushes newest first with incrementing ids and unread count', () => {
    const first = store.push({ severity: 'info', title: 'First' })
    const second = store.push({ severity: 'success', title: 'Second' })

    expect(store.notifications.map((entry) => entry.id)).toEqual([second, first])
    expect(Number(second.slice(1))).toBe(Number(first.slice(1)) + 1)
    expect(store.unreadCount).toBe(2)
    expect(store.notifications.every((entry) => entry.read === false)).toBe(true)
    expect(store.notifications.every((entry) => Number.isFinite(entry.at))).toBe(true)
  })

  it('marks one entry read and keeps it in the list', () => {
    const first = store.push({ severity: 'warning', title: 'First' })
    const second = store.push({ severity: 'error', title: 'Second' })

    store.markRead(second)

    expect(store.notifications).toHaveLength(2)
    expect(store.notifications.find((entry) => entry.id === second)?.read).toBe(true)
    expect(store.notifications.find((entry) => entry.id === first)?.read).toBe(false)
    expect(store.unreadCount).toBe(1)

    store.markAllRead()
    expect(store.notifications.every((entry) => entry.read)).toBe(true)
    expect(store.unreadCount).toBe(0)
  })

  it('dismisses by id and keeps unread count accurate', () => {
    const first = store.push({ severity: 'info', title: 'First' })
    const second = store.push({ severity: 'success', title: 'Second' })

    store.dismiss(second)
    expect(store.notifications.map((entry) => entry.id)).toEqual([first])
    expect(store.unreadCount).toBe(1)

    store.markRead(first)
    store.dismiss(first)
    expect(store.notifications).toEqual([])
    expect(store.unreadCount).toBe(0)
  })

  it('clears every entry and unread count', () => {
    store.push({ severity: 'info', title: 'First' })
    store.push({ severity: 'error', title: 'Second' })

    store.clear()

    expect(store.notifications).toEqual([])
    expect(store.unreadCount).toBe(0)
  })

  it('auto-dismisses transient success and info at the TTL', () => {
    vi.useFakeTimers()
    store.push({ severity: 'success', title: 'Saved' })
    store.push({ severity: 'info', title: 'Heads up' })
    expect(store.notifications).toHaveLength(2)

    vi.advanceTimersByTime(NOTIFICATION_TTL_MS - 1)
    expect(store.notifications).toHaveLength(2)

    vi.advanceTimersByTime(1)
    expect(store.notifications).toEqual([])
    expect(store.unreadCount).toBe(0)
  })

  it('expires warnings/errors after 30s and pins actions and non-transient entries', () => {
    vi.useFakeTimers()
    store.push({ severity: 'warning', title: 'Warning' })
    store.push({ severity: 'error', title: 'Error' })
    store.push({
      severity: 'info',
      title: 'Action',
      action: { label: 'Retry', run: () => undefined },
    })
    store.push({ severity: 'success', title: 'Persistent', transient: false })

    vi.advanceTimersByTime(NOTIFICATION_ERROR_TTL_MS - 1)
    expect(store.notifications).toHaveLength(4)

    vi.advanceTimersByTime(1)
    expect(store.notifications.map((entry) => entry.title).sort()).toEqual(['Action', 'Persistent'])
    expect(store.unreadCount).toBe(2)
  })

  it('defaults the notification TTL to eight seconds', () => {
    expect(NOTIFICATION_TTL_MS).toBe(8000)
  })

  it('expires explicit transient errors first and unflagged errors at the longer TTL', () => {
    vi.useFakeTimers()
    store.push({ severity: 'error', title: 'Transient error', transient: true })
    store.push({ severity: 'error', title: 'Default error' })

    vi.advanceTimersByTime(NOTIFICATION_TTL_MS - 1)
    expect(store.notifications).toHaveLength(2)

    vi.advanceTimersByTime(1)
    expect(store.notifications.map((entry) => entry.title)).toEqual(['Default error'])

    vi.advanceTimersByTime(NOTIFICATION_ERROR_TTL_MS)
    expect(store.notifications).toHaveLength(0)
  })

  it('maps every severity to its own colour family', () => {
    expect(severityClass('error')).toContain('border-red-400')
    expect(severityClass('error')).toContain('bg-red-50')
    expect(severityClass('error')).toContain('text-red-700')
    expect(severityClass('error')).not.toContain('green')
    expect(severityClass('warning')).toContain('amber')
    expect(severityClass('success')).toContain('green')
    expect(severityClass('info')).toContain('blue')
  })
})

describe('copyText', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('writes through the async clipboard API', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    await expect(copyText('Run failed: Server Error')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('Run failed: Server Error')
  })

  it('returns false when the clipboard API is unavailable', async () => {
    await expect(copyText('anything')).resolves.toBe(false)
  })

  it('returns false when the browser rejects the write', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    await expect(copyText('anything')).resolves.toBe(false)
  })
})
