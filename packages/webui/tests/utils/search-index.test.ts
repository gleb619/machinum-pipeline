import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SEARCH_INDEX_RELATIVE_PATH,
  clearSearchIndexCache,
  isSearchIndex,
  readSearchIndex,
  searchIndexPath,
} from '../../server/utils/search-index.js'

const roots: string[] = []

afterEach(async () => {
  clearSearchIndexCache()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-search-read-'))
  roots.push(root)
  return root
}

async function writeIndex(root: string, body: string): Promise<void> {
  const path = searchIndexPath(root)
  await mkdir(join(root, '.mt', 'index'), { recursive: true })
  await writeFile(path, body)
}

const VALID = JSON.stringify({
  version: 1,
  builtAt: '2026-01-01T00:00:00.000Z',
  projectRootHash: 'abcd1234',
  documents: [
    {
      id: 'd',
      title: 'T',
      text: 'hello',
      mtime: 1,
      source: { kind: 'jsonl', ref: 'x.jsonl', id: 'd' },
    },
  ],
  terms: { hello: { df: 1, postings: { '0': [0] } } },
  trigrams: { hel: ['hello'] },
})

describe('search index reader', () => {
  it('resolves the index below .mt/index', async () => {
    const root = await tempRoot()
    expect(searchIndexPath(root)).toBe(join(root, ...SEARCH_INDEX_RELATIVE_PATH.split('/')))
  })

  it('returns null when the index is missing', async () => {
    expect(await readSearchIndex(await tempRoot())).toBeNull()
  })

  it('parses a valid v1 index', async () => {
    const root = await tempRoot()
    await writeIndex(root, VALID)
    const index = await readSearchIndex(root)
    expect(index?.documents[0]?.id).toBe('d')
  })

  it('treats corrupt JSON as no index and never throws', async () => {
    const root = await tempRoot()
    await writeIndex(root, '{"version":1,"documents":[')
    expect(await readSearchIndex(root)).toBeNull()
  })

  it('rejects an unknown version', async () => {
    const root = await tempRoot()
    await writeIndex(root, JSON.stringify({ ...JSON.parse(VALID), version: 2 }))
    expect(await readSearchIndex(root)).toBeNull()
    expect(isSearchIndex({ ...JSON.parse(VALID), version: 2 })).toBe(false)
  })

  it('caches by mtime and size until the file is rewritten', async () => {
    const root = await tempRoot()
    await writeIndex(root, VALID)
    const first = await readSearchIndex(root)
    expect(await readSearchIndex(root)).toBe(first)
    await writeIndex(root, VALID.replace('hello', 'worldly'))
    const second = await readSearchIndex(root)
    expect(second?.documents[0]?.text).toBe('worldly')
  })
})
