import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface Siblings {
  sandbox: string
  alpha: string
  beta: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function writeProject(root: string, name: string, pipeline: string): Promise<void> {
  await mkdir(join(root, 'pipelines'), { recursive: true })
  await writeFile(
    join(root, 'mt.json'),
    JSON.stringify({ project: { name }, pipelines: [pipeline] }),
  )
  await writeFile(join(root, pipeline), 'export default {}\n')
}

async function startSiblings(): Promise<Siblings> {
  const sandbox = await mkdtemp(join(tmpdir(), 'mt-webui-project-header-'))
  const alpha = join(sandbox, 'alpha')
  const beta = join(sandbox, 'beta')
  await writeProject(alpha, 'Alpha', 'pipelines/alpha.ts')
  await writeProject(beta, 'Beta', 'pipelines/beta.ts')
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: alpha,
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(sandbox, { recursive: true, force: true })
  })
  return { sandbox, alpha, beta, handle }
}

async function pipelines(
  handle: BackendHandle,
  projectId?: string,
): Promise<Array<{ path: string; declared: string }>> {
  const response = await fetch(`${handle.url}/api/pipelines`, {
    headers: projectId === undefined ? {} : { 'x-mt-project': projectId },
  })
  expect(response.status).toBe(200)
  return (await response.json()) as Array<{ path: string; declared: string }>
}

describe('x-mt-project header', () => {
  it('serves the current project without the header', async () => {
    const { alpha, handle } = await startSiblings()
    expect(await pipelines(handle)).toEqual([
      { path: join(alpha, 'pipelines/alpha.ts'), declared: 'pipelines/alpha.ts' },
    ])
  })

  it('switches to a sibling project named by the header', async () => {
    const { alpha, beta, handle } = await startSiblings()
    expect(await pipelines(handle, 'beta')).toEqual([
      { path: join(beta, 'pipelines/beta.ts'), declared: 'pipelines/beta.ts' },
    ])
    // The header keeps the current project id working as before.
    expect(await pipelines(handle, 'alpha')).toEqual([
      { path: join(alpha, 'pipelines/alpha.ts'), declared: 'pipelines/alpha.ts' },
    ])
  })

  it('falls back to the serve root for empty, malformed and traversal ids', async () => {
    const { alpha, handle } = await startSiblings()
    const expected = [{ path: join(alpha, 'pipelines/alpha.ts'), declared: 'pipelines/alpha.ts' }]
    for (const header of [
      '',
      '   ',
      '.',
      '..',
      '../beta',
      'beta/../alpha',
      '/etc',
      'a b',
      '..\\beta',
      'missing-project',
    ]) {
      expect(await pipelines(handle, header), JSON.stringify(header)).toEqual(expected)
    }
  })

  it('keeps /api/projects anchored on the selected project', async () => {
    const { beta, handle } = await startSiblings()
    const response = await fetch(`${handle.url}/api/projects`, {
      headers: { 'x-mt-project': 'beta' },
    })
    const body = (await response.json()) as { current: { id: string; root: string } }
    expect(body.current).toEqual(expect.objectContaining({ id: 'beta', root: beta }))
  })
})
