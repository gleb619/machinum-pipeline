import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Read-only view of `<project>/.mt/index/search.json` (T423).
 *
 * The writer is a pipeline tool in `@mt/tools`; the backend cannot import it (import layers),
 * so the on-disk shape is declared here. `version` gates the reader: anything but 1 is treated
 * as "no index", never as a crash.
 */

/** First index version understood by the reader. */
export const SEARCH_INDEX_VERSION = 1

/** Index location below the project root. */
export const SEARCH_INDEX_RELATIVE_PATH = '.mt/index/search.json'

export type SearchDocKind = 'event' | 'jsonl' | 'buffer'

export interface SearchIndexDocument {
  id: string
  title: string
  text: string
  mtime: number
  lang?: string
  truncated?: boolean
  source: { kind: SearchDocKind; ref: string; id: string }
}

export interface SearchIndexTerm {
  df: number
  postings: Record<string, number[]>
}

/** The versioned JSON document. */
export interface SearchIndex {
  version: number
  builtAt: string
  projectRootHash: string
  documents: SearchIndexDocument[]
  terms: Record<string, SearchIndexTerm>
  trigrams: Record<string, string[]>
  meta?: { docCount?: number; dropped?: number; maxDocChars?: number }
}

/** Absolute path of the index for a project root. */
export function searchIndexPath(projectRoot: string): string {
  return join(projectRoot, ...SEARCH_INDEX_RELATIVE_PATH.split('/'))
}

interface CacheEntry {
  mtimeMs: number
  size: number
  index: SearchIndex
}

/** One entry per project root; a rewritten index is a new inode/mtime, so the key is cheap. */
const cache = new Map<string, CacheEntry>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDocument(value: unknown): value is SearchIndexDocument {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || typeof value.text !== 'string') return false
  if (typeof value.title !== 'string' || typeof value.mtime !== 'number') return false
  const source = value.source
  return (
    isRecord(source) &&
    (source.kind === 'event' || source.kind === 'jsonl' || source.kind === 'buffer') &&
    typeof source.ref === 'string' &&
    typeof source.id === 'string'
  )
}

function isTerm(value: unknown): value is SearchIndexTerm {
  return isRecord(value) && typeof value.df === 'number' && isRecord(value.postings)
}

/** Structural validation; a partially-written or foreign file is "no index". */
export function isSearchIndex(value: unknown): value is SearchIndex {
  if (!isRecord(value)) return false
  if (value.version !== SEARCH_INDEX_VERSION) return false
  if (typeof value.builtAt !== 'string' || typeof value.projectRootHash !== 'string') return false
  if (!Array.isArray(value.documents) || !value.documents.every(isDocument)) return false
  if (!isRecord(value.terms) || !Object.values(value.terms).every(isTerm)) return false
  if (!isRecord(value.trigrams)) return false
  for (const terms of Object.values(value.trigrams)) {
    if (!Array.isArray(terms) || !terms.every((term) => typeof term === 'string')) return false
  }
  return true
}

/**
 * Load the index, or `null` when it is missing, corrupt, truncated or of an unknown version.
 *
 * Caches the parsed document keyed by `(mtimeMs, size)` so a search never re-parses an
 * unchanged file. Never throws: every failure is a graceful "index not built".
 */
export async function readSearchIndex(projectRoot: string): Promise<SearchIndex | null> {
  const path = searchIndexPath(projectRoot)
  let fileStat: Awaited<ReturnType<typeof stat>>
  try {
    fileStat = await stat(path)
  } catch {
    cache.delete(projectRoot)
    return null
  }

  const cached = cache.get(projectRoot)
  if (cached && cached.mtimeMs === fileStat.mtimeMs && cached.size === fileStat.size) {
    return cached.index
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    // Torn write or invalid JSON: never surface a half-built index.
    cache.delete(projectRoot)
    return null
  }
  if (!isSearchIndex(parsed)) {
    cache.delete(projectRoot)
    return null
  }
  cache.set(projectRoot, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, index: parsed })
  return parsed
}

/** Drop the cache (tests simulate a fresh server process). */
export function clearSearchIndexCache(): void {
  cache.clear()
}
