import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

/**
 * T341: a run started through the admin API must resolve `mt.json -> filters` for the served
 * project, so a project `filter://` name behaves exactly as it does under `mt run`. The name comes
 * from the `GlobalContext` the route loads and resolves at step initialization, not from the module
 * import order.
 */
const MODULE = `
const source = {
  uri: 'mem://in',
  lifestyle: 'resumable',
  async *start() {
    for (const item of ['a', 'bb', 'ccc', 'dddd']) yield { item, meta: {} }
  },
}
const sink = {
  uri: 'mem://out',
  async open() {},
  async write() {},
  async close() {},
}

export default {
  id: 'filtered',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'filter', config: { name: 'only-long', uri: 'filter://only-long' } },
    { type: 'target', config: { uri: 'mem://out', instance: sink } },
  ],
}
`

describe('POST /api/runs/start binds mt.json filters', () => {
  let dir: string
  let handle: BackendHandle

  beforeAll(async () => {
    // Under the package so runtime-imported modules stay resolvable from the workspace.
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'start-filters.ignore.'))
    await writeFile(
      join(dir, 'mt.json'),
      JSON.stringify({
        project: { name: 'filters-fixture' },
        filters: { 'only-long': { kind: 'module', from: 'filters/only-long.mjs' } },
      }),
    )
    await writeFile(join(dir, 'module.mjs'), MODULE)
    await mkdir(join(dir, 'filters'), { recursive: true })
    await writeFile(
      join(dir, 'filters', 'only-long.mjs'),
      `import { itemOf } from '@mt/core'
export default (ex) => { const text = itemOf(ex); return typeof text === 'string' && text.length >= 3 }
`,
    )
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('resolves the project name and reports filter stats', async () => {
    const response = await fetch(`${handle.url}/api/runs/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pipeline: 'module.mjs' }),
    })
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

    const raw = await readFile(join(dir, '.mt', 'runs', runId, 'events.jsonl'), 'utf-8')
    const events = raw
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type: string; stats?: Record<string, unknown> })
    const filterEvent = events.find(
      (event) => event.type === 'step-done' && event.stats?.filter === 'filter://only-long',
    )
    expect(filterEvent?.stats).toMatchObject({ kept: 2, dropped: 2 })
  })
})
