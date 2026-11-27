import { defineEventHandler, getQuery } from 'h3'
import { readFsFile, sendFsError } from '../../../utils/fs-explorer.js'
import { queryString, serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/fs/file?path=<relative file>` → `{ path, text, truncated }` (T419).
 *
 * Read-only file body for the `file:<path>` viewer tab, capped at 256 KiB. Secrets are never
 * served, traversal and absolute paths are rejected.
 */
export default defineEventHandler(async (event) => {
  const requested = queryString(getQuery(event).path) ?? ''
  try {
    return await readFsFile(serveRootOf(event), requested)
  } catch (error) {
    return sendFsError(event, error)
  }
})
