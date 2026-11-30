import { describe, expect, it } from 'vitest'
import type { SearchResult } from '../src/api/search.js'
import {
  SEARCH_FOOTER,
  SEARCH_KEYS,
  SEARCH_LABELS,
  clipLine,
  formatSearchList,
  formatSearchRow,
  highlightSnippet,
  searchStatusLine,
} from '../src/search.js'

function result(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: 'a',
    title: 'Beginning',
    snippet: { text: 'The beginning of salt.', highlights: [{ start: 4, end: 13 }] },
    score: 1,
    source: { kind: 'jsonl', ref: 'data/chapters.jsonl', id: 'a' },
    mtime: 0,
    ...overrides,
  }
}

describe('search labels', () => {
  it('matches the shared web contract strings', () => {
    expect(SEARCH_LABELS).toEqual({
      placeholder: 'Search…',
      loading: 'Searching...',
      noResults: 'No results.',
      notBuilt: 'Search index not built.',
      unavailable: 'Search unavailable.',
      rebuild: 'Rebuild',
      rebuilding: 'Rebuilding...',
    })
  })

  it('documents the keyboard hints in the footer', () => {
    expect(SEARCH_KEYS).toEqual({ up: '↑', down: '↓', open: 'Enter', close: 'Esc', focus: '/' })
    expect(SEARCH_FOOTER).toContain('↑/↓ move')
    expect(SEARCH_FOOTER).toContain('Esc close')
    expect(SEARCH_FOOTER).toContain('/ search')
  })
})

describe('searchStatusLine', () => {
  it('renders loading and not-built states', () => {
    expect(searchStatusLine('loading')).toBe(SEARCH_LABELS.loading)
    expect(searchStatusLine('not-built')).toBe(SEARCH_LABELS.notBuilt)
  })

  it('appends the failure detail', () => {
    expect(searchStatusLine('error')).toBe(SEARCH_LABELS.unavailable)
    expect(searchStatusLine('error', 'ECONNREFUSED')).toBe(
      `${SEARCH_LABELS.unavailable} ECONNREFUSED`,
    )
  })

  it('renders nothing for idle and ok', () => {
    expect(searchStatusLine('idle')).toBeNull()
    expect(searchStatusLine('ok')).toBeNull()
  })
})

describe('highlightSnippet', () => {
  it('wraps each hit in brackets', () => {
    expect(highlightSnippet(result().snippet)).toBe('The [beginning] of salt.')
  })

  it('ignores overlapping and out-of-range hits', () => {
    const snippet = {
      text: 'abc def',
      highlights: [
        { start: 0, end: 3 },
        { start: 2, end: 5 },
        { start: 4, end: 99 },
      ],
    }
    expect(highlightSnippet(snippet)).toBe('[abc] def')
  })
})

describe('formatSearchRow', () => {
  it('marks the selected row and names the source kind', () => {
    const line = formatSearchRow(result(), 80, true)
    expect(line.startsWith('› Beginning')).toBe(true)
    expect(line).toContain('[beginning]')
    expect(line).toContain('(jsonl)')
  })

  it('keeps unselected rows without the pointer', () => {
    expect(formatSearchRow(result(), 80).startsWith('  Beginning')).toBe(true)
  })

  it('falls back to the id when the title is blank', () => {
    expect(formatSearchRow(result({ title: ' ' }), 80)).toContain('a ·')
  })

  it('clips to the terminal width', () => {
    const line = formatSearchRow(result(), 20)
    expect(line.length).toBe(20)
    expect(line.endsWith('…')).toBe(true)
  })
})

describe('formatSearchList', () => {
  it('renders the empty-state label when there are no results', () => {
    expect(formatSearchList([])).toEqual([SEARCH_LABELS.noResults])
  })

  it('renders one line per result with a single selection marker', () => {
    const rows = formatSearchList([result({ id: 'a' }), result({ id: 'b', title: 'Ending' })], {
      selected: 1,
    })
    expect(rows).toHaveLength(2)
    expect(rows[0]?.startsWith('  ')).toBe(true)
    expect(rows[1]?.startsWith('› Ending')).toBe(true)
  })
})

describe('clipLine', () => {
  it('collapses whitespace and newlines to one line', () => {
    expect(clipLine('a\n b\tc', 20)).toBe('a b c')
  })

  it('returns an empty string for a non-positive width', () => {
    expect(clipLine('text', 0)).toBe('')
  })
})
