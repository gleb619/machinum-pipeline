import { describe, expect, it } from 'vitest'
import { projectPathPrefix } from './project'
import { SERVICE_WORKER_FILE, serviceWorkerRegistration } from './pwa'

/**
 * PWA registration target (T398). The interesting decisions are all here: the worker is never
 * registered in dev, and both the URL and the scope follow the mount prefix, so the same build
 * works served at `/` and behind the `/mt` gateway.
 */
describe('serviceWorkerRegistration', () => {
  it('stays unregistered outside a production build', () => {
    expect(serviceWorkerRegistration('/', false)).toBeNull()
    expect(serviceWorkerRegistration('/mt/', false)).toBeNull()
    // vitest runs the dev value of import.meta.env.PROD, so the default argument is false too
    expect(serviceWorkerRegistration('/mt/')).toBeNull()
  })

  it('serves the worker from the application root', () => {
    expect(serviceWorkerRegistration('/', true)).toEqual({
      scriptURL: `/${SERVICE_WORKER_FILE}`,
      scope: '/',
    })
  })

  it('keeps the /mt mount prefix in both the URL and the scope', () => {
    const expected = { scriptURL: `/mt/${SERVICE_WORKER_FILE}`, scope: '/mt/' }
    expect(serviceWorkerRegistration('/mt/', true)).toEqual(expected)
    // a project route is cosmetic: same mount, same worker
    expect(serviceWorkerRegistration('/mt/p/demo/', true)).toEqual(expected)
  })

  it('treats an un-prefixed project route as the root mount', () => {
    expect(serviceWorkerRegistration('/p/demo/', true)).toEqual({
      scriptURL: `/${SERVICE_WORKER_FILE}`,
      scope: '/',
    })
  })

  it('matches the prefix the project selector uses', () => {
    for (const pathname of ['/', '/mt/', '/mt/p/demo/', '/p/demo/']) {
      expect(serviceWorkerRegistration(pathname, true)?.scope).toBe(projectPathPrefix(pathname))
    }
  })
})
