import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { MAX_FILE_BYTES, MAX_FILE_SLICE_BYTES } from '../../server/utils/fs-explorer.js'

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

function file(
  handle: BackendHandle,
  path: string,
  range: { offset?: number; limit?: number } = {},
): Promise<Response> {
  const params = new URLSearchParams({ path })
  if (range.offset !== undefined) params.set('offset', String(range.offset))
  if (range.limit !== undefined) params.set('limit', String(range.limit))
  return fetch(`${handle.url}/api/fs/file?${params.toString()}`)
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
    const body = (await res.json()) as {
      path: string
      text: string
      offset: number
      nextOffset: number | null
      size: number
      truncated: boolean
    }
    expect(body).toEqual({
      path: 'chapters/intro.md',
      text: '# Intro',
      offset: 0,
      nextOffset: null,
      size: 7,
      truncated: false,
    })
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
    const body = (await res.json()) as {
      text: string
      offset: number
      nextOffset: number | null
      size: number
      truncated: boolean
    }
    expect(body.truncated).toBe(true)
    expect(body.text.length).toBe(MAX_FILE_BYTES)
    expect(body.offset).toBe(0)
    expect(body.nextOffset).toBe(MAX_FILE_BYTES)
    expect(body.size).toBe(MAX_FILE_BYTES + 100)
  })

  it('serves an explicit offset-zero slice identical to the default', async () => {
    const { handle } = await startProject({ 'notes.txt': 'hello world' })
    const plain = (await (await file(handle, 'notes.txt')).json()) as { text: string }
    const explicit = (await (await file(handle, 'notes.txt', { offset: 0 })).json()) as {
      text: string
      offset: number
    }
    expect(explicit.text).toBe(plain.text)
    expect(explicit.offset).toBe(0)
  })

  it('serves a middle slice with a next offset', async () => {
    const { handle } = await startProject({ 'letters.txt': 'abcdefghij' })
    const res = await file(handle, 'letters.txt', { offset: 3, limit: 4 })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      text: string
      offset: number
      nextOffset: number | null
      size: number
      truncated: boolean
    }
    expect(body).toEqual({
      path: 'letters.txt',
      text: 'defg',
      offset: 3,
      nextOffset: 7,
      size: 10,
      truncated: true,
    })
  })

  it('answers an empty final slice past EOF', async () => {
    const { handle } = await startProject({ 'letters.txt': 'abcdefghij' })
    const res = await file(handle, 'letters.txt', { offset: 50 })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      text: string
      offset: number
      nextOffset: number | null
      size: number
      truncated: boolean
    }
    expect(body).toEqual({
      path: 'letters.txt',
      text: '',
      offset: 10,
      nextOffset: null,
      size: 10,
      truncated: false,
    })
  })

  it('clamps a limit above the 1 MiB slice cap', async () => {
    const size = MAX_FILE_SLICE_BYTES + 500
    const { handle } = await startProject({ 'huge.txt': 'x'.repeat(size) })
    const res = await file(handle, 'huge.txt', { offset: 0, limit: MAX_FILE_SLICE_BYTES * 4 })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      text: string
      nextOffset: number | null
      size: number
      truncated: boolean
    }
    expect(body.text.length).toBe(MAX_FILE_SLICE_BYTES)
    expect(body.nextOffset).toBe(MAX_FILE_SLICE_BYTES)
    expect(body.size).toBe(size)
    expect(body.truncated).toBe(true)
  })

  it('rejects negative or non-numeric offsets and limits', async () => {
    const { handle } = await startProject({ 'notes.txt': 'hello' })
    for (const query of [
      'path=notes.txt&offset=-1',
      'path=notes.txt&offset=abc',
      'path=notes.txt&offset=1.5',
      'path=notes.txt&limit=0',
      'path=notes.txt&limit=xyz',
    ]) {
      const res = await fetch(`${handle.url}/api/fs/file?${query}`)
      expect(res.status, query).toBe(400)
    }
  })

  it('keeps the secret deny-list for ranged requests', async () => {
    const { handle } = await startProject(FIXTURE)
    for (const secret of ['.env', 'deploy/tls.key']) {
      const res = await file(handle, secret, { offset: 0, limit: 10 })
      expect(res.status, secret).toBe(403)
    }
  })
})
