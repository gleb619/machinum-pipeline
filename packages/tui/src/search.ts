/**
 * Search screen text contract (T423).
 *
 * Same labels as the web skin (`@mt/components` `TEXT`), duplicated because the TUI must not
 * import `@mt/*`. Pure string helpers so the screen and its tests share one renderer.
 */
import type { SearchResult, SearchSnippet } from './api/search.js'

export const SEARCH_LABELS = {
  placeholder: 'Search…',
  loading: 'Searching...',
  noResults: 'No results.',
  notBuilt: 'Search index not built.',
  unavailable: 'Search unavailable.',
  rebuild: 'Rebuild',
  rebuilding: 'Rebuilding...',
} as const

/** Footer key hints (layout.md §7 keyboard-first rule). */
export const SEARCH_KEYS = {
  up: '↑',
  down: '↓',
  open: 'Enter',
  close: 'Esc',
  focus: '/',
} as const

export const SEARCH_FOOTER = `${SEARCH_KEYS.up}/${SEARCH_KEYS.down} move · ${SEARCH_KEYS.open} open · ${SEARCH_KEYS.close} close · ${SEARCH_KEYS.focus} search`

export type SearchStatus = 'idle' | 'loading' | 'ok' | 'not-built' | 'error'

/** One-line status for a non-result state; `null` means render the list. */
export function searchStatusLine(status: SearchStatus, message = ''): string | null {
  switch (status) {
    case 'loading':
      return SEARCH_LABELS.loading
    case 'not-built':
      return SEARCH_LABELS.notBuilt
    case 'error': {
      const detail = message.trim()
      return detail === '' ? SEARCH_LABELS.unavailable : `${SEARCH_LABELS.unavailable} ${detail}`
    }
    default:
      return null
  }
}

/** Snippet text with each hit wrapped in `[...]` (terminal-safe, no ANSI, no HTML). */
export function highlightSnippet(snippet: SearchSnippet): string {
  const ranges = [...snippet.highlights]
    .filter((hit) => hit.start >= 0 && hit.end <= snippet.text.length && hit.start < hit.end)
    .sort((a, b) => a.start - b.start)
  const parts: string[] = []
  let cursor = 0
  for (const hit of ranges) {
    if (hit.start < cursor) continue
    if (hit.start > cursor) parts.push(snippet.text.slice(cursor, hit.start))
    parts.push(`[${snippet.text.slice(hit.start, hit.end)}]`)
    cursor = hit.end
  }
  parts.push(snippet.text.slice(cursor))
  return parts.join('')
}

/** Clip a line to `width` columns, marking the cut with an ellipsis. */
export function clipLine(text: string, width: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (width <= 0) return ''
  if (flat.length <= width) return flat
  return `${flat.slice(0, Math.max(0, width - 1))}…`
}

/** One result row: selection marker, title, bracketed snippet hits and source kind. */
export function formatSearchRow(result: SearchResult, width = 80, selected = false): string {
  const marker = selected ? '› ' : '  '
  const title = result.title.trim() === '' ? result.id : result.title
  const body = `${title} · ${highlightSnippet(result.snippet)} (${result.source.kind})`
  return `${marker}${clipLine(body, Math.max(0, width - marker.length))}`
}

/** Rows for a result list; an empty list renders the "no results" line instead. */
export function formatSearchList(
  results: readonly SearchResult[],
  options: { width?: number; selected?: number } = {},
): string[] {
  if (results.length === 0) return [SEARCH_LABELS.noResults]
  const width = options.width ?? 80
  const selected = options.selected ?? 0
  return results.map((result, index) => formatSearchRow(result, width, index === selected))
}
