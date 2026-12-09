/**
 * Workspace hash routes (layout.md §10.9).
 *
 * The SPA is served as static files, so navigation lives in the fragment: there is no server rewrite
 * and no `vue-router`. Tab ids are route identities — derived from the target, never from a click —
 * which is what keeps `#/p/<declared>` and `pipeline:<declared>` in lockstep.
 *
 * DOM-free and Vue-free: the web tab strip (T266) and the TUI accordion share this module.
 */

export type TabKind = 'view' | 'doc'

export interface TabRef {
  id: string
  kind: TabKind
  title: string
  preview?: boolean
}

export interface WorkspaceState {
  tabs: TabRef[]
  activeId: string
  /** Second document slot shown beside the active `file:`/`run:` tab. */
  rightTabId?: string | null
}

/** `localStorage['mt-workspace']` shape: ids only, titles are re-resolved on load. */
export interface PersistedWorkspace {
  tabs: string[]
  activeId: string
  rightTabId?: string | null
}

/** Singleton view tabs (layout.md §2). Rail order is this order; tab order is open order. */
export const VIEW_TITLES = {
  explorer: 'Explorer',
  info: 'Info',
  pipelines: 'Pipelines',
  runs: 'Runs',
  scripts: 'Scripts',
  router: 'Router',
  workers: 'Workers',
  lab: 'Lab',
  tools: 'Tools',
  waypoints: 'Waypoints',
  filters: 'Filters',
  annotations: 'Annotations',
  vault: 'Vault',
  skill: 'Skill',
  mcp: 'MCP',
  settings: 'Settings',
} as const

export type ViewName = keyof typeof VIEW_TITLES

/**
 * Screens offered as sidebar-panel defaults in Settings. `lab` is a rail screen and a valid
 * route/persisted panel, but it is not a settings picker option (T412 owns its panel UX).
 */
export const VIEW_NAMES = (Object.keys(VIEW_TITLES) as ViewName[]).filter((name) => name !== 'lab')

export const DEFAULT_TAB_ID = 'view:pipelines'

const DEFAULT_HASH = '#/pipelines'

export function defaultWorkspaceState(): WorkspaceState {
  return { tabs: [viewTab('pipelines')], activeId: DEFAULT_TAB_ID, rightTabId: null }
}

function isViewName(value: string): value is ViewName {
  return Object.prototype.hasOwnProperty.call(VIEW_TITLES, value)
}

export function viewTab(name: ViewName): TabRef {
  return { id: `view:${name}`, kind: 'view', title: VIEW_TITLES[name] }
}

/** The screen behind a `view:` tab id; `null` for document tabs and unknown ids. */
export function viewNameFromId(id: string): ViewName | null {
  if (!id.startsWith('view:')) return null
  const name = id.slice('view:'.length)
  return isViewName(name) ? name : null
}

/** `<basename>.ts` as the tab title (layout.md §10.9 table). */
export function pipelineTitle(declared: string): string {
  const normalized = declared.replace(/\\/g, '/').replace(/\/+$/, '')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1) || declared
  return /\.[a-z0-9]+$/i.test(base) ? base : `${base}.ts`
}

/** `run <short id>`; a UUID shows its first four characters. */
export function shortRunId(runId: string): string {
  return runId.slice(0, 4)
}

/** Basename of an explorer file path, as the `file:` tab title. */
export function fileTitle(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalized.slice(normalized.lastIndexOf('/') + 1) || path
}

/** Read-only explorer document (`file:<path>`); the path is relative to the project root. */
export function fileTab(path: string): TabRef {
  return { id: `file:${path}`, kind: 'doc', title: fileTitle(path) }
}

export function pipelineTab(declared: string): TabRef {
  return { id: `pipeline:${declared}`, kind: 'doc', title: pipelineTitle(declared) }
}

export function runTab(runId: string): TabRef {
  return { id: `run:${runId}`, kind: 'doc', title: `run ${shortRunId(runId)}` }
}

/** `script <name>`: terminal output of one `package.json` script run (`GET /api/scripts/:id`). */
export function scriptTab(scriptRunId: string, name?: string): TabRef {
  const short = name ?? scriptRunId.slice(0, 6)
  return { id: `script:${scriptRunId}`, kind: 'doc', title: `script ${short}` }
}

/** `tool <short id>`: one standalone tool invocation opened from the graph drawer. */
export function toolTab(toolRunId: string): TabRef {
  const short = toolRunId.startsWith('tool-')
    ? toolRunId.slice('tool-'.length, 'tool-'.length + 8)
    : toolRunId.slice(0, 8)
  return { id: `tool:${toolRunId}`, kind: 'doc', title: `tool ${short}` }
}

