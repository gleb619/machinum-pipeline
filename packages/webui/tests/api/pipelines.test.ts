import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

/** Write a throwaway project (no pipeline is ever imported) and serve it. */
async function startProject(files: Record<string, string>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-pipelines-'))
  for (const [path, contents] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
  }
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, handle }
}

const PIPELINE_STUB = 'export default {}\n'

describe('GET /api/pipelines', () => {
  it('lists a declared pipeline and skips a declared-but-missing file', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({
        pipelines: ['pipelines/one.ts', 'pipelines/gone.ts'],
      }),
      'pipelines/one.ts': PIPELINE_STUB,
    })

    const response = await fetch(`${handle.url}/api/pipelines`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { path: join(root, 'pipelines/one.ts'), declared: 'pipelines/one.ts' },
    ])
  })

  it('lists a pipeline declared only in an imported config file', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({ imports: ['./mt.extra.json'] }),
      'mt.extra.json': JSON.stringify({ pipelines: ['pipelines/extra.ts'] }),
      'pipelines/extra.ts': PIPELINE_STUB,
    })

    const response = await fetch(`${handle.url}/api/pipelines`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      { path: join(root, 'pipelines/extra.ts'), declared: 'pipelines/extra.ts' },
    ])
  })

  it('surfaces a malformed mt.json as an error instead of an empty list', async () => {
    const { root, handle } = await startProject({ 'mt.json': JSON.stringify({}) })
    // Corrupt it after startup: `startBackend` itself reads mt.json for the serve token.
    await writeFile(join(root, 'mt.json'), '{ not json')

    const response = await fetch(`${handle.url}/api/pipelines`)
    expect(response.status).toBe(500)
    const body: unknown = await response.json()
    expect(Array.isArray(body)).toBe(false)
    expect(body).not.toEqual([])
  })
})
