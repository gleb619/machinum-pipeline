import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

interface TypingsBody {
  schemaVersion: number
  version: string
  etag: string
  files: Array<{ path: string; content: string }>
  compilerOptions: {
    strict: boolean
    noImplicitAny: boolean
    skipLibCheck: boolean
    baseUrl: string
    paths: Record<string, string[]>
  }
  packages: Array<{ name: string; version: string; declarations: number; bytes: number }>
  bytes: number
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../')
const hasDist = (pkg: string) => existsSync(join(repoRoot, 'packages', pkg, 'dist', 'index.d.ts'))

async function startProject(): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-typings-'))
  await writeFile(join(root, 'mt.json'), JSON.stringify({ project: { name: 'typings' } }))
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

describe('GET /api/editor/typings', () => {
  it('serves the real @mt/* declarations for the Monaco editor', async () => {
    const { handle } = await startProject()
    const res = await fetch(`${handle.url}/api/editor/typings`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as TypingsBody

    expect(body.schemaVersion).toBe(1)
    expect(body.version).toMatch(/^[0-9a-f]{16}$/)
    expect(body.etag).toBe(`"${body.version}"`)
    expect(res.headers.get('etag')).toBe(body.etag)
    expect(body.bytes).toBeGreaterThan(10_000)

    expect(body.files.length).toBeGreaterThan(10)
    for (const file of body.files) {
      expect(file.path.startsWith('node_modules/@mt/')).toBe(true)
      expect(file.path.endsWith('.d.ts')).toBe(true)
      expect(file.content.length).toBeGreaterThan(0)
    }
    expect(body.files.some((file) => file.path === 'node_modules/@mt/core/dist/index.d.ts')).toBe(
      true,
    )
    if (hasDist('tools')) {
      const tools = body.files.find(
        (file) => file.path === 'node_modules/@mt/tools/dist/index.d.ts',
      )
      expect(tools?.content).toContain('export')
      expect(body.packages.map((entry) => entry.name)).toContain('@mt/tools')
    }
    const core = body.files.find((file) => file.path === 'node_modules/@mt/core/dist/index.d.ts')
    expect(core?.content).toContain('definePipeline')

    expect(body.compilerOptions.strict).toBe(true)
    expect(body.compilerOptions.noImplicitAny).toBe(true)
    expect(body.compilerOptions.skipLibCheck).toBe(true)
    expect(body.compilerOptions.baseUrl).toBe('file:///')
    expect(body.compilerOptions.paths['@mt/*']).toEqual(['node_modules/@mt/*/dist/index.d.ts'])
  })

  it('answers a matching If-None-Match with a bodyless 304', async () => {
    const { handle } = await startProject()
    const first = await fetch(`${handle.url}/api/editor/typings`)
    const etag = first.headers.get('etag')
    expect(etag).toBeTruthy()

    const second = await fetch(`${handle.url}/api/editor/typings`, {
      headers: { 'if-none-match': etag ?? '' },
    })
    expect(second.status).toBe(304)
    expect(await second.text()).toBe('')

    const stale = await fetch(`${handle.url}/api/editor/typings`, {
      headers: { 'if-none-match': '"deadbeefdeadbeef"' },
    })
    expect(stale.status).toBe(200)
  })
})
