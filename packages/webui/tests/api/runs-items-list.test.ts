import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ITEMS_SCAN_BYTES } from '../../server/constants.js'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

interface ItemRow {
  index: number
  envelope: Record<string, unknown>
  stepId: string | null
  timestamp: string | null
}

interface ItemsPage {
  runId: string
  step: string | null
  items: ItemRow[]
  total: number
  offset: number
  limit: number
  truncated: boolean
}

const EVENTS = [
  { type: 'started', runId: 'items-run', ts: '2026-01-01T00:00:00.000Z' },
  {
    item: { text: 'a' },
    meta: { chapterId: 'ch-1', timestamp: '2026-01-01T00:00:01.000Z' },
  },
  { id: 'x9', items: [{ text: 'b' }, { text: 'c' }], stepId: 'demo#2', meta: {} },
  { type: 'done' },
  { item: { text: 'd' }, stepId: 'demo#2', ts: '2026-01-01T00:00:02.000Z' },
]
  .map((line) => JSON.stringify(line))
  .join('\n')

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(events: string | null): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-items-'))
  const runDir = join(root, '.mt', 'runs', 'items-run')
  await mkdir(runDir, { recursive: true })
  await writeFile(join(runDir, 'state.json'), JSON.stringify({ runId: 'items-run' }))
  if (events !== null) await writeFile(join(runDir, 'events.jsonl'), `${events}\n`)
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

async function getItems(handle: BackendHandle, query = ''): Promise<ItemsPage> {
  const response = await fetch(`${handle.url}/api/runs/items-run/items${query}`)
  expect(response.status).toBe(200)
  return (await response.json()) as ItemsPage
}

describe('GET /api/runs/:id/items', () => {
  it('lists the pushed envelopes and skips lifecycle events', async () => {
    const { handle } = await startProject(EVENTS)
    const page = await getItems(handle)

    expect(page).toMatchObject({
      runId: 'items-run',
      step: null,
      total: 3,
      offset: 0,
      limit: 50,
      truncated: false,
    })
    expect(page.items.map((row) => row.index)).toEqual([0, 1, 2])
    expect(page.items.map((row) => row.stepId)).toEqual([null, 'demo#2', 'demo#2'])
    expect(page.items[0]?.envelope.item).toEqual({ text: 'a' })
    expect(page.items[1]?.envelope.items).toEqual([{ text: 'b' }, { text: 'c' }])
    expect(page.items[0]?.timestamp).toBe('2026-01-01T00:00:01.000Z')
    expect(page.items[2]?.timestamp).toBe('2026-01-01T00:00:02.000Z')
  })

  it('pages with limit and offset and keeps the matched total', async () => {
    const { handle } = await startProject(EVENTS)
    const page = await getItems(handle, '?limit=1&offset=1')

    expect(page).toMatchObject({ total: 3, offset: 1, limit: 1 })
    expect(page.items.map((row) => row.index)).toEqual([1])
    expect(page.items[0]?.envelope.items).toHaveLength(2)
  })

  it('filters by step', async () => {
    const { handle } = await startProject(EVENTS)
    const page = await getItems(handle, '?step=demo%232')

    expect(page).toMatchObject({ step: 'demo#2', total: 2 })
    expect(page.items.map((row) => row.stepId)).toEqual(['demo#2', 'demo#2'])
  })

  it('reports truncated when events.jsonl exceeds the scan bound', async () => {
    const filler = JSON.stringify({ type: 'filler', data: 'x'.repeat(ITEMS_SCAN_BYTES) })
    const { handle } = await startProject(
      `${filler}\n${JSON.stringify({ item: { text: 'beyond' }, meta: {} })}`,
    )

    const page = await getItems(handle)
    expect(page.truncated).toBe(true)
    expect(page.total).toBe(0)
  })

  it('answers an empty page for a run with no events file', async () => {
    const { handle } = await startProject(null)
    const page = await getItems(handle)
    expect(page).toMatchObject({ items: [], total: 0, truncated: false })
  })

  it('answers 404 for a run directory that does not exist', async () => {
    const { handle } = await startProject(EVENTS)
    const response = await fetch(`${handle.url}/api/runs/missing-run/items`)
    expect(response.status).toBe(404)
  })
})

describe('items route methods', () => {
  it('rejects PUT, DELETE and PATCH with 405 and leaves the stream untouched', async () => {
    const { root, handle } = await startProject(EVENTS)
    const before = await readFile(join(root, '.mt', 'runs', 'items-run', 'events.jsonl'), 'utf-8')

    for (const method of ['PUT', 'DELETE', 'PATCH']) {
      const response = await fetch(`${handle.url}/api/runs/items-run/items`, { method })
      expect({ method, status: response.status }).toEqual({ method, status: 405 })
      expect({ method, allow: response.headers.get('allow') }).toEqual({
        method,
        allow: 'GET, POST',
      })
    }

    const after = await readFile(join(root, '.mt', 'runs', 'items-run', 'events.jsonl'), 'utf-8')
    expect(after).toBe(before)
  })

  it('still appends on POST and the appended envelope appears in the list', async () => {
    const { handle } = await startProject(EVENTS)

    const post = await fetch(`${handle.url}/api/runs/items-run/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'pushed' }),
    })
    expect(post.status).toBe(200)

    const page = await getItems(handle)
    expect(page.total).toBe(4)
    expect(page.items[3]?.envelope.item).toEqual({ text: 'pushed' })
  })
})
