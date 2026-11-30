export const TUI_NAME = '@mt/tui'

export type {
  SearchHighlight,
  SearchIndexMeta,
  SearchOutcome,
  SearchQueryOptions,
  SearchResponse,
  SearchResult,
  SearchSnippet,
} from './api/search.js'
export { fetchSearch, rebuildSearchIndex } from './api/search.js'
export {
  SEARCH_FOOTER,
  SEARCH_KEYS,
  SEARCH_LABELS,
  type SearchStatus,
  clipLine,
  formatSearchList,
  formatSearchRow,
  highlightSnippet,
  searchStatusLine,
} from './search.js'
export type { StateName } from './theme.js'
export { colorize, detectNoColor, stateAnsi, stateLabel } from './theme.js'

export interface TuiOptions {
  /** Base URL of `mt serve`, e.g. `http://localhost:3000` */
  baseUrl: string
}

export async function pingServer({ baseUrl }: TuiOptions): Promise<boolean> {
  const res = await fetch(new URL('/api/health', baseUrl))
  return res.ok
}
