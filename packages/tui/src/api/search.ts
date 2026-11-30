/**
 * HTTP-only client for the offline search index (T423).
 *
 * `mt serve` owns the index; the TUI only speaks `GET /api/search` and
 * `POST /api/search/rebuild`. No `@mt/*` imports (import-layer rule for `packages/tui`).
 */

export interface SearchHighlight {
  start: number
  end: number
}

export interface SearchSnippet {
  text: string
  highlights: SearchHighlight[]
}

export interface SearchResult {
  id: string
  title: string
  snippet: SearchSnippet
  score: number
  source: { kind: string; ref: string; id: string }
  mtime: number
  truncated?: boolean
}

export interface SearchIndexMeta {
  version: number
  builtAt: string
  docCount: number
}

export interface SearchResponse {
  tookMs: number
  degraded: boolean
  index: SearchIndexMeta
  results: SearchResult[]
}

/** A missing index is a normal state, not an error. */
export type SearchOutcome =
  | { status: 'ok'; response: SearchResponse }
  | { status: 'not-built' }
  | { status: 'error'; message: string }

export interface SearchQueryOptions {
  limit?: number
  offset?: number
  /** Empty query: most recent documents. */
  recent?: boolean
}

function searchUrl(baseUrl: string, query: string, options: SearchQueryOptions): URL {
  const url = new URL('/api/search', baseUrl)
  // The admin API rejects a blank `q` unless `recent=1` asks for recent documents.
  if (query.trim() !== '') url.searchParams.set('q', query)
  if (options.recent === true) url.searchParams.set('recent', '1')
  if (options.limit !== undefined) url.searchParams.set('limit', String(options.limit))
  if (options.offset !== undefined) url.searchParams.set('offset', String(options.offset))
  return url
}

/** Query the index; transport and HTTP failures resolve to `error`, never throw. */
export async function fetchSearch(
  baseUrl: string,
  query: string,
  options: SearchQueryOptions = {},
): Promise<SearchOutcome> {
  try {
    const res = await fetch(searchUrl(baseUrl, query, options))
    if (res.status === 404) return { status: 'not-built' }
    if (!res.ok) return { status: 'error', message: `Search failed (${res.status})` }
    return { status: 'ok', response: (await res.json()) as SearchResponse }
  } catch (failure) {
    return {
      status: 'error',
      message: failure instanceof Error ? failure.message : String(failure),
    }
  }
}

/** Start the index pipeline; rejects when the server has no such pipeline. */
export async function rebuildSearchIndex(
  baseUrl: string,
  pipeline?: string,
): Promise<{ runId: string }> {
  const res = await fetch(new URL('/api/search/rebuild', baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(pipeline === undefined ? {} : { pipeline }),
  })
  if (!res.ok) throw new Error(`Rebuild failed (${res.status})`)
  return (await res.json()) as { runId: string }
}
