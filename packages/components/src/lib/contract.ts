/**
 * Admin UI contract (layout.md §4–§6, colors.md §7).
 *
 * DOM-free module: every label, colour class, glyph and formatting helper the admin UI renders lives
 * here so tests can assert the contract and a second skin can import the same strings.
 */

/** State → Tailwind colour class (layout.md §5). One mapping for every skin. */
export function stateColor(state: string): string {
  switch (state) {
    case 'running':
      return 'text-green-400'
    case 'paused':
      return 'text-yellow-400'
    case 'done':
      return 'text-blue-400'
    case 'failed':
      return 'text-red-400'
    default:
      return 'text-gray-600'
  }
}

const STATE_GLYPHS: Readonly<Record<string, string>> = {
  running: '●',
  paused: '⏸',
  done: '✓',
  failed: '✕',
}

const FALLBACK_GLYPH = '○'

/** Mandatory state glyph (colors.md §7). */
export function stateGlyph(state: string): string {
  return STATE_GLYPHS[state] ?? FALLBACK_GLYPH
}

/** Mandatory uppercase state label (layout.md §4, colors.md §7). */
export function stateLabel(state: string): string {
  return state.toUpperCase()
}

/**
 * Worker heartbeat status → Tailwind colour class (layout.md §5 semantics: online is the live green,
 * lost is the failed red; anything else stays dim gray).
 */
export function workerStatusColor(status: string): string {
  switch (status) {
    case 'online':
      return 'text-green-400'
    case 'lost':
      return 'text-red-400'
    default:
      return 'text-gray-600'
  }
}

/**
 * Event-log severity → Tailwind colour class (layout.md §10.10). Same §5 palette as `stateColor`;
 * an event level is not a run state, so it gets its own mapping instead of overloading that one.
 */
export function eventLevelColor(level: string): string {
  switch (level) {
    case 'error':
      return 'text-red-400'
    case 'warn':
      return 'text-yellow-400'
    case 'info':
      return 'text-blue-400'
    default:
      return 'text-gray-600'
  }
}

/** Literal button labels (layout.md §4, §10.3). Word only — the glyph is a decorative SVG. */
export const BUTTONS = {
  run: 'Run',
  pause: 'Pause',
  resume: 'Resume',
  stop: 'Stop',
  autoLayout: 'Auto-layout',
  save: 'Save',
} as const

/**
 * Keyboard shortcuts shown in button `title`/`aria-keyshortcuts` (metadata only: the shell does
 * not install a key listener yet). ARIA syntax, so `Alt+Shift+R` is a single chord.
 */
export const HOTKEYS = {
  run: 'Alt+R',
  pause: 'Alt+P',
  resume: 'Alt+Shift+R',
  stop: 'Alt+S',
  autoLayout: 'Alt+L',
  save: 'Alt+Shift+S',
  toggleGraph: 'Alt+G',
  toggleSidebar: 'Alt+B',
  focusPipelineFilter: 'Alt+F',
  nextTab: 'Alt+]',
  prevTab: 'Alt+[',
  closeTab: 'Alt+W',
  toggleHistory: 'Alt+H',
} as const

/** Literal empty/loading/error strings (layout.md §6, §10.7). Same text in both skins. */
export const TEXT = {
  loadingPipelines: 'Loading pipelines...',
  noPipelines: 'No pipelines registered.',
  noRuns: 'No runs yet. Start one from the Pipelines tab.',
  loadingRouter: 'Loading router status...',
  routerTokenRequired: 'Router token required or invalid',
  noRouterCalls: 'No router calls logged today.',
  loadingWorkers: 'Loading workers...',
  noWorkers: 'No workers registered.',
  loadingWaypoints: 'Loading waypoints...',
  noWaypoints: 'No URI schemes registered.',
  noRunSelected: 'No run selected.',
  loadingEvents: 'Loading events...',
  noEvents: 'No events recorded.',
  noMatchingEvents: 'No matching events.',
  loadingItems: 'Loading items...',
  noItems: 'No items recorded for this step.',
  loadingTools: 'Loading tools...',
  noTools: 'No tools registered.',
  loadingFilters: 'Loading filters...',
  noFilters: 'No filters registered.',
  loadingAnnotations: 'Loading annotations...',
  loadingVault: 'Loading vault inventory...',
  loadingSkill: 'Loading skill...',
  loadingMcp: 'Loading MCP surface...',
  searchPlaceholder: 'Search…',
  searchLoading: 'Searching...',
  searchNoResults: 'No results.',
  searchNotBuilt: 'Search index not built.',
  searchUnavailable: 'Search unavailable.',
  searchRebuild: 'Rebuild',
  searchRebuilding: 'Rebuilding...',
} as const

/** Router token slot (layout.md §4): session storage, header only, never in the URL. */
export const ROUTER_TOKEN_KEY = 'mt-router-token'

/** USD amount with four decimals (router panel, layout.md §4). */
export function money(value: number): string {
  return `$${value.toFixed(4)}`
}

/** Local time for an ISO timestamp; unparsable input is shown verbatim. */
export function clock(timestamp: string): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleTimeString()
}
