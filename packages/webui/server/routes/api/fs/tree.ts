import { defineEventHandler, getQuery } from 'h3'
import { listFsTree, sendFsError } from '../../../utils/fs-explorer.js'
import { queryString, serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/fs/tree?path=<relative dir>` → `{ path, entries, truncated }` (T419).
 *
 * Depth-1 listing under the project root for the sidebar explorer: directories first, secrets
 * and VCS/dependency directories never listed. Missing `path` lists the root.
 */
export default defineEventHandler(async (event) => {
  const requested = queryString(getQuery(event).path) ?? ''
  try {
    return await listFsTree(serveRootOf(event), requested)
  } catch (error) {
    return sendFsError(event, error)
  }
})
