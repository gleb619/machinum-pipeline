import { describe, expect, it } from 'vitest'
import type { SearchIndex } from '../../server/utils/search-index.js'
import { querySearchIndex, tokenizeQuery } from '../../server/utils/search-score.js'

const WORD = /[\p{L}\p{N}]+/gu
const STOP = new Set(['the', 'of', 'and', 'a', 'an', 'to', 'in', 'on', 'with', 'for', 'at', 'is'])

interface FixtureDoc {
  id: string
  title: string
  text: string
  mtime?: number
}

function fixture(docs: FixtureDoc[]): SearchIndex {
  const terms: Record<string, { df: number; postings: Record<string, number[]> }> = {}
  docs.forEach((doc, docIndex) => {
    const tokens = (doc.text.toLowerCase().match(WORD) ?? []).filter((word) => !STOP.has(word))
    tokens.forEach((token, position) => {
      const entry = terms[token] ?? { df: 0, postings: {} }
      const positions = entry.postings[String(docIndex)]
      if (positions === undefined) {
        entry.postings[String(docIndex)] = [position]
        entry.df += 1
      } else {
        positions.push(position)
      }
      terms[token] = entry
    })
  })
  const trigrams: Record<string, string[]> = {}
  for (const term of Object.keys(terms)) {
    for (let index = 0; index + 3 <= term.length; index++) {
      const trigram = term.slice(index, index + 3)
      const bucket = new Set(trigrams[trigram] ?? [])
      bucket.add(term)
      trigrams[trigram] = [...bucket]
    }
  }
  return {
    version: 1,
    builtAt: '2026-01-01T00:00:00.000Z',
    projectRootHash: 'deadbeef',
    documents: docs.map((doc) => ({
      id: doc.id,
      title: doc.title,
      text: doc.text,
      mtime: doc.mtime ?? 0,
      source: { kind: 'jsonl' as const, ref: 'fixture.jsonl', id: doc.id },
    })),
    terms,
    trigrams,
  }
}

const INDEX = fixture([
  {
    id: 'a',
    title: 'Beginning',
    text: 'The beginning began with salt. Artin walked into the row.',
    mtime: 100,
  },
  {
    id: 'b',
    title: 'Ending',
    text: 'Every ending carries a beginning. The row ended quietly.',
    mtime: 200,
  },
  { id: 'c', title: 'Unrelated', text: 'Completely different content about weather.', mtime: 300 },
])

describe('tokenizeQuery', () => {
  it('lowercases and drops stopwords', () => {
    expect(tokenizeQuery('The Quick and the Dead')).toEqual(['quick', 'dead'])
  })
})

describe('querySearchIndex', () => {
  it('ranks a title match above a plain body match', () => {
    const result = querySearchIndex(INDEX, 'beginning')
    expect(result.results[0]?.id).toBe('a')
    expect(result.results.map((entry) => entry.id)).toContain('b')
  })

  it('expands prefixes', () => {
    const result = querySearchIndex(INDEX, 'beginn')
    expect(result.results.map((entry) => entry.id)).toContain('a')
    expect(result.results.map((entry) => entry.id)).toContain('b')
  })

  it('recovers from a typo through trigrams and Levenshtein', () => {
    const result = querySearchIndex(INDEX, 'begining')
    expect(result.results.map((entry) => entry.id)).toContain('a')
    expect(result.degraded).toBe(false)
  })

  it('returns recent documents for an empty or stopword-only query', () => {
    for (const query of ['', 'the and of']) {
      const result = querySearchIndex(INDEX, query)
      expect(result.results.map((entry) => entry.id)).toEqual(['c', 'b', 'a'])
    }
  })

  it('returns snippet highlights inside the snippet text', () => {
    const result = querySearchIndex(INDEX, 'salt')
    const snippet = result.results[0]?.snippet
    expect(snippet?.text).toContain('salt')
    for (const highlight of snippet?.highlights ?? []) {
      expect(snippet?.text.slice(highlight.start, highlight.end).toLowerCase()).toBe('salt')
    }
  })

  it('applies limit and offset', () => {
    const all = querySearchIndex(INDEX, 'the row')
    expect(querySearchIndex(INDEX, 'the row', { limit: 1 }).results).toHaveLength(1)
    expect(querySearchIndex(INDEX, 'the row', { limit: 1, offset: 1 }).results[0]?.id).toBe(
      all.results[1]?.id,
    )
  })

  it('degrades instead of running the fuzzy phase past the budget', () => {
    const result = querySearchIndex(INDEX, 'begining', { budgetMs: 0 })
    expect(result.degraded).toBe(true)
    expect(result.results).toEqual([])
  })

  it('reports the document count and a took time', () => {
    const result = querySearchIndex(INDEX, 'salt')
    expect(result.docCount).toBe(3)
    expect(result.tookMs).toBeGreaterThanOrEqual(0)
  })
})
