import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

const MODULE = `const source = {
  uri: 'mem://in',
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'one', meta: {} }
  },
}
const sink = {
  uri: 'mem://out',
  async open() {},
  async write() {},
  async close() {},
}

export const toolChainPipeline = {
  id: 'pipe03-tool-chain',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'target', config: { uri: 'mem://out', instance: sink } },
  ],
}

export const otherPipeline = {
  id: 'pipe03-other',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'target', config: { uri: 'mem://out', instance: sink } },
  ],
}
`

/** The graph UI sends the pipeline id, not the export key; the start route accepts both. */
describe('POST /api/runs/start resolves pipelineName by export key or id', () => {
  let dir: string
  let handle: BackendHandle

  beforeAll(async () => {
    // Under the package so runtime-imported modules stay resolvable from the workspace.
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'start-pipeline-id.ignore.'))
    await writeFile(
      join(dir, 'mt.json'),
      JSON.stringify({ project: { name: 'pipeline-id-fixture' } }),
    )
    await writeFile(join(dir, 'module.mjs'), MODULE)
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle?.close()
    await rm(dir, { recursive: true, force: true })
  })

  async function postStart(pipelineName: string): Promise<Response> {
    return fetch(`${handle.url}/api/runs/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pipeline: 'module.mjs', pipelineName }),
    })
  }

  it('starts a legacy pipeline by its exported id and reaches done', async () => {
    const response = await postStart('pipe03-tool-chain')
    expect(response.status).toBe(200)
    const { runId } = (await response.json()) as { runId: string }

    await vi.waitFor(
      async () => {
        const run = await fetch(`${handle.url}/api/runs/${runId}`)
        expect(run.status).toBe(200)
        const state = (await run.json()) as { state: string }
        expect(state.state).toBe('done')
      },
      { timeout: 5000 },
    )
  })

  it('starts the same pipeline by its export key', async () => {
    const response = await postStart('toolChainPipeline')
    expect(response.status).toBe(200)
  })

  it('rejects an unknown pipelineName with 400 naming it', async () => {
    const response = await postStart('missing-pipeline-id')
    expect(response.status).toBe(400)
    const body = (await response.json()) as { statusMessage?: string; message?: string }
    expect(body.statusMessage ?? body.message ?? '').toContain('missing-pipeline-id')
  })
})
