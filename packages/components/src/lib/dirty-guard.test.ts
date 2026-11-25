import { afterEach, describe, expect, it, vi } from 'vitest'
import { installDirtyGuard } from './dirty-guard'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('installDirtyGuard', () => {
  it('blocks unload only while a buffer is dirty', () => {
    const listeners: Array<(event: BeforeUnloadEvent) => void> = []
    vi.stubGlobal('window', {
      addEventListener: (_: string, listener: (event: BeforeUnloadEvent) => void) => {
        listeners.push(listener)
      },
      removeEventListener: vi.fn(),
    })

    let dirty = false
    const dispose = installDirtyGuard(() => dirty)
    expect(listeners).toHaveLength(1)

    const clean = {
      preventDefault: vi.fn(),
      returnValue: undefined,
    } as unknown as BeforeUnloadEvent
    listeners[0]?.(clean)
    expect(clean.preventDefault).not.toHaveBeenCalled()

    dirty = true
    const blocked = {
      preventDefault: vi.fn(),
      returnValue: undefined,
    } as unknown as BeforeUnloadEvent
    listeners[0]?.(blocked)
    expect(blocked.preventDefault).toHaveBeenCalled()
    expect(blocked.returnValue).toBe('')

    dispose()
    expect(window.removeEventListener).toHaveBeenCalled()
  })
})
