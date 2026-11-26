import { reactive } from 'vue'

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'error'

export interface NotificationAction {
  label: string
  run: () => void
}

export interface NotificationInput {
  severity: NotificationSeverity
  title: string
  message?: string
  source?: string
  action?: NotificationAction
  transient?: boolean
}

export interface NotificationEntry extends NotificationInput {
  id: string
  at: number
  read: boolean
}

export const NOTIFICATION_TTL_MS = 8000
export const NOTIFICATION_ERROR_TTL_MS = 30_000

/**
 * Copy `text` through the async clipboard API. Returns `false` when the API is missing
 * (non-secure context, jsdom) or the browser rejects the write, so callers can stay silent.
 */
export async function copyText(text: string): Promise<boolean> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (!clipboard || typeof clipboard.writeText !== 'function') return false
  try {
    await clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

const SEVERITY_CLASSES: Readonly<Record<NotificationSeverity, string>> = {
  error: 'border-red-400 bg-red-50 text-red-700',
  warning: 'border-amber-400 bg-amber-50 text-amber-700',
  success: 'border-green-400 bg-green-50 text-green-700',
  info: 'border-blue-400 bg-blue-50 text-blue-700',
}

const SEVERITY_DOT_CLASSES: Readonly<Record<NotificationSeverity, string>> = {
  error: 'bg-red-500',
  warning: 'bg-amber-500',
  success: 'bg-green-500',
  info: 'bg-blue-500',
}

export function severityClass(severity: NotificationSeverity): string {
  return SEVERITY_CLASSES[severity]
}

export function severityDotClass(severity: NotificationSeverity): string {
  return SEVERITY_DOT_CLASSES[severity]
}

/**
 * `null` means the notification stays until the user dismisses it (only explicit
 * `transient: false` or an actionable entry pins it). Everything else expires: info/success
 * after 8 s, warnings/errors after 30 s — long enough to read and copy, short enough that a
 * transient failure does not pile up in the center forever.
 */
export function autoDismissDelay(input: NotificationInput): number | null {
  if (input.action) return null
  if (input.transient === false) return null
  if (input.transient === true) return NOTIFICATION_TTL_MS
  return input.severity === 'info' || input.severity === 'success'
    ? NOTIFICATION_TTL_MS
    : NOTIFICATION_ERROR_TTL_MS
}

interface NotificationState {
  notifications: NotificationEntry[]
  unreadCount: number
}

export interface NotificationStore extends NotificationState {
  push(input: NotificationInput): string
  dismiss(id: string): void
  markRead(id: string): void
  markAllRead(): void
  clear(): void
}

const state = reactive<NotificationState>({
  notifications: [],
  unreadCount: 0,
})
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let nextId = 0

function clearTimer(id: string): void {
  const timer = timers.get(id)
  if (timer === undefined) return
  clearTimeout(timer)
  timers.delete(id)
}

function dismiss(id: string): void {
  const index = state.notifications.findIndex((entry) => entry.id === id)
  if (index === -1) return

  const [entry] = state.notifications.splice(index, 1)
  if (entry && !entry.read) state.unreadCount = Math.max(0, state.unreadCount - 1)
  clearTimer(id)
}

function markRead(id: string): void {
  const entry = state.notifications.find((candidate) => candidate.id === id)
  if (!entry || entry.read) return
  entry.read = true
  state.unreadCount = Math.max(0, state.unreadCount - 1)
}

function markAllRead(): void {
  for (const entry of state.notifications) entry.read = true
  state.unreadCount = 0
}

function clear(): void {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  state.notifications.splice(0)
  state.unreadCount = 0
}

function push(input: NotificationInput): string {
  const id = `n${++nextId}`
  state.notifications.unshift({
    ...input,
    id,
    at: Date.now(),
    read: false,
  })
  state.unreadCount += 1

  const delay = autoDismissDelay(input)
  if (delay !== null) {
    const timer = setTimeout(() => {
      timers.delete(id)
      dismiss(id)
    }, delay)
    timers.set(id, timer)
  }

  return id
}

const store: NotificationStore = Object.assign(state, {
  push,
  dismiss,
  markRead,
  markAllRead,
  clear,
})

/** One process-wide notification store shared by the host and the toolbar center. */
export function useNotifications(): NotificationStore {
  return store
}
