import { defineEventHandler, getQuery } from 'h3'
import {
  FsExplorerError,
  type FsFileSlice,
  readFsFile,
  sendFsError,
} from '../../../utils/fs-explorer.js'
import { queryString, serveRootOf } from '../../../utils/sync-root.js'

/** Parse a non-negative integer query bound; missing falls back, malformed answers 400. */
function byteBound(value: unknown, name: string): number | undefined {
  const raw = queryString(value)
  if (raw === undefined) return undefined
  if (!/^\d+$/.test(raw)) {
    throw new FsExplorerError(400, `${name} must be a non-negative integer`)
  }
  return Number(raw)
}

/**
 * `GET /api/fs/file?path=<relative file>[&offset=<bytes>][&limit=<bytes>]` (T419, T613).
 *
 * Returns `{ path, text, offset, nextOffset, size, truncated }`. Without `offset`/`limit` the
 * first 256 KiB is served; each slice is capped at 1 MiB. Secrets are never served, traversal
 * and absolute paths are rejected.
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const requested = queryString(query.path) ?? ''
  try {
    const slice: FsFileSlice = {
      offset: byteBound(query.offset, 'offset'),
      limit: byteBound(query.limit, 'limit'),
    }
    return await readFsFile(serveRootOf(event), requested, slice)
  } catch (error) {
    return sendFsError(event, error)
  }
})
