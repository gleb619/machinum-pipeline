import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, contents] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
  }
}

async function startSiblings(
  files: Record<string, string>,
  serveAs = 'alpha',
): Promise<{ sandbox: string; root: string; handle: BackendHandle }> {
  const sandbox = await mkdtemp(join(tmpdir(), 'mt-webui-projects-'))
  await writeFiles(sandbox, files)
  const root = join(sandbox, serveAs)
  await mkdir(root, { recursive: true })
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(sandbox, { recursive: true, force: true })
  })
  return { sandbox, root, handle }
}

describe('GET /api/projects', () => {
  it('discovers sibling directories with mt.json and marks the served one current', async () => {
    const { sandbox, root, handle } = await startSiblings({
      'alpha/mt.json': JSON.stringify({ project: { name: 'Alpha' } }),
      'beta/mt.json': JSON.stringify({ project: { name: 'Beta' } }),
      // Malformed config: the directory still counts, its name falls back to the id.
      'gamma/mt.json': '{ not json',
      'not-a-project/readme.md': 'no mt.json here\n',
      'a-file': 'not a directory\n',
    })

    const response = await fetch(`${handle.url}/api/projects`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      current: { id: string; name: string; root: string; current: boolean }
      projects: Array<{ id: string; name: string; root: string; current?: boolean }>
    }

    expect(body.current).toEqual({ id: 'alpha', name: 'Alpha', root, current: true })
    expect(body.projects).toEqual([
      { id: 'alpha', name: 'Alpha', root, current: true },
      { id: 'beta', name: 'Beta', root: join(sandbox, 'beta') },
      { id: 'gamma', name: 'gamma', root: join(sandbox, 'gamma') },
    ])
    expect(body.projects.some((project) => project.id === 'not-a-project')).toBe(false)
    expect(body.projects.some((project) => project.id === 'a-file')).toBe(false)
  })

  it('sorts by name and then id', async () => {
    const { sandbox, root, handle } = await startSiblings({
      'alpha/mt.json': JSON.stringify({ project: { name: 'Same' } }),
      'beta/mt.json': JSON.stringify({ project: { name: 'Same' } }),
      'zeta/mt.json': JSON.stringify({ project: { name: 'Alpha' } }),
    })

    const body = (await (await fetch(`${handle.url}/api/projects`)).json()) as {
      projects: Array<{ id: string; name: string }>
    }
    expect(body.projects.map((project) => project.id)).toEqual(['zeta', 'alpha', 'beta'])
    expect(body.projects[1]).toMatchObject({ id: 'alpha', name: 'Same' })
    expect(root.endsWith('alpha')).toBe(true)
    expect(sandbox.length).toBeGreaterThan(0)
  })

  it('keeps the current project even without mt.json in its directory', async () => {
    const { root, handle } = await startSiblings({
      'beta/mt.json': JSON.stringify({ project: { name: 'Beta' } }),
    })

    const body = (await (await fetch(`${handle.url}/api/projects`)).json()) as {
      current: { id: string; name: string; root: string; current: boolean }
      projects: Array<{ id: string; root: string; current?: boolean }>
    }
    expect(body.current).toEqual({ id: 'alpha', name: 'alpha', root, current: true })
    expect(body.projects).toEqual([
      { id: 'alpha', name: 'alpha', root, current: true },
      { id: 'beta', name: 'Beta', root: join(root, '..', 'beta') },
    ])
  })
})
