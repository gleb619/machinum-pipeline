import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { resetSearchRebuilds } from '../../server/utils/search-rebuild.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  resetSearchRebuilds()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(files: Record<string, string>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-methods-'))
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

function pipelineModule(id: string): string {
  return `const source = {
  uri: 'probe://${id}',
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'one', meta: {} }
  },
}

const target = {
  uri: 'mem://out',
  async open() {},
  async write() {},
  async close() {},
}

export default {
  id: '${id}',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'probe://${id}', instance: source } },
    { type: 'target', config: { uri: 'mem://out', instance: target } },
  ],
}
`
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function expectMethodNotAllowed(
  url: string,
  methods: readonly string[],
  allow: string,
): Promise<void> {
  for (const method of methods) {
    const response = await fetch(url, { method })
    expect({ method, status: response.status }).toEqual({ method, status: 405 })
    expect({ method, allow: response.headers.get('allow') }).toEqual({ method, allow })
  }
}

describe('mutation routes are POST-only', () => {
  it('answers 405 to GET/PUT/DELETE/PATCH /api/install without starting a run', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({ scripts: { install: 'scripts/install.mjs' } }),
      'scripts/install.mjs': pipelineModule('install-guard'),
    })

    await expectMethodNotAllowed(
      `${handle.url}/api/install`,
      ['GET', 'PUT', 'DELETE', 'PATCH'],
      'POST',
    )
    expect(await exists(join(root, '.mt', 'runs'))).toBe(false)

    const post = await fetch(`${handle.url}/api/install`, { method: 'POST' })
    expect(post.status).toBe(200)
  }, 20000)

  it('answers 405 to GET/PUT/DELETE/PATCH /api/search/rebuild without starting a run', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({}),
      'pipelines/search-index.ts': pipelineModule('search-rebuild-guard'),
    })

    await expectMethodNotAllowed(
      `${handle.url}/api/search/rebuild`,
      ['GET', 'PUT', 'DELETE', 'PATCH'],
      'POST',
    )
    expect(await exists(join(root, '.mt', 'runs'))).toBe(false)
  }, 20000)

  it('still starts the rebuild on POST and returns the runId', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({}),
      'pipelines/search-index.ts': pipelineModule('search-rebuild-run'),
    })

    const response = await fetch(`${handle.url}/api/search/rebuild`, { method: 'POST' })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { runId?: string }
    expect(typeof body.runId).toBe('string')
    if (!body.runId) throw new Error('rebuild did not return a runId')

    const statePath = join(root, '.mt', 'runs', body.runId, 'state.json')
    await vi.waitFor(
      async () => {
        const state = JSON.parse(await readFile(statePath, 'utf-8')) as { state?: string }
        expect(state.state).toBe('done')
      },
      { timeout: 10000 },
    )
  }, 20000)
})
