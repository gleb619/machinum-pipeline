import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { clearSearchIndexCache } from '../../server/utils/search-index.js'
import { resetSearchRebuilds } from '../../server/utils/search-rebuild.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  clearSearchIndexCache()
  resetSearchRebuilds()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const INDEX = {
  version: 1,
  builtAt: '2026-01-01T00:00:00.000Z',
  projectRootHash: 'abcd1234',
  documents: [
    {
      id: 'a',
      title: 'Beginning',
      text: 'The beginning of salt row.',
      mtime: 100,
      source: { kind: 'jsonl', ref: 'a.jsonl', id: 'a' },
    },
    {
      id: 'b',
      title: 'Ending',
      text: 'Every ending carries a beginning.',
      mtime: 200,
      source: { kind: 'event', ref: 'chapReceived', id: 'b' },
    },
  ],
  terms: {
    begin: { df: 1, postings: { '0': [0] } },
    beginning: { df: 2, postings: { '0': [1], '1': [3] } },
    carries: { df: 1, postings: { '1': [2] } },
    ending: { df: 1, postings: { '1': [1] } },
    row: { df: 1, postings: { '0': [3] } },
    salt: { df: 1, postings: { '0': [2] } },
  },
  trigrams: {
    beg: ['begin', 'beginning'],
    car: ['carries'],
    end: ['ending'],
    row: ['row'],
    sal: ['salt'],
  },
  meta: { docCount: 2, dropped: 0, maxDocChars: 16384 },
}

async function startProject(index?: unknown): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-search-'))
  await writeFile(join(root, 'mt.json'), JSON.stringify({ project: { name: 'search-demo' } }))
  if (index !== undefined) {
    await mkdir(join(root, '.mt', 'index'), { recursive: true })
    await writeFile(join(root, '.mt', 'index', 'search.json'), JSON.stringify(index))
  }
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

interface SearchResponse {
  tookMs: number
  degraded: boolean
  index: { version: number; builtAt: string; docCount: number }
  results: Array<{
    id: string
    title: string
    score: number
    snippet: { text: string; highlights: Array<{ start: number; end: number }> }
    source: { kind: string; ref: string }
  }>
}

describe('GET /api/search', () => {
  it('returns ranked results from the built index', async () => {
    const { handle } = await startProject(INDEX)
    const response = await fetch(`${handle.url}/api/search?q=beginning`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as SearchResponse
    expect(body.index).toMatchObject({ version: 1, docCount: 2 })
    expect(body.results[0]?.id).toBe('a')
    expect(body.results.map((entry) => entry.id)).toContain('b')
    expect(body.results[0]?.snippet.text).toContain('beginning')
    expect(body.degraded).toBe(false)
  })

  it('answers 404 with a stable body when the index is missing', async () => {
    const { handle } = await startProject()
    const response = await fetch(`${handle.url}/api/search?q=anything`)
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Index not built' })
  })

  it('treats a corrupt or unknown-version index as not built', async () => {
    const { handle } = await startProject({ ...INDEX, version: 99 })
    expect((await fetch(`${handle.url}/api/search?q=salt`)).status).toBe(404)
  })

  it('rejects a blank query without recent=1', async () => {
    const { handle } = await startProject(INDEX)
    const response = await fetch(`${handle.url}/api/search?q=%20`)
    expect(response.status).toBe(400)
  })

  it('returns recent documents for recent=1', async () => {
    const { handle } = await startProject(INDEX)
    const response = await fetch(`${handle.url}/api/search?recent=1&limit=1`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as SearchResponse
    expect(body.results.map((entry) => entry.id)).toEqual(['b'])
  })

  it('recovers a typo through fuzzy matching', async () => {
    const { handle } = await startProject(INDEX)
    const body = (await (
      await fetch(`${handle.url}/api/search?q=begining`)
    ).json()) as SearchResponse
    expect(body.results.map((entry) => entry.id)).toContain('a')
  })
})

describe('POST /api/search/rebuild', () => {
  it('answers 404 when the index pipeline is not declared', async () => {
    const { handle } = await startProject(INDEX)
    const response = await fetch(`${handle.url}/api/search/rebuild`, { method: 'POST' })
    expect(response.status).toBe(404)
    const body = (await response.json()) as { statusMessage?: string; message?: string }
    expect(JSON.stringify(body)).toContain('search-index')
  })

  it('rejects a pipeline path outside the project', async () => {
    const { handle } = await startProject(INDEX)
    const response = await fetch(`${handle.url}/api/search/rebuild`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pipeline: '../escape.ts' }),
    })
    expect(response.status).toBe(400)
  })
})
