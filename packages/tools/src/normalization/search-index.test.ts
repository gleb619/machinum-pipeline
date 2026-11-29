import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange, itemOf } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SEARCH_INDEX_VERSION,
  VAR_SEARCH_INDEX,
  buildSearchIndexDocument,
  defineBuildSearchIndex,
  normalizeSearchDoc,
  resetSearchIndexState,
  trigramsOf,
} from './search-index.js'
import type { SearchDocInput } from './search-index.js'

const roots: string[] = []

afterEach(async () => {
  resetSearchIndexState()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-search-index-'))
  roots.push(root)
  return root
}

function ctxFor(root: string, runId = 'run-1'): ToolContext {
  return {
    run: {
      runId,
      pipelineId: 'search-index',
      startedAt: '2026-01-01T00:00:00.000Z',
      global: { project: { name: 'demo', root }, defaults: {}, settings: {}, env: {} },
      checkpoint: { stepId: 'step', depth: 0, path: [] },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      artifactsDir: join(root, '.mt', 'runs', runId, 'artifacts'),
    },
    step: { stepId: 'step-1', name: 'build', type: 'tool', index: 1 },
  } as unknown as ToolContext
}

function doc(id: string, title: string, text: string, mtime = 0): SearchDocInput {
  return {
    id,
    title,
    text,
    mtime,
    source: { kind: 'jsonl', ref: 'test.jsonl', id },
  }
}

describe('normalizeSearchDoc', () => {
  it('unwraps an events:// BusEvent payload', () => {
    const out = normalizeSearchDoc(
      {
        type: 'chapReceived',
        ts: '2026-02-03T04:05:06.000Z',
        payload: { chapterId: 'ch1', title: 'One', markdown: '# One\n\nHello world' },
      },
      { eventName: 'chapReceived', eventTs: '2026-02-03T04:05:06.000Z' },
      'event:1',
    )
    expect(out.id).toBe('ch1')
    expect(out.title).toBe('One')
    expect(out.text).toContain('Hello world')
    expect(out.source.kind).toBe('event')
    expect(out.source.ref).toBe('chapReceived')
    expect(out.mtime).toBe(Date.parse('2026-02-03T04:05:06.000Z'))
    expect(out.skipped).toBeUndefined()
  })

  it('maps a plain string and marks non-text payloads skipped', () => {
    expect(normalizeSearchDoc('Line one\nLine two', {}, 'ex-1')).toMatchObject({
      id: 'ex-1',
      title: 'Line one',
      text: 'Line one\nLine two',
      source: { kind: 'jsonl' },
    })
    expect(normalizeSearchDoc(42, {}, 'ex-2').skipped).toBe(true)
    expect(normalizeSearchDoc({ id: 'x' }, {}, 'ex-3').skipped).toBe(true)
  })

  it('passes an already-normalised document through', () => {
    const existing = doc('d', 'T', 'body')
    expect(normalizeSearchDoc(existing, {}, 'fallback')).toBe(existing)
  })
})

describe('trigramsOf', () => {
  it('returns every 3-character window and nothing for short terms', () => {
    expect(trigramsOf('beginn')).toEqual(['beg', 'egi', 'gin', 'inn'])
    expect(trigramsOf('go')).toEqual([])
  })
})

describe('buildSearchIndexDocument', () => {
  const fixedNow = () => new Date('2026-03-04T05:06:07.000Z')

  it('builds versioned terms, postings and trigrams deterministically', () => {
    const index = buildSearchIndexDocument(
      [doc('a', 'Beginning', 'The beginning of the ending.'), doc('b', 'End', 'Another ending.')],
      { now: fixedNow, projectRoot: '/proj' },
    )
    expect(index.version).toBe(SEARCH_INDEX_VERSION)
    expect(index.builtAt).toBe('2026-03-04T05:06:07.000Z')
    expect(index.projectRootHash).toMatch(/^[0-9a-f]{8}$/)
    expect(index.documents.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(index.terms.beginning).toEqual({
      df: 1,
      postings: { '0': [0] },
    })
    expect(index.terms.ending?.df).toBe(2)
    expect(index.trigrams.beg).toEqual(['beginning'])
    expect(index.meta).toMatchObject({ docCount: 2, dropped: 0 })
  })

  it('is byte-identical for the same input and clock', () => {
    const docs = [doc('a', 'A', 'alpha beta gamma'), doc('b', 'B', 'delta epsilon')]
    const first = buildSearchIndexDocument(docs, { now: fixedNow })
    const second = buildSearchIndexDocument(docs, { now: fixedNow })
    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
  })

  it('caps per-document text and notes truncation', () => {
    const index = buildSearchIndexDocument([doc('a', 'T', 'word '.repeat(50))], {
      maxDocChars: 20,
      now: fixedNow,
    })
    expect(index.documents[0]?.text).toHaveLength(20)
    expect(index.documents[0]?.truncated).toBe(true)
  })

  it('drops documents past the document cap', () => {
    const docs = Array.from({ length: 5 }, (_, i) => doc(`d${i}`, `T${i}`, `text ${i}`, i))
    const index = buildSearchIndexDocument(docs, { maxDocuments: 3, now: fixedNow })
    expect(index.documents.map((entry) => entry.id)).toEqual(['d0', 'd1', 'd2'])
    expect(index.meta.dropped).toBe(2)
  })

  it('drops the oldest documents when the serialized index exceeds the byte cap', () => {
    const docs = [
      doc('new', 'New', `${'alpha '.repeat(40)}`, 200),
      doc('old', 'Old', `${'beta '.repeat(40)}`, 100),
    ]
    const index = buildSearchIndexDocument(docs, {
      maxIndexBytes: 1200,
      now: fixedNow,
      storeText: false,
    })
    expect(index.documents.length).toBeLessThan(2)
    expect(index.documents.some((entry) => entry.id === 'new')).toBe(true)
    expect(index.meta.dropped).toBeGreaterThan(0)
  })

  it('can keep terms without storing text', () => {
    const index = buildSearchIndexDocument([doc('a', 'T', 'visible words')], {
      storeText: false,
      now: fixedNow,
    })
    expect(index.documents[0]?.text).toBe('')
    expect(index.terms.visible?.df).toBe(1)
  })
})

describe('build-search-index tool', () => {
  it('accumulates batches and atomically writes the complete index', async () => {
    const root = await tempRoot()
    const tool = defineBuildSearchIndex({ outFile: '.mt/index/search.json' })
    const ctx = ctxFor(root)

    await tool.invoke(
      createExchange([doc('a', 'Alpha', 'alpha one'), doc('b', 'Beta', 'beta two')], {
        id: 'batch-1',
      }),
      ctx,
    )
    const second = await tool.invoke(
      createExchange([doc('c', 'Gamma', 'gamma three')], { id: 'batch-2' }),
      ctx,
    )

    const raw = await readFile(join(root, '.mt/index/search.json'), 'utf8')
    const written = JSON.parse(raw) as { version: number; documents: Array<{ id: string }> }
    expect(written.version).toBe(SEARCH_INDEX_VERSION)
    expect(written.documents.map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
    const variable = second.variables?.find((entry) => entry.name === VAR_SEARCH_INDEX)
    expect(variable?.value).toMatchObject({ version: SEARCH_INDEX_VERSION })
  })

  it('keeps one accumulator per run id', async () => {
    const root = await tempRoot()
    const tool = defineBuildSearchIndex({ outFile: 'one.json' })
    await tool.invoke(createExchange([doc('a', 'A', 'alpha')], { id: 'x' }), ctxFor(root, 'r1'))
    const other = await tool.invoke(
      createExchange([doc('b', 'B', 'beta')], { id: 'y' }),
      ctxFor(root, 'r2'),
    )
    const index = itemOf(other) as { documents: Array<{ id: string }> }
    expect(index.documents.map((entry) => entry.id)).toEqual(['b'])
  })

  it('ignores skipped and empty documents', async () => {
    const root = await tempRoot()
    const tool = defineBuildSearchIndex({ outFile: 'one.json' })
    const out = await tool.invoke(
      createExchange([doc('empty', 'T', '   ')], { id: 'x' }),
      ctxFor(root),
    )
    const index = itemOf(out) as { documents: unknown[] }
    expect(index.documents).toHaveLength(0)
  })
})
