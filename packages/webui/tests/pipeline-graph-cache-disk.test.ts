import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { importPipelineModule } from '@mt/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPipelineGraphCache,
  pipelineGraphResultFor,
} from '../server/utils/pipeline-graph-cache.js'

vi.mock('@mt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mt/core')>()
  return { ...actual, importPipelineModule: vi.fn(actual.importPipelineModule) }
})

const SOURCE = `import { definePipeline } from '@mt/core'

const input = {
  uri: 'mock://in',
  lifestyle: 'replay',
  async *start() {
    yield { item: 'one' }
  },
}
const output = {
  uri: 'mock://out',
  async open() {},
  async write() {},
  async close() {},
}

export default definePipeline({ id: 'cache-demo' }).from(input).flatMap((exchange) => [exchange]).to(output)
`

const roots: string[] = []

async function makeProject(): Promise<{ projectRoot: string; declared: string; path: string }> {
  // Under the package so runtime-imported modules resolve `@mt/core` from the workspace.
  const projectRoot = await mkdtemp(join(import.meta.dirname, 'graph-disk.ignore.'))
  roots.push(projectRoot)
  await writeFile(
    join(projectRoot, 'mt.json'),
    JSON.stringify({ pipelines: ['pipelines/basic.mjs'] }),
  )
  await mkdir(join(projectRoot, 'pipelines'), { recursive: true })
  const path = join(projectRoot, 'pipelines', 'basic.mjs')
  await writeFile(path, SOURCE)
  return { projectRoot, declared: 'pipelines/basic.mjs', path }
}

function diskDir(projectRoot: string): string {
  return join(projectRoot, '.mt', 'cache', 'graph')
}

