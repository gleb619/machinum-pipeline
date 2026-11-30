import { afterEach, describe, expect, it } from 'vitest'
import {
  apiLastContactAt,
  isOffline,
  noteApiDown,
  noteApiUp,
  resetOnlineState,
  startOnlineTracking,
} from './online'

afterEach(() => {
  resetOnlineState()
})

describe('online store', () => {
  it('starts online with no recorded contact', () => {
    expect(isOffline.value).toBe(false)
    expect(apiLastContactAt.value).toBeNull()
  })

  it('flips offline on an API failure and back on the next success', () => {
    noteApiDown()
    expect(isOffline.value).toBe(true)

    noteApiUp()
    expect(isOffline.value).toBe(false)
    expect(apiLastContactAt.value).not.toBeNull()
  })

  it('tracks navigator online/offline events and disposes cleanly', () => {
    const dispose = startOnlineTracking(window)

    window.dispatchEvent(new Event('offline'))
    expect(isOffline.value).toBe(true)

    window.dispatchEvent(new Event('online'))
    expect(isOffline.value).toBe(false)

    dispose()
    window.dispatchEvent(new Event('offline'))
    expect(isOffline.value).toBe(false)
  })

  it('stays offline while the browser is offline even after an API success', () => {
    const dispose = startOnlineTracking(window)
    window.dispatchEvent(new Event('offline'))

    noteApiUp()
    expect(isOffline.value).toBe(true)

    window.dispatchEvent(new Event('online'))
    expect(isOffline.value).toBe(false)
    dispose()
  })
})
