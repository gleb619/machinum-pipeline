import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  activeProjectId,
  installProjectHeader,
  navigateToProject,
  projectFromPath,
  projectPath,
  projectPathPrefix,
  setActiveProject,
} from './project'

afterEach(() => {
  setActiveProject(null)
  vi.unstubAllGlobals()
})

describe('project path helpers', () => {
  it('reads the optional project segment before the fragment', () => {
    expect(projectFromPath('/mt/p/sample1/')).toBe('sample1')
    expect(projectFromPath('/p/demo/')).toBe('demo')
    expect(projectFromPath('/mt/sample1/')).toBeNull()
    expect(projectFromPath('/')).toBeNull()
    expect(projectFromPath('/mt/p/')).toBeNull()
  })

  it('keeps the deployment prefix when building paths', () => {
    expect(projectPathPrefix('/mt/p/demo/')).toBe('/mt/')
    expect(projectPathPrefix('/p/demo/')).toBe('/')
    expect(projectPath('sample2', '/mt/p/demo/')).toBe('/mt/p/sample2/')
    expect(projectPath(null, '/mt/p/demo/')).toBe('/mt/')
  })

  it('switches in place with the same search and fragment', () => {
    const pushState = vi.fn()
    vi.stubGlobal('window', { history: { pushState } })
    vi.stubGlobal('location', {
      pathname: '/mt/p/demo/',
      search: '',
      hash: '#/runs',
    })
    navigateToProject('sample1')

    expect(pushState).toHaveBeenCalledWith({ project: 'sample1' }, '', '/mt/p/sample1/#/runs')
    expect(activeProjectId()).toBe('sample1')
  })

  it('stays in place when navigating to the active project', () => {
    const pushState = vi.fn()
    vi.stubGlobal('window', { history: { pushState } })
    setActiveProject('demo')
    vi.stubGlobal('location', {
      pathname: '/mt/p/demo/',
      search: '',
      hash: '#/pipelines',
    })
    navigateToProject('demo')

    expect(pushState).toHaveBeenCalledWith({ project: 'demo' }, '', '/mt/p/demo/#/pipelines')
    expect(activeProjectId()).toBe('demo')
  })
})

describe('project header', () => {
  it('wraps fetch once and adds x-mt-project only when a project is selected', async () => {
    const original = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('window', { fetch: original })
    installProjectHeader()
    installProjectHeader()

    setActiveProject('sample1')
    await window.fetch('/api/pipelines')
    const init = original.mock.calls[0]?.[1] as RequestInit
    const headers = new Headers(init.headers)
    expect(headers.get('x-mt-project')).toBe('sample1')

    setActiveProject(null)
    await window.fetch('/api/pipelines')
    const plain = original.mock.calls[1]?.[1] as RequestInit
    expect(new Headers(plain.headers).has('x-mt-project')).toBe(false)
    expect(original).toHaveBeenCalledTimes(2)
  })

  it('keeps the active id in memory', () => {
    setActiveProject('demo')
    expect(activeProjectId()).toBe('demo')
    setActiveProject('')
    expect(activeProjectId()).toBeNull()
  })
})
