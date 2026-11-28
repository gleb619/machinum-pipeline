import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

/**
 * A `defineProcess`-style module (same shape as the core builder) grouping two pipelines.
 * The webui runs exactly one pipeline per run, so `/api/runs/start` must resolve the process
 * to its first child (or to the child named by `pipelineName`) instead of rejecting it.
 */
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

const pipeline = (id) => ({
  id,
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'target', config: { uri: 'mem://out', instance: sink } },
  ],
})

export const first = pipeline('proc-first')
export const second = pipeline('proc-second')

export default {
  kind: 'process',
  id: 'process-two',
  pipelines: [first, second],
  mode: 'sync',
  async run() {},
}
`

const EMPTY_MODULE = `export const notAPipeline = 42
`

describe('POST /api/runs/start runs defineProcess modules', () => {
  let dir: string
  let handle: BackendHandle
  const saved: Record<string, string | undefined> = {}

  beforeAll(async () => {
    for (const key of ['MT_VAULT', 'MT_SECRETS_PATH', 'MT_SECRETS_PASSWORD', 'MT_HOME']) {
      saved[key] = process.env[key]
    }
    // Isolate the vault: one project-local file whose entry points at a secrets store
    // that does not exist. The run must not warn about it (T437).
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'start-process.ignore.'))
    process.env.MT_VAULT = join(dir, 'vault.json')
    process.env.MT_SECRETS_PATH = join(dir, 'secrets.json')
    process.env.MT_SECRETS_PASSWORD = 'test-master'
    process.env.MT_HOME = join(dir, 'home')

    await writeFile(join(dir, 'mt.json'), JSON.stringify({ project: { name: 'process-fixture' } }))
    await writeFile(join(dir, 'process.mjs'), MODULE)
    await writeFile(join(dir, 'empty.mjs'), EMPTY_MODULE)
    await writeFile(
      join(dir, 'vault.json'),
      JSON.stringify({
        version: 1,
        entries: { optional: { provider: 'openrouter', apiKey: 'secrets:absent' } },
      }),
    )
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle?.close()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  async function postStart(pipeline: string, pipelineName?: string): Promise<Response> {
    return fetch(`${handle.url}/api/runs/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pipeline,
        ...(pipelineName === undefined ? {} : { pipelineName }),
      }),
    })
  }

  it('runs every pipeline of a default process under one run family', async () => {
    const response = await postStart('process.mjs')
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      runId: string
      runIds: string[]
      family: string
      pipelineId: string
      pipelineName: string
    }
    expect(body.pipelineId).toBe('process-two')
    expect(body.pipelineName).toBe('process-two')
    expect(body.runIds).toHaveLength(2)
    expect(body.runId).toBe(body.runIds[0])
    expect(body.family).toMatch(/^[0-9a-f]{8}$/)
    for (const runId of body.runIds) {
      expect(runId.startsWith(`${body.family}-`)).toBe(true)
    }

    await vi.waitFor(
      async () => {
        const states = await Promise.all(
          body.runIds.map(async (runId) => {
            const run = await fetch(`${handle.url}/api/runs/${runId}`)
            expect(run.status).toBe(200)
            return (await run.json()) as { state: string; pipelineId?: string; family?: string }
          }),
        )
        expect(states.map((state) => state.state)).toEqual(['done', 'done'])
        expect(states.map((state) => state.pipelineId)).toEqual(['proc-first', 'proc-second'])
        expect(states.map((state) => state.family)).toEqual([body.family, body.family])
      },
      { timeout: 5000 },
    )
  })

  it('runs only the process child selected by pipeline id', async () => {
    const response = await postStart('process.mjs', 'proc-second')
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      runId: string
      runIds?: string[]
      family: string
      pipelineId: string
      pipelineName: string
    }
    expect(body.pipelineId).toBe('proc-second')
    expect(body.pipelineName).toBe('second')
    expect(body.runIds).toBeUndefined()
    expect(body.runId.startsWith(`${body.family}-`)).toBe(true)
  })

  it('keeps the 400 for a module with no runnable export', async () => {
    const response = await postStart('empty.mjs')
    expect(response.status).toBe(400)
    const body = (await response.json()) as { statusMessage?: string; message?: string }
    expect(body.statusMessage ?? body.message ?? '').toContain('must export default definePipeline')
  })

  it('does not warn about a vault ref whose secrets store is absent', async () => {
    const written: string[] = []
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      written.push(String(chunk))
      return true
    })
    try {
      const response = await postStart('process.mjs')
      expect(response.status).toBe(200)
    } finally {
      spy.mockRestore()
    }
    const warnings = written.filter((line) => line.includes('[WARN]'))
    expect(warnings.filter((line) => line.includes('Vault entry'))).toEqual([])
  })
})
