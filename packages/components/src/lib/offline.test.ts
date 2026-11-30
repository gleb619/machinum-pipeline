import { describe, expect, it } from 'vitest'
import { registerAppShell, serviceWorkerBase, serviceWorkerUrl } from './offline'

describe('serviceWorkerBase', () => {
  it('takes the base above the built assets directory', () => {
    expect(serviceWorkerBase('http://localhost/mt/assets/index-abc.js')).toBe('/mt/')
    expect(serviceWorkerBase('http://localhost/assets/index-abc.js')).toBe('/')
  })

  it('keeps the dev base above /src', () => {
    expect(serviceWorkerBase('http://localhost/mt/src/main.ts')).toBe('/mt/')
    expect(serviceWorkerBase('http://localhost/src/main.ts')).toBe('/')
  })

  it('falls back to the parent directory for an unknown layout', () => {
    expect(serviceWorkerBase('http://localhost/mt/ui/main.js')).toBe('/mt/ui/')
  })
})

describe('serviceWorkerUrl', () => {
  it('keeps the UI prefix', () => {
    expect(serviceWorkerUrl('/mt/')).toBe('/mt/sw.js')
    expect(serviceWorkerUrl('/')).toBe('/sw.js')
  })
})

describe('registerAppShell', () => {
  it('registers the worker at the UI base with origin scope in production', () => {
    const calls: Array<{ url: string; scope?: string }> = []
    registerAppShell({
      moduleUrl: 'http://localhost/mt/assets/index-abc.js',
      prod: true,
      container: {
        register: (url, options) => {
          calls.push({ url, scope: options?.scope })
          return Promise.resolve({})
        },
      },
    })
    expect(calls).toEqual([{ url: '/mt/sw.js', scope: '/' }])
  })

  it('does not register in dev', () => {
    let called = false
    registerAppShell({
      moduleUrl: 'http://localhost/src/main.ts',
      prod: false,
      container: {
        register: () => {
          called = true
          return Promise.resolve({})
        },
      },
    })
    expect(called).toBe(false)
  })

  it('swallows a failed registration', async () => {
    registerAppShell({
      moduleUrl: 'http://localhost/assets/index-abc.js',
      prod: true,
      container: { register: () => Promise.reject(new Error('blocked')) },
    })
    await Promise.resolve()
  })
})
