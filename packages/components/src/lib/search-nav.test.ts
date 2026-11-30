import { describe, expect, it } from 'vitest'
import type { SearchResult } from './search-api'
import { searchResultTab } from './search-nav'

function result(source: { kind: string; ref: string; id?: string }): SearchResult {
  return {
    id: source.id ?? 'doc',
    title: 'Doc',
    snippet: { text: '', highlights: [] },
    score: 1,
    source: { kind: source.kind, ref: source.ref, id: source.id ?? 'doc' },
    mtime: 0,
  }
}

describe('searchResultTab', () => {
  it('opens a project-relative file named by a jsonl ref', () => {
    const tab = searchResultTab(result({ kind: 'jsonl', ref: 'data/chapters.jsonl' }))
    expect(tab).toEqual({
      id: 'file:data/chapters.jsonl',
      kind: 'doc',
      title: 'chapters.jsonl',
    })
  })

  it('normalises a leading ./', () => {
    expect(searchResultTab(result({ kind: 'buffer', ref: './notes/ch1.md' }))?.id).toBe(
      'file:notes/ch1.md',
    )
  })

  it('accepts a bare file name with an extension', () => {
    expect(searchResultTab(result({ kind: 'jsonl', ref: 'events.jsonl' }))?.id).toBe(
      'file:events.jsonl',
    )
  })

  it('has no tab for an event name', () => {
    expect(searchResultTab(result({ kind: 'event', ref: 'chapReceived' }))).toBeNull()
  })

  it('has no tab for a bare id', () => {
    expect(searchResultTab(result({ kind: 'jsonl', ref: 'chapter-1' }))).toBeNull()
    expect(searchResultTab(result({ kind: 'jsonl', ref: '  ' }))).toBeNull()
  })
})
