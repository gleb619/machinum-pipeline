import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { activeRuns, handleToolsCall } from '../src/handlers.js'

/**
 * T341: a run started through `pipelines.run` must resolve `mt.json -> filters` for the served
 * project, so a project `filter://` name behaves exactly as it does under `mt run`. The name comes
 * from the `GlobalContext` the handler loads and resolves at step initialization, not from the
 * module import order.
 */
const PIPELINE_FILE = './pipelines/filtered.mjs'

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

const created: string[] = []
const ORIGINAL_MT_VAULT = process.env.MT_VAULT

beforeAll(() => {
  process.env.MT_VAULT = join(tmpdir(), `mt-mcp-filter-test-no-vault-${process.pid}.json`)
})

afterAll(() => {
  if (ORIGINAL_MT_VAULT === undefined) process.env.MT_VAULT = undefined
  else process.env.MT_VAULT = ORIGINAL_MT_VAULT
})

afterEach(async () => {
  const runs = [...activeRuns]
  if (runs.length > 0) await Promise.allSettled(runs)
  for (const dir of created.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

async function createProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-mcp-filters-'))
  created.push(root)
  await writeFile(
    join(root, 'mt.json'),
    JSON.stringify({
      project: { name: 'filters-fixture' },
      pipelines: [PIPELINE_FILE],
      filters: { 'only-long': { kind: 'module', from: 'filters/only-long.mjs' } },
    }),
  )
  await mkdir(join(root, 'pipelines'), { recursive: true })
  await writeFile(join(root, 'pipelines', 'filtered.mjs'), MODULE)
  await mkdir(join(root, 'filters'), { recursive: true })
  await writeFile(
    join(root, 'filters', 'only-long.mjs'),
    "export default (ex) => { const item = (ex.variables ?? []).filter((v) => v.name === 'item' && v.qualifier === 'new').at(-1)?.value; return typeof item === 'string' && item.length >= 3 }\n",
  )
  return root
}

async function waitForState(root: string, runId: string, wanted: string): Promise<void> {
  const file = join(root, '.mt', 'runs', runId, 'state.json')
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    try {
      const parsed = JSON.parse(await readFile(file, 'utf-8')) as { state?: string }
      if (parsed.state === wanted) return
    } catch {
      // state not written yet
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for run ${runId} to reach ${wanted}`)
}

describe('pipelines.run binds mt.json filters', () => {
  it('resolves the project name and reports filter stats', async () => {
    const root = await createProject()
    const result = await handleToolsCall(
      { name: 'pipelines.run', arguments: { file: PIPELINE_FILE } },
      root,
    )
    expect(result.isError).not.toBe(true)
    const { runId } = JSON.parse(result.content[0]?.text ?? '{}') as { runId: string }

    await waitForState(root, runId, 'done')

    const raw = await readFile(join(root, '.mt', 'runs', runId, 'events.jsonl'), 'utf-8')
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
