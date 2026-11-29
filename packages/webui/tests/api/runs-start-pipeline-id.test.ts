import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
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

const tag = {
  name: 'tag',
  version: '1',
  description: 'replaces the item',
  async invoke(ex) {
    const variables = ex.variables.map((v) =>
      v.name === 'item' && v.qualifier === 'new' ? { ...v, value: 'paused-value' } : v,
    )
    return { ...ex, item: 'paused-value', variables }
  },
}

export const stopAfterPipeline = {
  id: 'pipe03-stop-after',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'tool', config: { name: 'tag', tool: tag } },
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
    // The start route is fire-and-forget: a run can still be flushing its run dir here.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  async function postStart(pipelineName: string, stopAfter?: unknown): Promise<Response> {
    return fetch(`${handle.url}/api/runs/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pipeline: 'module.mjs',
        pipelineName,
        ...(stopAfter === undefined ? {} : { stopAfter }),
      }),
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

describe('POST /api/runs/start replay-to-step (stopAfter)', () => {
  let dir: string
  let handle: BackendHandle

  beforeAll(async () => {
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'start-stop-after.ignore.'))
    await writeFile(
      join(dir, 'mt.json'),
      JSON.stringify({ project: { name: 'stop-after-fixture' } }),
    )
    await writeFile(join(dir, 'module.mjs'), MODULE)
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle?.close()
    // The start route is fire-and-forget: a run can still be flushing its run dir here.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  async function postStart(stopAfter: unknown): Promise<Response> {
    return fetch(`${handle.url}/api/runs/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pipeline: 'module.mjs',
        pipelineName: 'pipe03-stop-after',
        stopAfter,
      }),
    })
  }

  it.each([0, -1, 1.5])('rejects stopAfter.stepIndex %s with 400', async (stepIndex) => {
    const response = await postStart({ stepIndex })
    expect(response.status).toBe(400)
  })

  it('rejects a non-numeric stepIndex with 400', async () => {
    const response = await postStart({ stepIndex: 'second' })
    expect(response.status).toBe(400)
  })

  it('pauses after the selected step and inspect exposes the exchange', async () => {
    const response = await postStart({ stepIndex: 2 })
    expect(response.status).toBe(200)
    const { runId } = (await response.json()) as { runId: string }

    await vi.waitFor(
      async () => {
        const inspect = await fetch(`${handle.url}/api/runs/${runId}/inspect`)
        expect(inspect.status).toBe(200)
        const body = (await inspect.json()) as {
          state: string
          debug: { stepIndex: number; exchange: { item: unknown } } | null
        }
        expect(body.state).toBe('paused')
        expect(body.debug).toMatchObject({
          stepIndex: 2,
          exchange: { item: 'paused-value' },
        })
      },
      { timeout: 5000 },
    )
  })
})
