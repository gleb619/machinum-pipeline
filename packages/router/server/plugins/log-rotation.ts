import type { NitroApp } from 'nitropack'
import { DEFAULT_INTERVAL_MS } from '../constants.js'
import { rotateLogs } from '../utils/log-rotator.js'
import { getRouterConfig } from '../utils/router-config.js'

export interface StartLogRotationOptions {
  /** Override the configured interval; mostly useful in tests. */
  intervalMs?: number
}

let activeTimer: ReturnType<typeof setInterval> | undefined

/**
 * Rotates the cost log now and on a repeating schedule. Called by the Nitro plugin and explicitly by
 * `startRouter()`; the interval keeps size rotation and retention pruning alive in a long-lived router.
 * Returns a disposer that stops the schedule.
 */
export function startLogRotation(options: StartLogRotationOptions = {}): () => void {
  const config = getRouterConfig()
  const configured = options.intervalMs ?? config.logRotationIntervalMs
  const intervalMs =
    Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_INTERVAL_MS

  // Re-running startup work must not stack timers.
  if (activeTimer) clearInterval(activeTimer)

  void rotateLogs(config.retentionDays)
  const timer = setInterval(() => {
    void rotateLogs(getRouterConfig().retentionDays)
  }, intervalMs)
  timer.unref?.()
  activeTimer = timer

  return () => {
    if (activeTimer !== timer) return
    clearInterval(timer)
    activeTimer = undefined
  }
}

export default function logRotationPlugin(_nitroApp: NitroApp): void {
  void startLogRotation()
}
