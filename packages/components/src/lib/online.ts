import { computed, ref } from 'vue'

/**
 * Online store (T401): one reactive answer to "can the UI mutate anything right now?".
 *
 * Two signals feed it: `navigator.onLine` (browser-level offline) and the API itself — every
 * `/api/*` list call reports through {@link noteApiUp} / {@link noteApiDown}, so a dead server
 * behind a live network still flips the shell into offline mode. Any HTTP response below 500
 * counts as "up": the server answered, even when the answer is an error the caller must show.
 */

const navigatorOnline = ref(true)
const apiDown = ref(false)
/** ISO timestamp of the last successful API response; `null` before the first one. */
const lastContactAt = ref<string | null>(null)

/** True when mutations (run/install/save) cannot reach the server. */
export const isOffline = computed(() => !navigatorOnline.value || apiDown.value)

/** Last successful API contact, for the "showing data from …" banner line. */
export const apiLastContactAt = computed(() => lastContactAt.value)

/** A list endpoint answered (any status below 500): the API is reachable. */
export function noteApiUp(): void {
  apiDown.value = false
  lastContactAt.value = new Date().toISOString()
}

/** Network failure or a 5xx: treat the API as down until the next success. */
export function noteApiDown(): void {
  apiDown.value = true
}

/**
 * Track `navigator.onLine`. Returns a disposer; App calls it once at mount so tests that never
 * mount the shell stay unaffected.
 */
export function startOnlineTracking(target: Window = window): () => void {
  navigatorOnline.value = target.navigator.onLine
  const onOnline = (): void => {
    navigatorOnline.value = true
  }
  const onOffline = (): void => {
    navigatorOnline.value = false
  }
  target.addEventListener('online', onOnline)
  target.addEventListener('offline', onOffline)
  return () => {
    target.removeEventListener('online', onOnline)
    target.removeEventListener('offline', onOffline)
  }
}

/** Test helper: back to the pristine "online, never contacted" state. */
export function resetOnlineState(): void {
  navigatorOnline.value = true
  apiDown.value = false
  lastContactAt.value = null
}
