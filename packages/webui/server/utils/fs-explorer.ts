import { open, readdir, stat } from 'node:fs/promises'
import { normalizeSyncPath } from '@mt/core'
import { type H3Event, setResponseStatus } from 'h3'
import { EXCLUDED_SEGMENTS } from '../constants.js'
import { PathOutsideRootError, resolveInsideRoot } from './resolve-inside-root.js'

/**
 * Read-only project file explorer behind `GET /api/fs/tree` and `GET /api/fs/file` (T419).
 *
 * Paths are wire paths: POSIX-relative to the serve root, validated with the same
 * `normalizeSyncPath` the sync API uses (no absolute paths, no `..`, no backslashes). Secrets
 * (`.env*`, vault stores, key material) and VCS/dependency directories are never listed and
 * never served, even when requested directly.
 */

/** Largest directory listing; beyond it the response carries `truncated: true`. */
export const MAX_TREE_ENTRIES = 500

/** Default slice served when the request names no `limit`; longer remains arrive `truncated: true`. */
export const MAX_FILE_BYTES = 256 * 1024

/** Hard cap on one `GET /api/fs/file` slice; a larger `limit` is clamped to this. */
export const MAX_FILE_SLICE_BYTES = 1024 * 1024

/** Route-level failure with an HTTP status; anything else propagates as a 500. */
export class FsExplorerError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
    this.name = 'FsExplorerError'
  }
}

/** Mirror of the sync scope's secret-name rules (`@mt/core` keeps its copy private). */
function isSecretName(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    lower === '.env' ||
    lower.startsWith('.env.') ||
    lower.endsWith('.env') ||
    lower === 'vault.json' ||
    lower.endsWith('.vault.json') ||
    lower.endsWith('.kdbx') ||
    lower.endsWith('.secrets.json') ||
    lower.endsWith('.key') ||
    lower.endsWith('.pem') ||
    lower === 'secrets.json'
  )
}

/** True when any segment of the relative path is a secret file or an excluded directory. */
export function isExplorerExcluded(relPath: string): boolean {
  return relPath
    .split('/')
    .some((segment) => EXCLUDED_SEGMENTS.has(segment) || isSecretName(segment))
}

/**
 * Validate one wire path against the explorer rules and resolve it inside `root`.
 * `''` and `'.'` mean the root itself.
 */
function resolveExplorerPath(root: string, requested: string): { rel: string; abs: string } {
  if (requested === '' || requested === '.') return { rel: '', abs: root }
  const rel = normalizeSyncPath(requested)
  if (rel === undefined) {
    throw new FsExplorerError(400, `Invalid path: ${requested}`)
  }
  if (isExplorerExcluded(rel)) {
    throw new FsExplorerError(403, `Forbidden path: ${requested}`)
  }
  return { rel, abs: resolveInsideRoot(root, rel) }
}

export interface FsTreeEntry {
  name: string
  /** Wire path relative to the project root. */
  path: string
  type: 'file' | 'dir'
}

export interface FsTreeResult {
  path: string
  entries: FsTreeEntry[]
  truncated: boolean
}

/** Depth-1 listing of one directory: dirs first, then files, each sorted by name. */
export async function listFsTree(root: string, requested: string): Promise<FsTreeResult> {
  const { rel, abs } = resolveExplorerPath(root, requested)
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(abs)
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') {
      throw new FsExplorerError(404, `Not found: ${requested || '.'}`)
    }
    throw error
  }
  if (!info.isDirectory()) {
    throw new FsExplorerError(400, `Not a directory: ${requested || '.'}`)
  }

  const dirents = await readdir(abs, { withFileTypes: true })
  const entries: FsTreeEntry[] = []
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink()) continue
    if (EXCLUDED_SEGMENTS.has(dirent.name) || isSecretName(dirent.name)) continue
    const type = dirent.isDirectory() ? 'dir' : dirent.isFile() ? 'file' : null
    if (type === null) continue
    entries.push({
      name: dirent.name,
      path: rel === '' ? dirent.name : `${rel}/${dirent.name}`,
      type,
    })
  }
  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  const truncated = entries.length > MAX_TREE_ENTRIES
  return { path: rel, entries: entries.slice(0, MAX_TREE_ENTRIES), truncated }
}

export interface FsFileSlice {
  /** Byte offset the slice starts at; defaults to 0. */
  offset?: number
  /** Requested slice size in bytes; defaults to {@link MAX_FILE_BYTES}. */
  limit?: number
}

export interface FsFileResult {
  path: string
  text: string
  /** Byte offset `text` starts at, clamped to the file size. */
  offset: number
  /** Offset of the next unread byte, or `null` when the file is fully read. */
  nextOffset: number | null
  /** Whole-file size in bytes. */
  size: number
  truncated: boolean
}

/**
 * Trim a non-final slice so it ends on a UTF-8 code-point boundary; the excluded byte at
 * `end` is the first byte of the next character. Keeps at least one byte of progress.
 */
function safeSliceEnd(buffer: Buffer, end: number): number {
  let safe = end
  while (safe > 0) {
    const byte = buffer[safe]
    if (byte === undefined || (byte & 0xc0) !== 0x80) break
    safe -= 1
  }
  return safe === 0 ? end : safe
}

/** Read one byte slice of a file as UTF-8; the default slice is {@link MAX_FILE_BYTES}. */
export async function readFsFile(
  root: string,
  requested: string,
  slice: FsFileSlice = {},
): Promise<FsFileResult> {
  if (requested === '' || requested === '.') {
    throw new FsExplorerError(400, 'path is required')
  }
  const offset = slice.offset ?? 0
  if (!Number.isInteger(offset) || offset < 0) {
    throw new FsExplorerError(400, 'offset must be a non-negative integer')
  }
  const requestedLimit = slice.limit ?? MAX_FILE_BYTES
  if (!Number.isInteger(requestedLimit) || requestedLimit <= 0) {
    throw new FsExplorerError(400, 'limit must be a positive integer')
  }
  const limit = Math.min(requestedLimit, MAX_FILE_SLICE_BYTES)
  const { rel, abs } = resolveExplorerPath(root, requested)
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(abs)
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') {
      throw new FsExplorerError(404, `Not found: ${requested}`)
    }
    throw error
  }
  if (!info.isFile()) {
    throw new FsExplorerError(400, `Not a file: ${requested}`)
  }
  const size = info.size
  const start = Math.min(offset, size)
  if (start >= size) {
    return { path: rel, text: '', offset: start, nextOffset: null, size, truncated: false }
  }
  const length = Math.min(limit, size - start)
  const handle = await open(abs, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, start)
    const final = start + bytesRead >= size
    const end = final ? bytesRead : safeSliceEnd(buffer, bytesRead)
    const text = buffer.subarray(0, end).toString('utf8')
    const nextOffset = final ? null : start + end
    return { path: rel, text, offset: start, nextOffset, size, truncated: nextOffset !== null }
  } finally {
    await handle.close()
  }
}

/** Map explorer failures onto `{ error }` + status; unknown errors keep the h3 500 path. */
export function sendFsError(event: H3Event, error: unknown): { error: string } {
  if (error instanceof FsExplorerError) {
    setResponseStatus(event, error.statusCode)
    return { error: error.message }
  }
  if (error instanceof PathOutsideRootError) {
    setResponseStatus(event, 400)
    return { error: 'Path outside project' }
  }
  throw error
}
