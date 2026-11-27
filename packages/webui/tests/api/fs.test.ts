import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { MAX_FILE_BYTES } from '../../server/utils/fs-explorer.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(files: Record<string, string>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-fs-'))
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

function tree(handle: BackendHandle, path?: string): Promise<Response> {
  const query = path === undefined ? '' : `?path=${encodeURIComponent(path)}`
  return fetch(`${handle.url}/api/fs/tree${query}`)
}

function file(handle: BackendHandle, path: string): Promise<Response> {
  return fetch(`${handle.url}/api/fs/file?path=${encodeURIComponent(path)}`)
}

const FIXTURE = {
  'mt.json': '{}',
  'chapters/intro.md': '# Intro',
  'chapters/one/draft.md': 'draft',
  'pipelines/books.ts': 'export default 1',
  '.env': 'SECRET=1',
  '.env.local': 'SECRET=2',
  'deploy/tls.key': 'key material',
  'node_modules/pkg/index.js': 'x',
  '.git/HEAD': 'ref',
  '.pnpm-store/v3/blob': 'x',
  '.mt/runs/run-1/logs/step.log': 'log line',
}

describe('GET /api/fs/tree', () => {
  it('lists depth-1 root entries, dirs first, without secrets or excluded dirs', async () => {
    const { handle } = await startProject(FIXTURE)
    const res = await tree(handle)
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      path: string
      entries: { name: string; path: string; type: string }[]
      truncated: boolean
    }
    expect(body.path).toBe('')
    expect(body.truncated).toBe(false)
    const names = body.entries.map((entry) => entry.name)
    expect(names).not.toContain('.env')
    expect(names).not.toContain('.env.local')
    expect(names).not.toContain('.git')
    expect(names).not.toContain('node_modules')
    expect(names).not.toContain('.pnpm-store')
    expect(names).toContain('chapters')
    expect(names).toContain('mt.json')
    const firstFile = body.entries.findIndex((entry) => entry.type === 'file')
    const lastDir = body.entries.map((entry) => entry.type).lastIndexOf('dir')
    expect(lastDir).toBeLessThan(firstFile)
  })

  it('is lazy: a directory listing carries no grandchildren', async () => {
    const { handle } = await startProject(FIXTURE)
    const res = await tree(handle, 'chapters')
    const body = (await res.json()) as { entries: { path: string; type: string }[] }
    const paths = body.entries.map((entry) => entry.path)
    expect(paths).toContain('chapters/intro.md')
    expect(paths).toContain('chapters/one')
    expect(paths).not.toContain('chapters/one/draft.md')
  })

  it('rejects traversal and absolute paths', async () => {
    const { handle } = await startProject(FIXTURE)
    for (const bad of ['../', '..', '/etc', 'chapters/../../x', 'a\\b']) {
      const res = await tree(handle, bad)
      expect(res.status, bad).toBe(400)
      const body = (await res.json()) as { error: string }
      expect(body.error).toBeTruthy()
    }
  })

  it('denies secret directories with 403', async () => {
    const { handle } = await startProject(FIXTURE)
    for (const bad of ['.git', 'node_modules', '.pnpm-store']) {
      const res = await tree(handle, bad)
      expect(res.status, bad).toBe(403)
    }
  })

  it('answers 404 for a missing directory and 400 for a file', async () => {
    const { handle } = await startProject(FIXTURE)
    expect((await tree(handle, 'nope')).status).toBe(404)
    expect((await tree(handle, 'mt.json')).status).toBe(400)
  })

  it('lists run logs under .mt/runs', async () => {
    const { handle } = await startProject(FIXTURE)
    const res = await tree(handle, '.mt/runs/run-1/logs')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { entries: { name: string }[] }
    expect(body.entries.map((entry) => entry.name)).toContain('step.log')
  })
})

describe('GET /api/fs/file', () => {
  it('serves a text file', async () => {
    const { handle } = await startProject(FIXTURE)
    const res = await file(handle, 'chapters/intro.md')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { path: string; text: string; truncated: boolean }
    expect(body).toEqual({ path: 'chapters/intro.md', text: '# Intro', truncated: false })
  })

  it('rejects traversal, absolute paths and missing files', async () => {
    const { handle } = await startProject(FIXTURE)
    expect((await file(handle, '../outside.txt')).status).toBe(400)
    expect((await file(handle, '/etc/passwd')).status).toBe(400)
    expect((await file(handle, 'chapters/nope.md')).status).toBe(404)
  })

  it('never serves secrets, even when requested directly', async () => {
    const { handle } = await startProject(FIXTURE)
    for (const secret of ['.env', '.env.local', 'deploy/tls.key', '.git/HEAD']) {
      const res = await file(handle, secret)
      expect(res.status, secret).toBe(403)
      const body = (await res.json()) as { error: string }
      expect(body.error).toContain('Forbidden')
    }
  })

  it('caps large files and marks them truncated', async () => {
    const { handle } = await startProject({ 'big.txt': 'x'.repeat(MAX_FILE_BYTES + 100) })
    const res = await file(handle, 'big.txt')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { text: string; truncated: boolean }
    expect(body.truncated).toBe(true)
    expect(body.text.length).toBe(MAX_FILE_BYTES)
  })
})
