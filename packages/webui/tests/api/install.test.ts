import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(files: Record<string, string>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-install-'))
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

function install(handle: BackendHandle): Promise<Response> {
  return fetch(`${handle.url}/api/install`, { method: 'POST' })
}

function pipelineModule(body: string, id = 'install-fixture'): string {
  return `const source = {
  uri: 'probe://install',
  lifestyle: 'resumable',
  async *start() {
    ${body}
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
    { type: 'source', config: { uri: 'probe://install', instance: source } },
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

describe('POST /api/install', () => {
  it('runs mt.json scripts.install and records a completed run', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({ scripts: { install: 'scripts/install.mjs' } }),
      'scripts/install.mjs': pipelineModule(''),
    })

    const response = await install(handle)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      script: 'scripts/install.mjs',
      message: 'Install script completed',
    })

    const runs = await readdir(join(root, '.mt', 'runs'))
    expect(runs).toHaveLength(1)
    const runId = runs[0]
    expect(runId).toBeDefined()
    if (!runId) throw new Error('install run not recorded')
    const state = JSON.parse(
      await readFile(join(root, '.mt', 'runs', runId, 'state.json'), 'utf-8'),
    ) as { state: string }
    expect(state.state).toBe('done')
  })

  it('returns 400 when scripts.install is missing', async () => {
    const { handle } = await startProject({ 'mt.json': JSON.stringify({}) })
    const response = await install(handle)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'no scripts.install defined in mt.json' })
  })

  it('returns 500 when the install module is not a pipeline', async () => {
    const { handle } = await startProject({
      'mt.json': JSON.stringify({ scripts: { install: 'scripts/bad.mjs' } }),
      'scripts/bad.mjs': 'export default {}\n',
    })
    const response = await install(handle)
    expect(response.status).toBe(500)
    const body = (await response.json()) as { error: string }
    expect(body.error).toContain("Invalid install script 'scripts/bad.mjs'")
  })

  it('rejects a second concurrent install with 409', async () => {
    const { root, handle } = await startProject({
      'mt.json': JSON.stringify({ scripts: { install: 'scripts/gated.mjs' } }),
    })
    const started = join(root, 'started.flag')
    const release = join(root, 'release.flag')
    await mkdir(join(root, 'scripts'), { recursive: true })
    await writeFile(
      join(root, 'scripts', 'gated.mjs'),
      pipelineModule(
        `
    await writeFile(${JSON.stringify(started)}, '')
    const deadline = Date.now() + 10_000
    while (!(await exists(${JSON.stringify(release)}))) {
      if (Date.now() > deadline) throw new Error('gate timeout')
      await new Promise((resolve) => setTimeout(resolve, 25))
    }`,
        'install-gated',
      ).replace(
        'const source = {',
        "import { access, writeFile } from 'node:fs/promises'\nconst exists = async (path) => access(path).then(() => true, () => false)\n\nconst source = {",
      ),
    )

    const first = install(handle)
    await vi.waitFor(async () => expect(await exists(started)).toBe(true), { timeout: 5000 })

    const second = await install(handle)
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ error: 'install already running' })

    await writeFile(release, '')
    const done = await first
    expect(done.status).toBe(200)
  }, 20000)
})
