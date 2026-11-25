import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

const MODULE = `const source = {
  uri: 'mem://in',
  lifestyle: 'resumable',
  async *start() {
    yield { id: 'src-1', item: 'one', meta: { chapterId: 'c1' } }
    yield { item: 'two', meta: {} }
  },
}
const sink = {
  uri: 'mem://out',
  async open() {},
  async write() {},
  async close() {},
}
const probe = {
  name: 'probe',
  version: '1',
  description: 'passes the exchange through',
  async invoke(ex) {
    return ex
  },
}

export const seedPipeline = {
  id: 'seed-pipeline',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'tool', config: { name: 'probe', tool: probe } },
    { type: 'target', config: { uri: 'mem://out', instance: sink } },
  ],
}
`

interface DebugExchange {
  id: string
  item: unknown
  meta: Record<string, unknown>
  variables: Array<{ name: string; value: unknown; ephemeral: boolean }>
}

interface InspectBody {
  state: string
  debug: { stepIndex: number; exchange: DebugExchange } | null
}

describe('POST /api/runs/start seed (args/input)', () => {
  let dir: string
  let handle: BackendHandle

  beforeAll(async () => {
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'start-seed.ignore.'))
    await writeFile(join(dir, 'mt.json'), JSON.stringify({ project: { name: 'seed-fixture' } }))
    await writeFile(join(dir, 'module.mjs'), MODULE)
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle?.close()
    await rm(dir, { recursive: true, force: true })
  })

  async function postStart(extra: Record<string, unknown>): Promise<Response> {
    return fetch(`${handle.url}/api/runs/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pipeline: 'module.mjs', pipelineName: 'seed-pipeline', ...extra }),
    })
  }

  /** Run paused after the tool step; inspect exposes the exchange that saw the seed. */
  async function pausedExchange(extra: Record<string, unknown>): Promise<DebugExchange> {
    const response = await postStart({ ...extra, stopAfter: { stepIndex: 2 } })
    expect(response.status).toBe(200)
    const { runId } = (await response.json()) as { runId: string }

    let exchange: DebugExchange | undefined
    await vi.waitFor(
      async () => {
        const inspect = await fetch(`${handle.url}/api/runs/${runId}/inspect`)
        expect(inspect.status).toBe(200)
        const body = (await inspect.json()) as InspectBody
        expect(body.state).toBe('paused')
        expect(body.debug).not.toBeNull()
        exchange = body.debug?.exchange
      },
      { timeout: 5000 },
    )
    if (!exchange) throw new Error('inspect returned no debug exchange')
    return exchange
  }

  it('forwards args and input into the first exchange of the root source', async () => {
    const exchange = await pausedExchange({
      args: { prompt: 'hello', lang: 'en' },
      input: {
        item: 'seeded-item',
        meta: { chapterId: 'c42' },
        variables: { tone: 'formal' },
      },
    })

    expect(exchange.id).toBe('src-1')
    expect(exchange.item).toBe('seeded-item')
    expect(exchange.meta.chapterId).toBe('c42')

    const variables = new Map(exchange.variables.map((v) => [v.name, v]))
    expect(variables.get('prompt')?.value).toBe('hello')
    expect(variables.get('lang')?.value).toBe('en')
    expect(variables.get('tone')?.value).toBe('formal')
    for (const name of ['prompt', 'lang', 'tone']) {
      expect(variables.get(name)?.ephemeral).toBe(false)
    }
  })

  it('accepts a scalar input and replaces the item', async () => {
    const exchange = await pausedExchange({ input: 'raw-text' })
    expect(exchange.item).toBe('raw-text')
    expect(exchange.meta.chapterId).toBe('c1')
  })

  it('rejects non-string arg values with 400', async () => {
    const response = await postStart({ args: { count: 2 } })
    expect(response.status).toBe(400)
    const body = (await response.json()) as { statusMessage?: string; message?: string }
    expect(body.statusMessage ?? body.message ?? '').toContain('args.count')
  })

  it('rejects non-object args with 400', async () => {
    const response = await postStart({ args: ['prompt'] })
    expect(response.status).toBe(400)
  })
})
