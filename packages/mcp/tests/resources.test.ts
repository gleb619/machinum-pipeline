import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { handleResourcesList, handleResourcesRead } from '../src/handlers.js'

const PIPELINE_SOURCE = [
  "import { definePipeline } from '@mt/core'",
  '',
  "export default definePipeline('sample')",
  "  .from('file://./in')",
  "  .to('file://./out')",
  '',
].join('\n')

const RUN_STATE = JSON.stringify({ runId: 'run-1', state: 'done', pipelineId: 'sample' }, null, 2)

const created: string[] = []

afterEach(async () => {
  while (created.length > 0) {
    const dir = created.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

/** A throwaway project with one pipeline and one stored run. */
async function createProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-mcp-resources-'))
  created.push(root)
  await mkdir(join(root, 'pipelines'), { recursive: true })
  await writeFile(join(root, 'mt.json'), JSON.stringify({ pipelines: ['pipelines/sample.ts'] }))
  await writeFile(join(root, 'pipelines', 'sample.ts'), PIPELINE_SOURCE)
  await mkdir(join(root, '.mt', 'runs', 'run-1'), { recursive: true })
  await writeFile(join(root, '.mt', 'runs', 'run-1', 'state.json'), RUN_STATE)
  return root
}

describe('resources/list', () => {
  it('lists one entry per pipeline and per run', async () => {
    const root = await createProject()
    const { resources } = await handleResourcesList(root)

    const uris = resources.map((resource) => resource.uri)
    expect(uris).toContain('mt://pipeline/pipelines/sample.ts')
    expect(uris).toContain('mt://run/run-1')
    expect(resources).toHaveLength(2)
  })

  it('emits root-relative pipeline URIs, never absolute paths', async () => {
    const root = await createProject()
    const { resources } = await handleResourcesList(root)

    const pipeline = resources.find((resource) => resource.uri.startsWith('mt://pipeline/'))
    expect(pipeline?.uri).toBe('mt://pipeline/pipelines/sample.ts')
    expect(pipeline?.uri).not.toContain(root)
  })
})

describe('resources/read — pipelines', () => {
  it('returns the pipeline source for a URI from resources/list', async () => {
    const root = await createProject()
    const { resources } = await handleResourcesList(root)
    const uri = resources.find((resource) => resource.uri.startsWith('mt://pipeline/'))?.uri ?? ''

    const result = await handleResourcesRead({ uri }, root)

    expect(result.contents[0]?.text).toBe(PIPELINE_SOURCE)
    expect(result.contents[0]?.mimeType).toBe('text/plain')
    expect(result.contents[0]?.text).not.toContain('"path"')
  })

  it('rejects a URI with a .. segment', async () => {
    const root = await createProject()

    await expect(handleResourcesRead({ uri: 'mt://pipeline/../outside.ts' }, root)).rejects.toThrow(
      /Path traversal/,
    )
  })

  it('rejects an absolute path inside the URI', async () => {
    const root = await createProject()

    await expect(handleResourcesRead({ uri: 'mt://pipeline//etc/passwd' }, root)).rejects.toThrow(
      /Absolute paths/,
    )
  })
})

describe('resources/read — runs', () => {
  it('returns the stored state.json for a run URI', async () => {
    const root = await createProject()

    const result = await handleResourcesRead({ uri: 'mt://run/run-1' }, root)

    expect(result.contents[0]?.mimeType).toBe('application/json')
    expect(JSON.parse(result.contents[0]?.text ?? '{}')).toMatchObject({
      runId: 'run-1',
      state: 'done',
    })
  })

  it('reports an unknown run', async () => {
    const root = await createProject()

    await expect(handleResourcesRead({ uri: 'mt://run/missing' }, root)).rejects.toThrow(
      /Run not found: missing/,
    )
  })

  it('rejects a run URI that escapes the runs directory', async () => {
    const root = await createProject()

    await expect(handleResourcesRead({ uri: 'mt://run/..%2F..%2Fmt.json' }, root)).rejects.toThrow(
      /Invalid runId/,
    )
  })
})
