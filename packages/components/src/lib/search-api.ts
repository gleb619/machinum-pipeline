/**
 * Offline search API client (T423).
 *
 * Wraps `GET /api/search` and `POST /api/search/rebuild`. Plain `fetch` so the project-header
 * wrapper installed by `project.ts` applies to both web and VS Code hosts.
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

export type SearchOutcome =
  | { status: 'ok'; response: SearchResponse }
  | { status: 'not-built' }
  | { status: 'error'; message: string }

export interface SearchRequest {
  limit?: number
  offset?: number
  /** Empty query: return the most recent documents. */
  recent?: boolean
}

/** Query the index. A 404 is a normal "not built", never an exception. */
export async function fetchSearch(
  query: string,
  options: SearchRequest = {},
): Promise<SearchOutcome> {
  const params = new URLSearchParams()
  if (query.trim() !== '') params.set('q', query)
  if (options.recent === true) params.set('recent', '1')
  if (options.limit !== undefined) params.set('limit', String(options.limit))
  if (options.offset !== undefined) params.set('offset', String(options.offset))

  try {
    const res = await fetch(`/api/search?${params.toString()}`)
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

/** Start the index pipeline as a run; resolves with its run id. */
export async function rebuildSearchIndex(pipeline?: string): Promise<{ runId: string }> {
  const res = await fetch('/api/search/rebuild', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(pipeline === undefined ? {} : { pipeline }),
  })
  if (!res.ok) {
    throw new Error(`Rebuild failed (${res.status})`)
  }
  return (await res.json()) as { runId: string }
}
