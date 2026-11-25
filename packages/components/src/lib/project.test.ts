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

  it('navigates with the same search and fragment', () => {
    const assign = vi.fn()
    vi.stubGlobal('location', {
      pathname: '/mt/p/demo/',
      search: '',
      hash: '#/runs',
      assign,
    })
    navigateToProject('sample1')
    expect(assign).toHaveBeenCalledWith('/mt/p/sample1/#/runs')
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