afterEach(async () => {
  clearPipelineGraphCache()
  vi.mocked(importPipelineModule).mockClear()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('pipeline graph disk cache', () => {
  it('answers a cold process from disk without importing the pipeline module', async () => {
    const args = await makeProject()
    const first = await pipelineGraphResultFor(args)
    expect(first.cache).toBe('built')
    expect(first.stale).toBe(false)
    expect(vi.mocked(importPipelineModule)).toHaveBeenCalledTimes(1)

    // Simulate a fresh server process: memory gone, the .mt/cache/graph file stays.
    clearPipelineGraphCache()
    vi.mocked(importPipelineModule).mockClear()

    const cold = await pipelineGraphResultFor(args)
    expect(cold.cache).toBe('disk')
    expect(vi.mocked(importPipelineModule)).not.toHaveBeenCalled()
    expect(cold.graphs).toEqual(first.graphs)
    expect(cold.etag).toBe(first.etag)
    expect(cold.builtAt).toBe(first.builtAt)
  })

  it('imports the module once for every exported pipeline of one build', async () => {
    const args = await makeProject()
    await writeFile(
      args.path,
      `${SOURCE}
export const second = definePipeline({ id: 'second' }).from(input).to(output)
export const third = definePipeline({ id: 'third' }).from(input).to(output)
`,
    )
    const result = await pipelineGraphResultFor(args)
    expect(result.graphs.map((graph) => graph.name)).toEqual(['cache-demo', 'second', 'third'])
    // Re-importing per export through the dev tsx loader cost ~2 s each; the build must reuse
    // the namespace it already has.
    expect(vi.mocked(importPipelineModule)).toHaveBeenCalledTimes(1)
  })

  it('writes a versioned wrapper with the live fingerprint', async () => {
    const args = await makeProject()
    const built = await pipelineGraphResultFor(args)
    const names = (await readdir(diskDir(args.projectRoot))).filter((name) =>
      name.endsWith('.json'),
    )
    expect(names).toHaveLength(1)
    const raw = JSON.parse(
      await readFile(join(diskDir(args.projectRoot), names[0] ?? ''), 'utf8'),
    ) as {
      version: number
      declared: string
      builtAt: number
      pipelineMtimeMs: number
      pipelineSize: number
      configHash: string
      graphs: unknown[]
    }
    expect(raw.version).toBe(2)
    expect(raw.declared).toBe('pipelines/basic.mjs')
    expect(raw.builtAt).toBe(built.builtAt)
    expect(typeof raw.pipelineMtimeMs).toBe('number')
    expect(raw.pipelineSize).toBe(SOURCE.length)
    expect(raw.configHash).toMatch(/^[0-9a-f]{64}$/)
    expect(raw.graphs).toHaveLength(1)
  })

  it('keeps the graph when only UI settings change in mt.json', async () => {
    const args = await makeProject()
    const first = await pipelineGraphResultFor(args)
    await writeFile(
      join(args.projectRoot, 'mt.json'),
      JSON.stringify({
        pipelines: ['pipelines/basic.mjs'],
        settings: { ui: { mode: 'flow', split: 30, sidebar: { panel: 'runs' } } },
      }),
    )
    // The Studio writes settings.ui on every layout change; that cannot change a graph.
    const second = await pipelineGraphResultFor(args)
    expect(second.cache).toBe('memory')
    expect(second.etag).toBe(first.etag)
    expect(vi.mocked(importPipelineModule)).toHaveBeenCalledTimes(1)
  })

  it('rebuilds when a graph-relevant config value changes', async () => {
    const args = await makeProject()
    const first = await pipelineGraphResultFor(args)
    await writeFile(
      join(args.projectRoot, 'mt.json'),
      JSON.stringify({
        pipelines: ['pipelines/basic.mjs'],
        uris: { en: 'mock://in' },
      }),
    )
    const second = await pipelineGraphResultFor(args)
    expect(second.cache).toBe('built')
    expect(second.etag).not.toBe(first.etag)
    expect(vi.mocked(importPipelineModule)).toHaveBeenCalledTimes(2)
  })

  it('rebuilds when the file fingerprint changes and ignores the old disk entry', async () => {
    const args = await makeProject()
    const first = await pipelineGraphResultFor(args)
    await writeFile(args.path, `${SOURCE}// edited\n`)
    const rebuilt = await pipelineGraphResultFor(args)
    expect(rebuilt.cache).toBe('built')
    expect(rebuilt.stale).toBe(false)
    expect(rebuilt.graphs).not.toBe(first.graphs)
    expect(rebuilt.etag).not.toBe(first.etag)
    expect(vi.mocked(importPipelineModule)).toHaveBeenCalledTimes(2)
  })

  it('serves stale graphs immediately and rebuilds in the background', async () => {
    const args = await makeProject()
    const first = await pipelineGraphResultFor(args)
    await writeFile(args.path, `${SOURCE}// edited again\n`)

    const stale = await pipelineGraphResultFor({ ...args, backgroundRevalidate: true })
    expect(stale.stale).toBe(true)
    expect(stale.graphs).toBe(first.graphs)
    expect(stale.etag).toBe(first.etag)

    await vi.waitFor(
      async () => {
        const fresh = await pipelineGraphResultFor({ ...args, backgroundRevalidate: true })
        expect(fresh.stale).toBe(false)
        expect(fresh.graphs).not.toBe(first.graphs)
      },
      { timeout: 15_000, interval: 25 },
    )
  })

  it('keeps the 20 newest disk entries', async () => {
    const args = await makeProject()
    const dir = diskDir(args.projectRoot)
    await mkdir(dir, { recursive: true })
    const now = Date.now()
    for (let index = 0; index < 25; index += 1) {
      const file = join(dir, `dummy-${index}.json`)
      await writeFile(file, '{}')
      // dummy-0 is the oldest, dummy-24 the newest.
      const stamp = new Date(now - (1000 - index) * 1000)
      await utimes(file, stamp, stamp)
    }

    const built = await pipelineGraphResultFor(args)
    const names = (await readdir(dir)).filter((name) => name.endsWith('.json'))
    expect(names).toHaveLength(20)
    expect(names).not.toContain('dummy-0.json')
    expect(names).not.toContain('dummy-5.json')
    expect(names).toContain('dummy-6.json')
    expect(names).toContain('dummy-24.json')
    const etagHash = built.etag.replaceAll('"', '')
    expect(names).toContain(`${etagHash}.json`)
  })
})
