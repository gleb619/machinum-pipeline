import { type TabRef, fileTab } from '../workspace/routes'
import type { SearchResult } from './search-api'

/**
 * Where a navbar search result navigates to (T423).
 *
 * The on-disk index records `source {kind, ref, id}`; a `ref` that names a project-relative file
 * opens that read-only document, event names and bare ids have no tab of their own.
 */

const PATH_LIKE = /[\\/]|\.[a-z0-9]{1,8}$/i

/** Tab for a search result, or `null` when its source is not an openable document. */
export function searchResultTab(result: SearchResult): TabRef | null {
  if (result.source.kind === 'event') return null
  const ref = result.source.ref.replace(/^\.\//, '').trim()
  if (ref === '' || !PATH_LIKE.test(ref)) return null
  return fileTab(ref)
}