/** Rebuild a tab (and its title) from a persisted id; unknown/malformed ids return `null`. */
export function tabFromId(id: string): TabRef | null {
  if (id.startsWith('view:')) {
    const name = id.slice('view:'.length)
    return isViewName(name) ? viewTab(name) : null
  }
  if (id.startsWith('pipeline:')) {
    const declared = id.slice('pipeline:'.length)
    return declared.length > 0 ? pipelineTab(declared) : null
  }
  if (id.startsWith('run:')) {
    const runId = id.slice('run:'.length)
    return runId.length > 0 ? runTab(runId) : null
  }
  if (id.startsWith('tool:')) {
    const toolRunId = id.slice('tool:'.length)
    return toolRunId.length > 0 ? toolTab(toolRunId) : null
  }
  if (id.startsWith('script:')) {
    const scriptRunId = id.slice('script:'.length)
    return scriptRunId.length > 0 ? scriptTab(scriptRunId) : null
  }
  if (id.startsWith('file:')) {
    const path = id.slice('file:'.length)
    return path.length > 0 ? fileTab(path) : null
  }
  return null
}

/** Tab → canonical fragment. Unknown ids fall back to the pipelines floor. */
export function tabToHash(tab: TabRef): string {
  if (tab.id.startsWith('view:')) {
    const name = tab.id.slice('view:'.length)
    return isViewName(name) ? `#/${name}` : DEFAULT_HASH
  }
  if (tab.id.startsWith('pipeline:')) {
    // Pipeline ids are paths: keep `/` literal so the fragment reads like the file path, and
    // encode only the characters that cannot appear raw in a URL segment.
    const declared = tab.id.slice('pipeline:'.length)
    const encoded = declared
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')
    return `#/p/${encoded}`
  }
  if (tab.id.startsWith('run:')) {
    return `#/runs/${tab.id.slice('run:'.length)}`
  }
  if (tab.id.startsWith('tool:')) {
    return `#/tool-runs/${tab.id.slice('tool:'.length)}`
  }
  if (tab.id.startsWith('file:')) {
    // Explorer paths are project-relative; same per-segment encoding as pipeline ids.
    const encoded = tab.id
      .slice('file:'.length)
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')
    return `#/file/${encoded}`
  }
  return DEFAULT_HASH
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

/**
 * Parse `#/pipelines`, `#/runs/<id>`, `#/p/<declared>` …
 *
 * Pipeline ids are paths, so every segment after `p` belongs to the id. Both the canonical
 * spelling (`#/p/pipelines/books.ts`) and the legacy single-segment spelling
 * (`#/p/pipelines%2Fbooks.ts`) parse to the same tab; callers rewrite to the canonical form.
 * Anything else is not a route.
 */
export function parseHash(hash: string): TabRef | null {
  if (!hash) return null
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  if (!fragment.startsWith('/')) return null
  const segments = fragment
    .slice(1)
    .split('/')
    .filter((segment) => segment.length > 0)
  if (segments.length === 1) {
    const name = segments[0]
    return name !== undefined && isViewName(name) ? viewTab(name) : null
  }
  const head = segments[0]
  if (head === 'p') {
    const declared: string[] = []
    for (const segment of segments.slice(1)) {
      const value = safeDecode(segment)
      if (value === null || value.length === 0) return null
      declared.push(value)
    }
    return declared.length > 0 ? pipelineTab(declared.join('/')) : null
  }
  if (head === 'runs' && segments.length === 2) {
    const tail = segments[1]
    return tail !== undefined && tail.length > 0 ? runTab(tail) : null
  }
  if (head === 'tool-runs' && segments.length === 2) {
    const tail = segments[1]
    return tail !== undefined && tail.length > 0 ? toolTab(tail) : null
  }
  if (head === 'file') {
    const path: string[] = []
    for (const segment of segments.slice(1)) {
      const value = safeDecode(segment)
      if (value === null || value.length === 0) return null
      path.push(value)
    }
    return path.length > 0 ? fileTab(path.join('/')) : null
  }
  return null
}

/** Ids the shell has resolved from `/api/pipelines` and `/api/runs`. */
export interface KnownWorkspace {
  pipelines?: Iterable<string>
  runs?: Iterable<string>
}

/** Escape hatch for callers that already have a per-tab resolvability predicate. */
export type WorkspaceKnown = KnownWorkspace | ((tab: TabRef) => boolean)

export interface ResolveRouteInput {
  hash: string
  restored?: PersistedWorkspace | null
  /**
   * Omit a collection while it is still loading: `undefined` accepts every id of that kind.
   * An empty iterable drops every doc tab of that kind (the list really is empty).
   */
  known?: WorkspaceKnown
}

export interface ResolvedRoute {
  state: WorkspaceState
  /** Fragment the shell should `replaceState` when `rewrite` is true. */
  hash: string
  rewrite: boolean
}

function pinnedCopy(tab: TabRef): TabRef {
  return { id: tab.id, kind: tab.kind, title: tab.title }
}

function knownPredicate(known?: WorkspaceKnown): (tab: TabRef) => boolean {
  if (typeof known === 'function') return known
  const pipelines = known?.pipelines ? new Set(known.pipelines) : undefined
  const runs = known?.runs ? new Set(known.runs) : undefined
  return (tab) => {
    if (tab.id.startsWith('pipeline:')) {
      return pipelines === undefined || pipelines.has(tab.id.slice('pipeline:'.length))
    }
    if (tab.id.startsWith('run:')) {
      return runs === undefined || runs.has(tab.id.slice('run:'.length))
    }
    return true
  }
}

/**
 * True when a document tab's target is still present in the loaded collections
 * (layout.md §10.9 rule 8: unknown ids are dropped). A `view:` tab is always known.
 */
export function isKnownTab(tab: TabRef, known?: WorkspaceKnown): boolean {
  return knownPredicate(known)(tab)
}

/**
 * Persisted right-slot id, only when it still names an open, resolvable tab. A slot that lost its
 * tab (closed, pruned) is dropped instead of resurrecting a document the strip no longer shows.
 */
function restoredRightTabId(
  restored: PersistedWorkspace | null | undefined,
  tabs: TabRef[],
  isKnown: (tab: TabRef) => boolean,
): string | null {
  const raw = restored?.rightTabId
  if (typeof raw !== 'string' || raw.length === 0) return null
  const tab = tabFromId(raw)
  if (!tab || !isKnown(tab)) return null
  return tabs.some((candidate) => candidate.id === tab.id) ? tab.id : null
}

function restoredState(
  restored: PersistedWorkspace | null | undefined,
  isKnown: (tab: TabRef) => boolean,
): WorkspaceState | null {
  if (!restored || !Array.isArray(restored.tabs)) return null
  const seen = new Set<string>()
  const tabs: TabRef[] = []
  for (const id of restored.tabs) {
    if (typeof id !== 'string' || seen.has(id)) continue
    const tab = tabFromId(id)
    if (!tab || !isKnown(tab)) continue
    seen.add(id)
    tabs.push(tab)
  }
  if (tabs.length === 0) return null
  const activeId = tabs.some((tab) => tab.id === restored.activeId)
    ? restored.activeId
    : (tabs[0]?.id ?? DEFAULT_TAB_ID)
  const rightTabId = restoredRightTabId(restored, tabs, isKnown)
  return rightTabId === null ? { tabs, activeId } : { tabs, activeId, rightTabId }
}

function hashOfState(state: WorkspaceState): string {
  const active = state.tabs.find((tab) => tab.id === state.activeId) ?? state.tabs[0]
  return active ? tabToHash(active) : DEFAULT_HASH
}

/**
 * Load precedence (layout.md §10.9 "Deep links and restore"): **URL > restore > default**.
 *
 * A valid fragment opens/focusses its tab (pinned) on top of the restored workspace. An unknown
 * document id drops that tab; with nothing left the pipelines floor opens and the fragment is
 * rewritten to `#/pipelines`.
 */
export function resolveRoute(input: ResolveRouteInput): ResolvedRoute {
  const isKnown = knownPredicate(input.known)
  const routeTab = parseHash(input.hash)
  const restored = restoredState(input.restored, isKnown)

  if (routeTab && isKnown(routeTab)) {
    const base = restored ?? { tabs: [], activeId: '' }
    const existing = base.tabs.some((tab) => tab.id === routeTab.id)
    const route = pinnedCopy(routeTab)
    const tabs = existing
      ? base.tabs.map((tab) => (tab.id === route.id ? pinnedCopy(tab) : tab))
      : [...base.tabs, route]
    const restoredRight = restored?.rightTabId ?? null
    const rightTabId =
      restoredRight !== null && tabs.some((tab) => tab.id === restoredRight) ? restoredRight : null
    const state: WorkspaceState =
      rightTabId === null ? { tabs, activeId: route.id } : { tabs, activeId: route.id, rightTabId }
    return { state, hash: tabToHash(route), rewrite: tabToHash(route) !== input.hash }
  }

  const state = restored ?? defaultWorkspaceState()
  const hash = hashOfState(state)
  return { state, hash, rewrite: hash !== input.hash }
}
