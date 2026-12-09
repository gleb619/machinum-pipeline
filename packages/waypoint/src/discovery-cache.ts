import { readFile, readdir, stat } from 'node:fs/promises'

/**
 * Process-wide discovery cache for waypoint sources.
 *
 * One source resolution walks its root and reads every file; a multi-pipeline run
 * resolves the same URI many times. Both the directory listing and the file text are
 * cached under `(path, mtimeMs)`, so a repeat resolution costs one `stat` per entry and
 * an on-disk change bumps the mtime and misses. The map is an LRU capped at
 * {@link DISCOVERY_CACHE_LIMIT} entries, in-flight loads included, so a long-lived
 * process (webui, MCP) never grows it without bound.
 */

export const DISCOVERY_CACHE_LIMIT = 512

export interface CachedDirectoryEntry {
  name: string
  isDirectory: boolean
  isFile: boolean
  isSymbolicLink: boolean
}

export interface DiscoveryCacheStats {
  fileReads: number
  fileHits: number
  directoryReads: number
  directoryHits: number
}

type CacheEntry =
  | { kind: 'directory'; entries: CachedDirectoryEntry[] }
  | { kind: 'file'; text: string }

const cache = new Map<string, Promise<CacheEntry>>()
const counters: DiscoveryCacheStats = {
  fileReads: 0,
  fileHits: 0,
  directoryReads: 0,
  directoryHits: 0,
}

/** Snapshot of the load/hit counters since the last {@link resetDiscoveryCache}. */
export function discoveryCacheStats(): DiscoveryCacheStats {
  return { ...counters }
}

/** Number of live entries; never above {@link DISCOVERY_CACHE_LIMIT}. */
export function discoveryCacheSize(): number {
  return cache.size
}

/** Drop every entry and zero the counters (tests and explicit cache resets). */
export function resetDiscoveryCache(): void {
  cache.clear()
  counters.fileReads = 0
  counters.fileHits = 0
  counters.directoryReads = 0
  counters.directoryHits = 0
}

function touch(key: string, pending: Promise<CacheEntry>): void {
  cache.delete(key)
  cache.set(key, pending)
  while (cache.size > DISCOVERY_CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

async function lookup<T extends CacheEntry>(
  kind: T['kind'],
  path: string,
  load: () => Promise<T>,
): Promise<T> {
  const info = await stat(path)
  const key = `${kind}:${path}\u0000${info.mtimeMs}`
  const hit = cache.get(key)
  if (hit !== undefined) {
    if (kind === 'file') counters.fileHits += 1
    else counters.directoryHits += 1
    touch(key, hit)
    return hit as Promise<T>
  }
  if (kind === 'file') counters.fileReads += 1
  else counters.directoryReads += 1
  const pending = load()
  touch(key, pending)
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key)
  })
  return pending
}

/** UTF-8 text of `path`, re-read only when its mtime moved. */
export async function readFileCached(path: string): Promise<string> {
  const entry = await lookup('file', path, async () => ({
    kind: 'file',
    text: await readFile(path, 'utf-8'),
  }))
  return entry.text
}

/** Entries of `dir`, re-listed only when the directory mtime moved. */
export async function readDirectoryCached(dir: string): Promise<CachedDirectoryEntry[]> {
  const entry = await lookup('directory', dir, async () => {
    const entries = await readdir(dir, { withFileTypes: true, encoding: 'utf8' })
    return {
      kind: 'directory',
      entries: entries.map((dirent) => ({
        name: dirent.name,
        isDirectory: dirent.isDirectory(),
        isFile: dirent.isFile(),
        isSymbolicLink: dirent.isSymbolicLink(),
      })),
    }
  })
  return entry.entries
}
