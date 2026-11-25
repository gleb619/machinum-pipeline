import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

const ORIGINAL = 'export default { name: "one" }\n'
const UNTOUCHED = 'export default { name: "two" }\n'
const MAX_SOURCE_BYTES = 2 * 1024 * 1024

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-source-write-'))
  await mkdir(join(root, 'pipelines'), { recursive: true })
  await writeFile(
    join(root, 'mt.json'),
    JSON.stringify({ pipelines: ['pipelines/one.ts', 'pipelines/two.ts'] }),
  )
  await writeFile(join(root, 'pipelines/one.ts'), ORIGINAL)
  await writeFile(join(root, 'pipelines/two.ts'), UNTOUCHED)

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

function sourceUrl(handle: BackendHandle, declared: string): string {
  return `${handle.url}/api/pipelines/source?declared=${encodeURIComponent(declared)}`
}

function put(handle: BackendHandle, declared: string, body: BodyInit): Promise<Response> {
  return fetch(sourceUrl(handle, declared), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
}

describe('PUT /api/pipelines/source', () => {
  it('atomically replaces one declared file and round-trips through GET', async () => {
    const { root, handle } = await startProject()
    const next = 'export default { name: "one", edited: true }\n'

    const response = await put(handle, './pipelines/one.ts', JSON.stringify({ text: next }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      declared: 'pipelines/one.ts',
      path: join(root, 'pipelines/one.ts'),
      text: next,
    })

    expect(await readFile(join(root, 'pipelines/one.ts'), 'utf8')).toBe(next)
    expect(await readFile(join(root, 'pipelines/two.ts'), 'utf8')).toBe(UNTOUCHED)

    const read = await fetch(sourceUrl(handle, 'pipelines/one.ts'))
    expect(read.status).toBe(200)
    expect(read.headers.get('cache-control')).toBe('no-store')
    expect(((await read.json()) as { text: string }).text).toBe(next)
  })

  it('refuses undeclared and out-of-root paths without touching them', async () => {
    const { root, handle } = await startProject()

    const undeclared = await put(handle, 'mt.json', JSON.stringify({ text: '{"pipelines":[]}' }))
    expect(undeclared.status).toBe(404)
    expect(await undeclared.json()).toEqual({ error: 'Pipeline not declared: mt.json' })

    const outside = await put(handle, '../outside.ts', JSON.stringify({ text: 'escaped' }))
    expect(outside.status).toBe(400)
    expect(await outside.json()).toEqual({ error: 'Path outside project' })

    expect(await readFile(join(root, 'mt.json'), 'utf8')).toBe(
      JSON.stringify({ pipelines: ['pipelines/one.ts', 'pipelines/two.ts'] }),
    )
  })

  it('rejects malformed JSON and a missing text field', async () => {
    const { root, handle } = await startProject()

    const malformed = await put(handle, 'pipelines/one.ts', '{ not json')
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toEqual({ error: 'Invalid JSON body' })

    const missing = await put(handle, 'pipelines/one.ts', JSON.stringify({ value: 'nope' }))
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({ error: 'text is required' })

    expect(await readFile(join(root, 'pipelines/one.ts'), 'utf8')).toBe(ORIGINAL)
  })

  it('rejects a source larger than the editor limit', async () => {
    const { root, handle } = await startProject()
    const tooLarge = 'x'.repeat(MAX_SOURCE_BYTES + 1)

    const response = await put(handle, 'pipelines/one.ts', JSON.stringify({ text: tooLarge }))
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({
      error: `Source exceeds ${MAX_SOURCE_BYTES} bytes`,
    })
    expect(await readFile(join(root, 'pipelines/one.ts'), 'utf8')).toBe(ORIGINAL)
  })

  it('keeps GET behaviour identical for a missing declared parameter', async () => {
    const { handle } = await startProject()
    const response = await fetch(`${handle.url}/api/pipelines/source`)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'declared is required' })
  })
})
