<script setup lang="ts">
import { Pane, Splitpanes } from 'splitpanes'
import type { SplitpanesResizedPayload } from 'splitpanes'
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import type { Component } from 'vue'
import NotificationHost from './components/NotificationHost.vue'
import ToastRow from './components/ToastRow.vue'
import { useHost } from './host/host'
import {
  type PipelineInfo,
  type RunInfo,
  type ToolRunRequest,
  type ToolRunResult,
  fetchRouterCost,
  runTool,
} from './lib/api'
import { fetchInspect } from './lib/chrome-api'
import { ROUTER_TOKEN_KEY } from './lib/contract'
import { installDirtyGuard } from './lib/dirty-guard'
import { toggleHistoryDrawer } from './lib/history-drawer-bus'
import { readListCache, writeListCache } from './lib/list-cache'
import { type NotificationSeverity, useNotifications } from './lib/notifications'
import { apiLastContactAt, isOffline, startOnlineTracking } from './lib/online'
import {
  activeProjectRef,
  navigateToProject,
  projectFromPath,
  setActiveProject,
} from './lib/project'
import { type ProjectOption, fetchProjects } from './lib/projects-api'
import { type ScriptRunRef, startScript } from './lib/scripts-api'
import { type ScrollMetrics, syncProportionalScroll } from './lib/scroll-sync'
import type { SearchResult } from './lib/search-api'
import { searchResultTab } from './lib/search-nav'
import { readCachedToolRun, readToolRunRequest, rememberToolRun } from './lib/tool-run-cache'
import type { LiveState } from './lib/transport/live'
import {
  type LiveRun,
  liveState,
  liveTier,
  mergeLiveRuns,
  onLiveState,
  reconcileRuns,
  resetRunsTransport,
  retryLiveTransport,
  subscribeLiveRuns,
} from './lib/transport/live-runs'
import type { UiSettingsPatch } from './lib/ui-settings'
import { type AutosaveMode, type UiMode, createUiSettingsStore } from './lib/ui-settings'
import { provideUiSettings } from './lib/ui-settings-context'
import EditorPane from './panes/EditorPane.vue'
import GraphPane from './panes/GraphPane.vue'
import GraphRunDialog from './panes/GraphRunDialog.vue'
import RunDrawer from './panes/RunDrawer.vue'
import type { EditorStepArg, EditorStepPayload } from './panes/editor-run-actions'
import type { EditorPaneHandle, GraphPaneHandle, RunDrawerHandle } from './panes/types'
import HotkeyHost from './shell/HotkeyHost.vue'
import PlaceholderPane from './shell/PlaceholderPane.vue'
import Sidebar from './shell/Sidebar.vue'
import StatusBar from './shell/StatusBar.vue'
import TabStrip from './shell/TabStrip.vue'
import Toolbar from './shell/Toolbar.vue'
import WorkspaceHeader from './shell/WorkspaceHeader.vue'
import type { CommandId } from './shell/keymap'
import type { TabMenuAction, ToolbarTarget } from './shell/types'
import AnnotationRegistryView from './views/AnnotationRegistryView.vue'
import FileView from './views/FileView.vue'
import FiltersView from './views/FiltersView.vue'
import LabView from './views/LabView.vue'
import McpView from './views/McpView.vue'
import PipelinesView from './views/PipelinesView.vue'
import RouterView from './views/RouterView.vue'
import RunDetailView from './views/RunDetailView.vue'
import RunsView from './views/RunsView.vue'
import ScriptsRunView from './views/ScriptsRunView.vue'
import ScriptsView from './views/ScriptsView.vue'
import SettingsView from './views/SettingsView.vue'
import SkillView from './views/SkillView.vue'
import ToolRunView from './views/ToolRunView.vue'
import ToolsView from './views/ToolsView.vue'
import VaultView from './views/VaultView.vue'
import WaypointsView from './views/WaypointsView.vue'
import WorkersView from './views/WorkersView.vue'
import { REGISTRY_STUBS, type RegistryName } from './views/registry-content'
import { loadWorkspace, saveWorkspace } from './workspace/persist'
import {
  type TabRef,
  VIEW_TITLES,
  type ViewName,
  type WorkspaceState,
  defaultWorkspaceState,
  fileTab,
  isKnownTab,
  parseHash,
  pipelineTab,
  resolveRoute,
  runTab,
  scriptTab,
  tabToHash,
  toolTab,
  viewNameFromId,
  viewTab,
} from './workspace/routes'
import { type WorkspaceHistory, type WorkspaceHolder, useWorkspace } from './workspace/store'

/**
 * Studio shell (layout.md §10.1, §10.9).
 *
 * The shell owns the workspace store: the tab strip, the sidebar, the splitter and the status bar
 * are three renderers over one `tabs[] + activeId`. Screens stay components; the shell only wires
 * them to the store, the hash route and the persisted chrome state.
 */

/**
 * §10.9 rule 6 fallback: at most 5 cached document tabs when `settings.ui.memory.keepAliveTabs`
 * is absent. The live cap lives in the durable UI settings (Settings → Memory, 1-20).
 *
 * Memory guard: every cached tab keeps a live component instance (and, for editor tabs, a Monaco
 * editor; for run tabs, a Vue Flow graph plus its timers). Two caches share this cap, so the
 * practical ceiling is twice the configured value. Raising it multiplies RAM per open project.
 */
const KEEP_ALIVE_FALLBACK = 5

/**
 * Feature views land in parallel slices. `import.meta.glob` keeps this shell compiling while a
 * view is still being written (`InfoView`, the Explain drawer) and picks it up as soon as the
 * file exists, without a hand-wired static import that would fail the build.
 */
const viewModules = import.meta.glob('./views/*.vue')
const paneModules = import.meta.glob('./panes/*.vue')

function lazyComponent(
  modules: Record<string, () => Promise<unknown>>,
  path: string,
): Component | null {
  const loader = modules[path]
  if (!loader) return null
  return defineAsyncComponent(loader as () => Promise<{ default: Component }>)
}

const InfoView = lazyComponent(viewModules, './views/InfoView.vue')
const ExplainPanel = lazyComponent(paneModules, './panes/ExplainPanel.vue')

const VIEW_COMPONENTS: Record<string, Component> = {
  'view:pipelines': PipelinesView,
  'view:runs': RunsView,
  'view:scripts': ScriptsView,
  'view:router': RouterView,
  'view:workers': WorkersView,
  'view:settings': SettingsView,
  'view:tools': ToolsView,
  'view:waypoints': WaypointsView,
  'view:filters': FiltersView,
  'view:annotations': AnnotationRegistryView,
  'view:lab': LabView,
  'view:vault': VaultView,
  'view:skill': SkillView,
  'view:mcp': McpView,
  ...(InfoView ? { 'view:info': InfoView } : {}),
}

/** Rail screens that have no view yet (run detail is T309). */
const VIEW_PLACEHOLDERS: Record<string, string> = {
  'view:explorer': 'Pick a file in the Explorer sidebar.',
}

const state = shallowRef<WorkspaceState>(defaultWorkspaceState())

const holder: WorkspaceHolder = {
  get: () => state.value,
  set: (next) => {
    state.value = next
  },
}

const browserHistory: WorkspaceHistory = {
  push: (hash) => {
    window.history.pushState(null, '', hash)
  },
  replace: (hash) => {
    window.history.replaceState(null, '', hash)
  },
}

/** Live `settings.ui.memory` policy; read lazily so a Settings change applies immediately. */
function isEvictableTab(tab: TabRef): boolean {
  if (!tab.id.startsWith('pipeline:')) return true
  return dirtyPipelines.value[tab.id.slice('pipeline:'.length)] !== true
}

const workspace = useWorkspace({
  holder,
  history: browserHistory,
  maxTabs: () => ui.memory.maxOpenTabs,
  canEvict: isEvictableTab,
  onChange: (next) => {
    saveWorkspace(next)
    syncActiveTab(next)
  },
})

const tabs = computed(() => workspace.tabs)
const activeId = computed(() => workspace.activeId)
const activeTab = computed<TabRef | null>(
  () => tabs.value.find((tab) => tab.id === activeId.value) ?? tabs.value[0] ?? null,
)

/** The toast row and the notification center share one severity vocabulary. */
const toast = ref<string | null>(null)
const toastSeverity = ref<NotificationSeverity>('info')

function showToast(message: string, severity: NotificationSeverity = 'info'): void {
  toast.value = message
  toastSeverity.value = severity
}
const explainOpen = ref(false)
/**
 * Scoped explanation request (partial explain): `null` means "the whole pipeline", which is what
 * the header Explain button toggles. The editor/graph "Explain to here" hints set a step.
 */
const explainTarget = ref<{ pipelineName?: string; stepIndex: number } | null>(null)
const notifications = useNotifications()
const host = useHost()

/**
 * One durable settings document for every shell preference: `mt.json -> settings.ui`, mirrored
 * to `localStorage` for an instant boot. `mode` replaces the old graph-visible boolean.
 */
const uiStore = createUiSettingsStore()
const ui = uiStore.settings
// Every descendant viewer/drawer reads the same durable document (views, drawer sizes, memory).
provideUiSettings(uiStore)

/** `KeepAlive` cap for both caches (editor + view), driven by Settings → Memory. */
const keepAliveMax = computed(() => ui.memory?.keepAliveTabs ?? KEEP_ALIVE_FALLBACK)

const pipelines = ref<PipelineInfo[]>([])
const runs = ref<RunInfo[]>([])
/** `undefined` while the collection is unknown: every id of that kind is accepted (§10.9). */
const pipelineIds = ref<string[] | undefined>(undefined)
const runIds = ref<string[] | undefined>(undefined)
const routerCost = ref<number | undefined>(undefined)
/** Live transport snapshot for the status bar (T441 ladder, T442 modal); empty until mounted. */
const live = ref<LiveState | undefined>(undefined)

/**
 * Standalone tool runs (`mt tool` path) opened from the graph drawer. Results are in-memory: a
 * `tool:<id>` tab restored after a reload renders its empty state instead of a stale document.
 */
interface ToolRunEntry {
  result: ToolRunResult
  input: unknown
  /** Request that produced `result`; persisted so a reloaded tab can refresh itself. */
  request: ToolRunRequest
}
const toolRuns = ref<Record<string, ToolRunEntry>>({})
const lastToolRunId = ref<string | null>(null)
const lastToolResult = ref<ToolRunResult | null>(null)
const lastToolError = ref<string | null>(null)
/** Tool name handed off from the Lab sidebar; the Lab screen preselects it. */
const labSelectedTool = ref<string | null>(null)

function componentForTab(tab: TabRef | null): Component {
  if (!tab) return PipelinesView
  if (tab.kind === 'view') return VIEW_COMPONENTS[tab.id] ?? PlaceholderPane
  if (tab.id.startsWith('run:')) return RunDetailView
  if (tab.id.startsWith('tool:')) return ToolRunView
  if (tab.id.startsWith('script:')) return ScriptsRunView
  if (tab.id.startsWith('file:')) return FileView
  return PlaceholderPane
}

const activeComponent = computed<Component>(() => componentForTab(activeTab.value))

/** Remount the Lab screen when a sidebar row hands off a different tool. */
const activeTabKey = computed(() => {
  const id = activeTab.value?.id ?? 'view:pipelines'
  return id === 'view:lab' && labSelectedTool.value ? `${id}:${labSelectedTool.value}` : id
})

function propsForTab(tab: TabRef | null): Record<string, unknown> {
  if (!tab) return {}
  if (tab.id.startsWith('pipeline:')) return { label: 'Editor pane loads in T267.' }
  if (tab.id.startsWith('run:')) return { runId: tab.id.slice('run:'.length) }
  if (tab.id.startsWith('script:')) return { scriptRunId: tab.id.slice('script:'.length) }
  if (tab.id.startsWith('tool:')) {
    const toolRunId = tab.id.slice('tool:'.length)
    const entry = toolRuns.value[toolRunId]
    // `request` is undefined after a reload (result is gone too); ToolRunView then falls back to
    // the persisted cache in `lib/tool-run-cache` using this id.
    return {
      result: entry?.result ?? null,
      input: entry?.input,
      toolRunId,
      request: entry?.request,
    }
  }
  if (tab.id.startsWith('file:')) return { path: tab.id.slice('file:'.length) }
  if (tab.kind === 'view') {
    const name = viewNameFromId(tab.id)
    // Real screens fetch their own data; only the stubs are fed from REGISTRY_STUBS.
    if (
      name === 'tools' ||
      name === 'filters' ||
      name === 'annotations' ||
      name === 'waypoints' ||
      name === 'vault' ||
      name === 'skill' ||
      name === 'mcp'
    )
      return {}
    if (name === 'lab') return { selectedTool: labSelectedTool.value }
    if (name && name in REGISTRY_STUBS) {
      const stub = REGISTRY_STUBS[name as RegistryName]
      return { title: VIEW_TITLES[name], ...stub }
    }
    if (name === 'settings') return { settings: ui }
  }
  const placeholder = VIEW_PLACEHOLDERS[tab.id]
  return placeholder ? { label: placeholder } : {}
}

const activeProps = computed<Record<string, unknown>>(() => propsForTab(activeTab.value))

const activeTitle = computed(() => activeTab.value?.title ?? '')
const activeView = computed<ViewName | null>(() =>
  activeTab.value ? viewNameFromId(activeTab.value.id) : null,
)

/** Active run document id, for the Runs sidebar's selected row. */
const activeRunId = computed<string | null>(() => {
  const id = activeTab.value?.id
  return id?.startsWith('run:') ? id.slice('run:'.length) : null
})

/** Active explorer file path, for the Explorer sidebar's selected row. */
const activeFilePath = computed<string | null>(() => {
  const id = activeTab.value?.id
  return id?.startsWith('file:') ? id.slice('file:'.length) : null
})

/** Rail marker: a doc tab keeps its owning screen lit (`pipelines` / `runs`). */
const activeRoute = computed<ViewName | null>(() => {
  const tab = activeTab.value
  if (!tab || tab.kind !== 'doc') return activeView.value
  if (activePipeline.value) return 'pipelines'
  if (tab.id.startsWith('script:')) return 'scripts'
  if (tab.id.startsWith('file:')) return 'explorer'
  return tab.id.startsWith('run:') ? 'runs' : null
})

/** The `run:` tab that is currently rendered; `null` for every other tab kind. */
const activeRunTabId = computed<string | null>(() => {
  const tab = activeTab.value
  return tab?.id.startsWith('run:') ? tab.id.slice('run:'.length) : null
})

/** `file:` and `run:` documents can share the workspace with the second document slot. */
function isDocumentPaneTab(tab: TabRef | null): tab is TabRef {
  if (!tab || tab.kind !== 'doc') return false
  return tab.id.startsWith('file:') || tab.id.startsWith('run:')
}

const rightTabId = computed<string | null>(() => workspace.state.rightTabId ?? null)
const rightTab = computed<TabRef | null>(() => {
  const id = rightTabId.value
  return id === null ? null : (tabs.value.find((tab) => tab.id === id) ?? null)
})

/**
 * The right slot renders only next to another document; a pipeline/view tab keeps its existing
 * editor/graph layout. The same document in both panes is one reader, so it collapses.
 */
const rightDocumentTab = computed<TabRef | null>(() => {
  const right = rightTab.value
  if (!isDocumentPaneTab(right)) return null
  const active = activeTab.value
  if (!isDocumentPaneTab(active) || active.id === right.id) return null
  return right
})

const rightRunTabId = computed<string | null>(() => {
  const tab = rightDocumentTab.value
  return tab?.id.startsWith('run:') ? tab.id.slice('run:'.length) : null
})

interface DocumentScrollHandle {
  scrollElement: HTMLElement | null
}

const mainDocumentRef = ref<DocumentScrollHandle | null>(null)
const rightDocumentRef = ref<DocumentScrollHandle | null>(null)
const documentSyncScroll = ref(true)

function scrollMetricsOf(handle: DocumentScrollHandle | null): ScrollMetrics | null {
  return handle?.scrollElement ?? null
}

/** Keep the two document panes at the same relative scroll position while sync is on. */
function onDocumentScroll(source: 'left' | 'right'): void {
  if (!documentSyncScroll.value) return
  const from = scrollMetricsOf(source === 'left' ? mainDocumentRef.value : rightDocumentRef.value)
  const to =
    source === 'left'
      ? (rightDocumentRef.value?.scrollElement ?? null)
      : (mainDocumentRef.value?.scrollElement ?? null)
  syncProportionalScroll(from, to)
}

/** "Compare EN/RU": the resolved counterpart opens in the second document slot. */
function onDocumentCompare(payload: { path: string }): void {
  workspace.openRightTab(fileTab(payload.path))
}

function onCloseRightDocument(): void {
  workspace.closeRightTab()
}

/** Ids started from this shell: known before the next `/api/runs` refresh lands (`startPipeline`). */
const startedRunIds = new Set<string>()

/**
 * T438: a `run:` tab whose id is not in the current project's run list keeps its tab (see
 * `pruneUnknown`) and renders a "Run not found" stub instead of silently showing another
 * screen's body. `undefined` means the list is still loading, so nothing is missing yet.
 */
const missingRunId = computed<string | null>(() => {
  const runId = activeRunId.value
  const known = runIds.value
  if (!runId || known === undefined || startedRunIds.has(runId)) return null
  return known.includes(runId) ? null : runId
})

/** One toast per stale id: re-activating the same tab must not spam the notification centre. */
const notifiedMissingRuns = new Set<string>()

/** `declared` of the active `pipeline:` tab; the editor and graph panes only exist for those. */
const activePipeline = computed<string | null>(() => {
  const id = activeTab.value?.id
  return id?.startsWith('pipeline:') ? id.slice('pipeline:'.length) : null
})

/** Pipeline the drawer last reacted to; `null` is a non-pipeline tab, like {@link activePipeline}. */
let lastActivePipeline: string | null = null

/**
 * T468: the shell's single reaction surface for active-tab changes. `useWorkspace({ onChange })`
 * calls it after every commit and {@link setRunIds} calls it when a run list arrives late, so the
 * missing-run toast and the Explain drawer no longer need App-shell watchers.
 */
function syncActiveTab(next: WorkspaceState): void {
  const tab = next.tabs.find((candidate) => candidate.id === next.activeId) ?? next.tabs[0]
  const pipeline = tab?.id.startsWith('pipeline:') ? tab.id.slice('pipeline:'.length) : null
  if (pipeline !== lastActivePipeline) {
    lastActivePipeline = pipeline
    explainOpen.value = false
    explainTarget.value = null
  }

  const runId = tab?.id.startsWith('run:') ? tab.id.slice('run:'.length) : null
  const known = runIds.value
  if (
    !runId ||
    known === undefined ||
    known.includes(runId) ||
    startedRunIds.has(runId) ||
    notifiedMissingRuns.has(runId)
  )
    return
  notifiedMissingRuns.add(runId)
  const message = `Run ${runId} was not found in this project.`
  showToast(message, 'warning')
  notifications.push({
    severity: 'warning',
    title: 'Run not found',
    message,
    source: 'runs',
    transient: true,
  })
}

/** Update the run id list and let the active-tab reactions see the new knowledge. */
function setRunIds(ids: string[] | undefined): void {
  runIds.value = ids
  syncActiveTab(workspace.getState())
}

/** Projects next to the serve root; the selector is hidden unless there are two. */
const projects = ref<ProjectOption[]>([])
const currentProject = computed<string | null>(
  () => activeProjectRef.value ?? projects.value.find((entry) => entry.current)?.id ?? null,
)

/**
 * Dirty editor buffers by `declared`. `EditorPane` stays alive across tab switches (KeepAlive),
 * so the marker and the `beforeunload` guard survive navigation inside the workspace.
 */
const dirtyPipelines = ref<Record<string, boolean>>({})
const dirtyIds = computed(() => {
  const ids: string[] = []
  for (const [declared, dirty] of Object.entries(dirtyPipelines.value)) {
    if (dirty) ids.push(`pipeline:${declared}`)
  }
  return ids
})

/**
 * Run drawer: opens after a run starts, stays out of the way for plain tab browsing.
 *
 * T469: the drawer owns its visibility and App opens it through {@link runDrawerRef}; the three
 * refs below are the shell's mirror of that state, because the start paths branch on them (an
 * optimistic pending open must not hide a run that was already on screen).
 */
const runDrawerRef = ref<RunDrawerHandle | null>(null)
const runDrawerId = ref<string | null>(null)
const runDrawerOpen = ref(false)
/**
 * The `POST /api/runs/start` round trip can take seconds (the server boots the pipeline). Opening
 * the drawer immediately with a skeleton keeps the click responsive and shows the run is starting.
 */
const runDrawerPending = ref(false)

/** Show the drawer for one run; `pending: true` renders the pre-id start skeleton. */
function showRunDrawer(payload: { runId?: string | null; pending?: boolean } = {}): void {
  runDrawerId.value = payload.runId ?? null
  runDrawerPending.value = payload.pending === true
  runDrawerOpen.value = true
  runDrawerRef.value?.open({ ...payload })
}

/** Hide the drawer; the next open decides its own phase. */
function hideRunDrawer(): void {
  runDrawerId.value = null
  runDrawerPending.value = false
  runDrawerOpen.value = false
  runDrawerRef.value?.close()
}

const editorRef = ref<EditorPaneHandle | null>(null)
const graphRef = ref<GraphPaneHandle | null>(null)

/**
 * Run id → state, as the open `run:` tab last reported it. §10.10: the tab badge follows the tab's
 * own stream, so it is fresher than the polled runs list and overlays it here.
 */
const tabRunStates = ref<Record<string, string>>({})

const runStates = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const run of runs.value) map[run.id] = run.state
  for (const [runId, state] of Object.entries(tabRunStates.value)) {
    if (map[runId] !== state) map[runId] = state
  }
  return map
})

function onTabRunState(runId: string | null, state: string): void {
  if (runId === null || tabRunStates.value[runId] === state) return
  tabRunStates.value = { ...tabRunStates.value, [runId]: state }
}

const statusRun = computed<{ id: string; state?: string } | null>(() => {
  const tab = activeTab.value
  if (!tab || !tab.id.startsWith('run:')) return null
  const runId = tab.id.slice('run:'.length)
  return { id: runId, state: runStates.value[runId] }
})

/**
 * §10.3 target rule: the toolbar acts on the **active tab's** pipeline or run — never on a row
 * in another panel. A `view:` tab has no pipeline until it carries a breadcrumb.
 */
const toolbarTarget = computed<ToolbarTarget | null>(() => {
  const tab = activeTab.value
  if (!tab) return null
  if (tab.id.startsWith('pipeline:')) {
    return { kind: 'pipeline', ref: tab.id.slice('pipeline:'.length) }
  }
  if (tab.id.startsWith('run:')) {
    const runId = tab.id.slice('run:'.length)
    return { kind: 'run', ref: runId, state: runStates.value[runId] }
  }
  if (tab.id.startsWith('tool:')) {
    return { kind: 'tool', ref: tab.id.slice('tool:'.length) }
  }
  return null
})

function onToast(message: string): void {
  const severity: NotificationSeverity = /error|fail|invalid/i.test(message) ? 'error' : 'info'
  showToast(message, severity)
  notifications.push({ severity, title: message, source: 'ui', transient: true })
}

function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

/** Failures are typed by origin: run/save/install each get their own title and source label. */
function notifyFailure(
  title: string,
  failure: unknown,
  source: string,
  action?: { label: string; run: () => void },
): void {
  const message = errorText(failure)
  showToast(`${title}: ${message}`, 'error')
  notifications.push({
    severity: 'error',
    title,
    message,
    source,
    ...(action ? { action: { label: action.label, run: action.run } } : {}),
  })
}

/** `EditorPane` failures are warnings (the buffer is still in memory), not run errors. */
function onEditorToast(message: string): void {
  const severity = /fail|error|invalid/i.test(message) ? 'warning' : 'info'
  notifications.push({ severity, title: message, source: 'editor' })
}

/** Show the drawer skeleton before the start request resolves (replay / Run step). */
function openRunDrawerPending(): void {
  showRunDrawer({ pending: true })
}

/** The drawer closed itself (button, backdrop, Esc): drop the mirror flags. */
function onRunDrawerClose(): void {
  runDrawerOpen.value = false
  runDrawerPending.value = false
}

/**
 * One start path for the toolbar and the graph node menu. `pipelineName` selects a child of a
 * `defineProcess` runnable; omitted, the server runs the whole declared pipeline. `args`/`input`
 * come from the graph run sheet, `stopAfter` from a replay ("run until this node").
 *
 * `on-success-run` autosave deliberately writes **after** the accepted POST: the policy means
 * "keep the file on disk in sync once a run has consumed it".
 */
async function startPipeline(
  declared: string,
  options: {
    pipelineName?: string
    args?: Record<string, string>
    input?: unknown
    stopAfter?: { stepIndex: number }
  } = {},
): Promise<{ runId: string } | null> {
  const pipelineName = options.pipelineName
  // Every start path (toolbar, editor, graph, re-run) shows the skeleton before the request:
  // callers that already opened it (replay, toolbar pipeline) are left alone.
  const previous = { open: runDrawerOpen.value, id: runDrawerId.value }
  if (!runDrawerPending.value) openRunDrawerPending()
  try {
    const result = await host.startRun(declared, options)
    const runId = result.runId
    const runIds = result.runIds && result.runIds.length > 0 ? result.runIds : [runId]
    for (const id of runIds) startedRunIds.add(id)
    if (runIds.length > 1) {
      // A `defineProcess` start runs every child pipeline: one summary beats a toast per child.
      const summary = result.family
        ? `${result.family} · ${runIds.length} runs`
        : `${runIds.length} runs`
      const title = `Run started: ${runIds.length} pipelines`
      showToast(`${title}: ${summary}`, 'success')
      notifications.push({ severity: 'success', title, message: summary, source: 'run' })
    } else {
      const suffix = pipelineName ? ` (${pipelineName})` : ''
      showToast(`Run started${suffix}: ${runId}`, 'success')
      notifications.push({
        severity: 'success',
        title: pipelineName ? `Run started: ${pipelineName}` : 'Run started',
        message: runId,
        source: 'run',
      })
    }
    showRunDrawer({ runId })
    // Preview tabs for the first two extras only: a process with many children must not spam
    // the strip. The drawer already follows `runIds[0]`.
    for (const id of runIds.slice(1, 3)) {
      workspace.openTab({ ...runTab(id), preview: true })
    }
    if (ui.editor.autosave === 'on-success-run') void editorRef.value?.save()
    void loadDocuments()
    return { runId }
  } catch (failure) {
    // Only close a drawer this path opened optimistically. A real run was on screen before the
    // attempt: put it back instead of hiding the user's drawer.
    if (runDrawerPending.value) {
      const restore = previous.open && previous.id !== null
      if (restore) showRunDrawer({ runId: previous.id })
      else hideRunDrawer()
    }
    notifyFailure('Run failed', failure, 'run', {
      label: 'Retry',
      run: () => void startPipeline(declared, options),
    })
    return null
  }
}

/**
 * Hotkeys bypass the disabled toolbar buttons, so mutation entry points re-check offline (T401)
 * and explain why instead of firing a request that cannot succeed.
 */
function offlineBlocked(): boolean {
  if (!isOffline.value) return false
  const message = 'Offline: the server is unreachable, so this action is unavailable'
  showToast(message, 'warning')
  notifications.push({
    severity: 'warning',
    title: 'Offline',
    message,
    source: 'ui',
    transient: true,
  })
  return true
}

/**
 * Toolbar Run: a pipeline tab starts that pipeline; a finished run tab re-runs the same
 * pipeline in a new run (the drawer follows the new run, the old tab stays as history).
 */
async function onRun(): Promise<void> {
  if (offlineBlocked()) return
  const target = toolbarTarget.value
  if (!target) return
  if (target.kind === 'pipeline') {
    // The start request can take seconds (module import + project load): show the drawer
    // skeleton first instead of freezing the toolbar with no visible reaction.
    openRunDrawerPending()
    await startPipeline(target.ref)
    return
  }
  if (target.kind === 'tool') {
    await onToolRerun(target.ref)
    return
  }
  if (target.state !== 'done' && target.state !== 'failed') return
  const run = runs.value.find((entry) => entry.id === target.ref)
  if (!run?.pipelineFile) {
    notifyFailure(
      'Run failed',
      new Error('This run does not name its pipeline file, so it cannot be re-run'),
      'run',
    )
    return
  }
  // `GET /api/runs` carries the display label (file basename); the export key that
  // `POST /api/runs/start` expects lives in the inspect document (`default` = whole module).
  // Inspect is another round trip: the skeleton covers it too, not only the start POST.
  openRunDrawerPending()
  let exportName: string | undefined
  try {
    exportName = (await fetchInspect(target.ref)).pipelineName
  } catch {
    // Do not leave a skeleton from a failed inspect: the fallback start opens its own.
    if (runDrawerPending.value) hideRunDrawer()
    exportName = undefined
  }
  await startPipeline(
    run.pipelineFile,
    exportName && exportName !== 'default' ? { pipelineName: exportName } : {},
  )
}

/**
 * Toolbar Run on a `tool:<id>` tab: replay the invocation with its persisted request. The cache is
 * the only source because the in-memory result is gone after a reload; without it we explain why
 * instead of invoking the tool with a guessed envelope.
 */
async function onToolRerun(toolRunId: string): Promise<void> {
  const request = readToolRunRequest(toolRunId) ?? readCachedToolRun(toolRunId)?.request
  if (!request) {
    const message = 'No saved request for this tool run, so it cannot be re-run.'
    showToast(message, 'warning')
    notifications.push({
      severity: 'warning',
      title: 'Tool run unavailable',
      message,
      source: 'tool',
      transient: true,
    })
    return
  }
  const newId = await onGraphToolRun({
    declared: request.declared,
    ...(request.pipelineName ? { pipelineName: request.pipelineName } : {}),
    toolName: request.toolName,
    json: JSON.stringify(request.input ?? null),
  })
  if (newId) workspace.openTab(toolTab(newId))
}

/** Graph node menu: run one child pipeline of a process, optionally with tool args/JSON input. */
function onGraphRun(
  payload: { pipelineName?: string; args?: Record<string, string>; json?: string } = {},
): void {
  if (!activePipeline.value) return
  let input: unknown
  if (payload.json !== undefined) {
    try {
      input = JSON.parse(payload.json)
    } catch {
      notifyFailure('Run failed', new Error('Invalid JSON input'), 'run')
      return
    }
  }
  void startPipeline(activePipeline.value, {
    pipelineName: payload.pipelineName,
    args: payload.args,
    input,
  })
}

/**
 * Turn a tool step's declared arguments into the exchange envelope the standalone tool contract
 * expects (`{ item?, meta?, variables? }`), mirroring the graph drawer's args form.
 */
function editorToolInput(
  args: readonly EditorStepArg[],
  values: Record<string, string> = {},
): unknown {
  const envelope: {
    item: unknown
    meta: Record<string, unknown>
    variables: Array<{ name: string; value: string }>
  } = { item: null, meta: {}, variables: [] }
  for (const arg of args) {
    const value = values[arg.name] ?? arg.default ?? ''
    if (arg.target === 'item') envelope.item = value
    else if (arg.target === 'meta') envelope.meta[arg.name] = value
    else envelope.variables.push({ name: arg.name, value })
  }
  return envelope
}

/**
 * Editor CodeLens "Run pipe"/"Run": the whole declared pipeline (or the process child the tab
 * declares). The pane never calls the run API; App owns the request.
 */
function onEditorRunPipeline(payload: { declared: string; pipelineName?: string }): void {
  void startPipeline(payload.declared, { pipelineName: payload.pipelineName })
}

/**
 * Editor CodeLens "Run step"/caret Run. A tool step opens the standalone run sheet **before** any
 * request (the user edits the input, then submits); a structural step starts the owning pipeline.
 */
function onEditorRunStep(payload: EditorStepPayload): void {
  if (payload.toolName) {
    openRunDialog({
      declared: payload.declared,
      ...(payload.pipelineName ? { pipelineName: payload.pipelineName } : {}),
      toolName: payload.toolName,
      args: payload.args ?? [],
    })
    return
  }
  openRunDrawerPending()
  void startPipeline(payload.declared, { pipelineName: payload.pipelineName })
}

/** Editor CodeLens "Replay to here": start the owning pipeline and pause after that step. */
function onEditorReplayStep(payload: EditorStepPayload): void {
  // The start request can take seconds; show the drawer skeleton first instead of a dead click.
  openRunDrawerPending()
  void startPipeline(payload.declared, {
    pipelineName: payload.pipelineName,
    stopAfter: { stepIndex: payload.stepIndex },
  })
}

/** Graph node menu: replay starts a fresh run and pauses after the selected step. */
function onGraphReplay(
  payload: { pipelineName?: string; stopAfter?: { stepIndex: number } } = {},
): void {
  if (!activePipeline.value) return
  openRunDrawerPending()
  void startPipeline(activePipeline.value, {
    pipelineName: payload.pipelineName,
    stopAfter: payload.stopAfter,
  })
}

/**
 * Per-node flow policy overrides (retry, onError, concurrency) persist through the same
 * `ui.policies` slot the settings server already stores: `{ global, nodes: { [nodeId]: policy } }`.
 * An override turned off removes the node entry so the defaults apply again.
 */
function onPolicyChange(payload: {
  nodeId: string
  policy: {
    retry?: { strategy: string; max: number; backoffMs: number }
    onError?: string
    concurrency?: number
    override: boolean
  }
}): void {
  const current = (ui.policies ?? {}) as Record<string, unknown>
  const nodes = { ...((current.nodes as Record<string, unknown> | undefined) ?? {}) }
  if (payload.policy.override) nodes[payload.nodeId] = payload.policy
  else delete nodes[payload.nodeId]
  uiStore.set({ policies: { ...current, nodes } })
}

/**
 * Tool-node Run: parse the drawer JSON and invoke the tool through `POST /api/tools/run`.
 * Returns the tool-run id so the editor CodeLens can open its view tab (the graph drawer shows
 * the same result in place).
 */
async function onGraphToolRun(payload: {
  declared?: string
  pipelineName?: string
  toolName: string
  json?: string
}): Promise<string | null> {
  const declared = payload.declared ?? activePipeline.value
  if (!declared) return null
  let input: unknown
  try {
    input = JSON.parse(payload.json ?? '{}')
  } catch {
    notifyFailure('Tool run failed', new Error('Invalid JSON input'), 'tool')
    return null
  }
  const request: ToolRunRequest = {
    declared,
    toolName: payload.toolName,
    input,
    ...(payload.pipelineName ? { pipelineName: payload.pipelineName } : {}),
  }
  lastToolError.value = null
  try {
    const result = await runTool(request)
    toolRuns.value = { ...toolRuns.value, [result.id]: { result, input, request } }
    // Persist request + result by id and in the per-tool history (best-effort, never throws).
    rememberToolRun(request, result)
    lastToolRunId.value = result.id
    lastToolResult.value = result
    showToast(`Tool ${result.toolName} ran in ${result.durationMs}ms`, 'success')
    notifications.push({
      severity: 'success',
      title: `Tool run: ${result.toolName}`,
      message: result.id,
      source: 'tool',
    })
    // The drawer owns phase 2; the tool tab stays available behind its Details button.
    return result.id
  } catch (failure) {
    lastToolResult.value = null
    lastToolError.value = errorText(failure)
    notifyFailure('Tool run failed', failure, 'tool', {
      label: 'Retry',
      run: () => void onGraphToolRun(payload),
    })
    return null
  }
}

/** Drawer "Details" on a tool node: reopen the tab produced by the last successful invoke. */
function onOpenToolRun(toolRunId: string): void {
  workspace.openTab(toolTab(toolRunId))
}

/**
 * Shell-level run sheet for an editor tool step.
 *
 * The graph pane owns its own `GraphRunDialog` (it already knows the node); the editor only emits
 * the step payload, so App keeps the dialog state and turns the submitted form into the same
 * `run-tool` request the graph uses. The dialog opens in `form` phase and never invokes the tool
 * before the user submits.
 */
interface RunDialogState {
  declared: string
  pipelineName?: string
  toolName: string
  args: readonly EditorStepArg[]
}

const runDialogOpen = ref(false)
const runDialogState = ref<RunDialogState | null>(null)
const runDialogResult = ref<ToolRunResult | null>(null)
const runDialogError = ref<string | null>(null)
const runDialogToolRunId = ref<string | null>(null)

/** Editor step args carry no `description`; the dialog only needs the name/target/default. */
const runDialogNode = computed(() => {
  const state = runDialogState.value
  if (!state) return null
  return {
    name: state.toolName,
    args: state.args.map((arg) => ({
      name: arg.name,
      target: arg.target ?? 'variable',
      description: '',
      ...(arg.required === undefined ? {} : { required: arg.required }),
      ...(arg.default === undefined ? {} : { default: arg.default }),
    })),
  }
})

/**
 * Dialog instance identity (T469): the sheet resets on mount and never watches `node`, so another
 * editor step must swap the instance rather than mutate the form the user is looking at.
 */
const runDialogKey = computed(() => {
  const state = runDialogState.value
  return state ? `${state.declared}|${state.pipelineName ?? ''}|${state.toolName}` : ''
})

function openRunDialog(state: RunDialogState): void {
  runDialogState.value = state
  runDialogResult.value = null
  runDialogError.value = null
  runDialogToolRunId.value = null
  runDialogOpen.value = true
}

/** Dialog submit: parse the form, invoke once, and hand the outcome back to the same dialog. */
async function onRunDialogRun(payload: {
  args?: Record<string, string>
  json?: string
}): Promise<void> {
  const state = runDialogState.value
  if (!state) return
  const json = payload.json ?? JSON.stringify(editorToolInput(state.args, payload.args ?? {}))
  const toolRunId = await onGraphToolRun({
    declared: state.declared,
    ...(state.pipelineName ? { pipelineName: state.pipelineName } : {}),
    toolName: state.toolName,
    json,
  })
  runDialogToolRunId.value = toolRunId
  runDialogResult.value = toolRunId ? lastToolResult.value : null
  runDialogError.value = toolRunId ? null : lastToolError.value
}

/** Result phase "Details": the full tool-run tab, then close the sheet. */
function onRunDialogDetails(): void {
  const toolRunId = runDialogToolRunId.value
  if (toolRunId) workspace.openTab(toolTab(toolRunId))
  runDialogOpen.value = false
}

/** Action-failure toast per layout.md §6: one red `Error: <message>` line, never a throw. */
function actionError(failure: unknown): void {
  showToast(`Error: ${errorText(failure)}`, 'error')
}

async function onPause(): Promise<void> {
  const target = toolbarTarget.value
  if (target?.kind !== 'run') return
  try {
    await host.pauseRun(target.ref)
    showToast(`Run ${target.ref} paused`, 'info')
    void loadDocuments()
  } catch (failure) {
    actionError(failure)
  }
}

async function onResume(): Promise<void> {
  const target = toolbarTarget.value
  if (target?.kind !== 'run') return
  try {
    await host.resumeRun(target.ref)
    showToast(`Run ${target.ref} resumed`, 'info')
    void loadDocuments()
  } catch (failure) {
    actionError(failure)
  }
}

/**
 * Toolbar Stop on the active run tab. The toolbar has already confirmed (destructive); the
 * server checkpoints the run and leaves `.mt/runs/<id>` intact, so Resume can pick it up.
 * A 404 (run no longer live in this process) is a toast, never an unhandled rejection.
 */
async function onStop(): Promise<void> {
  const target = toolbarTarget.value
  if (target?.kind !== 'run') return
  try {
    await host.stopRun(target.ref)
    showToast(`Run ${target.ref} stopped`, 'info')
    void loadDocuments()
  } catch (failure) {
    actionError(failure)
  }
}

async function onAutoLayout(): Promise<void> {
  if (!activePipeline.value || ui.mode === 'editor') return
  await graphRef.value?.autoLayout()
}

/** Alt+G walks editor -> split -> flow -> editor, so every mode is one chord away. */
function onCycleMode(): void {
  const order: UiMode[] = ['editor', 'split', 'flow']
  const index = order.indexOf(ui.mode)
  const next = order[(index + 1) % order.length] ?? 'editor'
  onSelectMode(next)
}

function onSelectMode(mode: UiMode): void {
  uiStore.set({ mode })
}

function onSelectAutosave(mode: AutosaveMode): void {
  uiStore.set({ editor: { autosave: mode } })
}

function onSaveEditor(): void {
  if (offlineBlocked()) return
  void editorRef.value?.save()
}

/** Inline run hints (`▶ Run pipe` / `▶ Run step` / `⟲ Replay` / `? Explain`) in the editor. */
const showHints = computed(() => ui.editor.showHints !== false)

function onToggleHints(): void {
  uiStore.set({ editor: { showHints: !showHints.value } })
}

/**
 * Explain instance identity (T469): the drawer loads in `onMounted` and never watches its props,
 * so switching pipeline or explain scope must swap the instance instead of mutating it.
 */
const explainKey = computed(() => {
  const target = explainTarget.value
  return `${activePipeline.value ?? ''}|${target?.pipelineName ?? ''}|${target?.stepIndex ?? ''}`
})

/** The drawer emits `close`; it owns no visibility state of its own. */
function onExplainClose(): void {
  explainOpen.value = false
}

function onExplain(): void {
  if (!activePipeline.value) return
  explainTarget.value = null
  explainOpen.value = !explainOpen.value
}

/** Editor CodeLens "? Explain to here": explain the pipeline trimmed to the clicked step. */
function onEditorExplainTarget(payload: {
  declared: string
  stepIndex: number
  pipelineName?: string
}): void {
  if (!activePipeline.value) return
  explainTarget.value = {
    stepIndex: payload.stepIndex,
    ...(payload.pipelineName ? { pipelineName: payload.pipelineName } : {}),
  }
  explainOpen.value = true
}

/** Graph "Explain to here" button: same scoped request, without the `declared` echo. */
function onGraphExplainTarget(payload: { stepIndex: number; pipelineName?: string }): void {
  if (!activePipeline.value) return
  explainTarget.value = {
    stepIndex: payload.stepIndex,
    ...(payload.pipelineName ? { pipelineName: payload.pipelineName } : {}),
  }
  explainOpen.value = true
}

/** Cap of the sidebar "recent script runs" strip; in-memory only (server keeps the truth). */
const RECENT_SCRIPT_RUNS = 8
const recentScripts = ref<ScriptRunRef[]>([])

/** Sidebar Scripts panel Run: the panel never calls the API, the shell owns the request. */
async function onRunScript(payload: { name: string }): Promise<void> {
  try {
    const started = await startScript(payload.name)
    recentScripts.value = [
      { id: started.id, name: started.name, status: started.status },
      ...recentScripts.value.filter((entry) => entry.id !== started.id),
    ].slice(0, RECENT_SCRIPT_RUNS)
    workspace.openTab(scriptTab(started.id, started.name))
    showToast(`Script started: ${payload.name}`, 'success')
  } catch (failure) {
    notifyFailure('Script failed to start', failure, 'run', {
      label: 'Retry',
      run: () => void onRunScript(payload),
    })
  }
}

/** Recent-runs strip: a script run tab is a plain doc tab (`script:<id>`). */
function onOpenScriptRun(id: string): void {
  const known = recentScripts.value.find((entry) => entry.id === id)
  workspace.openTab(scriptTab(id, known?.name))
}

/** Drawer "Details" → open the full run tab (markdown log view). */
function onRunDrawerDetails(runId: string): void {
  hideRunDrawer()
  workspace.openTab(runTab(runId))
}

function onSelectProject(id: string): void {
  if (id === currentProject.value) return
  navigateToProject(id)
}

function onSettingsChange(patch: UiSettingsPatch): void {
  if (activeView.value !== 'settings') return
  uiStore.set(patch)
}

function onSettingsReset(): void {
  if (activeView.value !== 'settings') return
  uiStore.set({
    mode: 'editor',
    split: 60,
    sidebar: { collapsed: false, panel: 'pipelines' },
    editor: { autosave: 'manual' },
  })
  showToast('Workspace settings reset', 'success')
}

/** `EditorPane` reports the active buffer; the map keeps markers for cached tabs. */
function onPipelineDirty(declared: string | null, dirty: boolean): void {
  if (declared === null || declared.length === 0) return
  const next = { ...dirtyPipelines.value }
  if (dirty) next[declared] = true
  else delete next[declared]
  dirtyPipelines.value = next
}

function clearDirty(ids: string[]): void {
  if (ids.length === 0) return
  const next = { ...dirtyPipelines.value }
  for (const id of ids) {
    if (id.startsWith('pipeline:')) delete next[id.slice('pipeline:'.length)]
  }
  dirtyPipelines.value = next
}

/** Unsaved buffers make close/reload destructive, so ask first. */
function confirmDiscard(ids: string[]): boolean {
  const dirty = ids.filter((id) => dirtyIds.value.includes(id))
  if (dirty.length === 0) return true
  return window.confirm(
    `Discard unsaved changes in ${dirty.length} tab${dirty.length === 1 ? '' : 's'}?`,
  )
}

function closeTabs(ids: string[]): void {
  if (ids.length === 0) return
  if (!confirmDiscard(ids)) return
  clearDirty(ids)
  workspace.closeTabs(ids)
}

function onTabMenu(action: TabMenuAction): void {
  const list = tabs.value
  const activeIndex = list.findIndex((tab) => tab.id === activeId.value)
  const active = list[activeIndex]
  if (!active) return
  switch (action) {
    case 'close-others':
      closeTabs(list.filter((tab) => tab.id !== active.id).map((tab) => tab.id))
      break
    case 'close-left':
      closeTabs(list.slice(0, Math.max(0, activeIndex)).map((tab) => tab.id))
      break
    case 'close-right':
      closeTabs(list.slice(activeIndex + 1).map((tab) => tab.id))
      break
    case 'close-all':
      closeTabs(list.map((tab) => tab.id))
      break
  }
}

function onTabReorder(ids: string[]): void {
  workspace.reorderTabs(ids)
}

/** Alt+F: the filter lives in the Pipelines sidebar panel, so reveal that panel first. */
async function onFocusPipelineFilter(): Promise<void> {
  uiStore.set({ sidebar: { panel: 'pipelines', collapsed: false } })
  await nextTick()
  const input = document.querySelector<HTMLInputElement>('[data-testid="sidebar-pipelines-filter"]')
  input?.focus()
}

function stepTab(delta: 1 | -1): void {
  const list = tabs.value
  if (list.length === 0) return
  const index = list.findIndex((tab) => tab.id === activeId.value)
  const next = list[(index + delta + list.length) % list.length]
  if (next) workspace.activate(next.id)
}

function onCloseActiveTab(): void {
  const tab = activeTab.value
  if (tab) closeTabs([tab.id])
}

function onCommand(command: CommandId): void {
  switch (command) {
    case 'run':
      void onRun()
      break
    case 'pause':
      void onPause()
      break
    case 'resume':
      void onResume()
      break
    case 'auto-layout':
      void onAutoLayout()
      break
    case 'toggle-graph':
      onCycleMode()
      break
    case 'toggle-sidebar':
      onToggleSidebar(!ui.sidebar.collapsed)
      break
    case 'focus-pipeline-filter':
      void onFocusPipelineFilter()
      break
    case 'next-tab':
      stepTab(1)
      break
    case 'prev-tab':
      stepTab(-1)
      break
    case 'close-tab':
      onCloseActiveTab()
      break
    case 'toggle-history':
      toggleHistoryDrawer()
      break
    default:
      // `stop` and `save` have no endpoint yet; their buttons stay disabled.
      break
  }
}

function onOpenPipeline(declared: string): void {
  // §10.9 rule 4: a row click opens a preview tab; the next click replaces it.
  workspace.openTab({ ...pipelineTab(declared), preview: true })
}

function onOpenRun(runId: string): void {
  workspace.openTab({ ...runTab(runId), preview: true })
}

function onOpenPipelines(): void {
  workspace.openTab(viewTab('pipelines'))
}

function onOpenScreen(name: ViewName, toolName?: string): void {
  if (name === 'lab' && toolName !== undefined) labSelectedTool.value = toolName
  workspace.openTab(viewTab(name))
}

/**
 * Navbar search selection (T423): a result whose source names a project document opens it;
 * event-name refs have no destination of their own, so the dropdown just closes.
 */
function onSearchSelect(result: SearchResult): void {
  const tab = searchResultTab(result)
  if (tab !== null) workspace.openTab(tab)
}

function onTabActivate(id: string): void {
  workspace.activate(id)
}

function onTabClose(id: string): void {
  closeTabs([id])
}

/**
 * Persist the rail's screen as the boot default only: the visible panel body follows the active
 * route (`Sidebar.vue` → `railActive`), so this never changes what the current route shows (T467).
 */
function onSelectPanel(name: ViewName): void {
  uiStore.set({ sidebar: { panel: name } })
}

function onToggleSidebar(collapsed: boolean): void {
  uiStore.set({ sidebar: { collapsed } })
}

/** Explorer expansion is durable shell state (`ui.sidebar.explorer.expanded`, T419). */
function onExplorerExpanded(paths: string[]): void {
  uiStore.set({ sidebar: { explorer: { expanded: paths } } })
}
function onResized(payload: SplitpanesResizedPayload): void {
  // A single pane at 100 % in editor/flow mode is not a user-chosen split.
  if (ui.mode !== 'split' || payload.panes.length < 2) return
  const size = payload.panes[0]?.size
  if (size === undefined) return
  uiStore.set({ split: size })
}

/** Load precedence: URL > `mt-workspace` restore > default (§10.9 "Deep links and restore"). */
function boot(): void {
  // Deep link (`/mt/p/<id>/`): the header wrapper reads this before any API call goes out.
  setActiveProject(projectFromPath(window.location.pathname))
  const restored = loadWorkspace()
  const resolved = resolveRoute({ hash: window.location.hash, restored })
  workspace.setState(resolved.state)
  if (resolved.rewrite) browserHistory.replace(resolved.hash)
}

/** Back/forward walks the workspace history: open-or-focus, never a second copy. */
function onHashChange(): void {
  const route = parseHash(window.location.hash)
  if (!route) return
  // `#/p/a%2Fb.ts` and `#/p/a/b.ts` are the same tab; always settle on the canonical spelling so
  // copied links, back/forward and hand-edited fragments all show the literal path.
  const canonical = tabToHash(route)
  if (canonical !== window.location.hash) browserHistory.replace(canonical)
  const current = state.value
  const existing = current.tabs.find((tab) => tab.id === route.id)
  if (existing) {
    if (current.activeId === route.id) return
    workspace.setState({ tabs: current.tabs, activeId: route.id, rightTabId: current.rightTabId })
    return
  }
  const tab: TabRef = { id: route.id, kind: route.kind, title: route.title }
  workspace.setState({
    tabs: [...current.tabs, tab],
    activeId: route.id,
    rightTabId: current.rightTabId,
  })
}

/**
 * §10.9 rule 8: a renamed pipeline tab is dropped. A `run:` tab is deliberately kept when the id
 * is unknown — T438 renders a "Run not found" stub inside the tab (plus a toast) instead of
 * silently falling back to another screen while the URL still points at the run.
 */
function pruneUnknown(): void {
  const known = { pipelines: pipelineIds.value }
  const current = state.value
  const kept = current.tabs.filter((tab) => tab.kind === 'view' || isKnownTab(tab, known))
  if (kept.length === current.tabs.length) return
  const fallback = kept[0] ?? defaultWorkspaceState().tabs[0]
  if (!fallback) return
  const activeKept = kept.some((tab) => tab.id === current.activeId)
  const nextTabs = kept.length > 0 ? kept : [fallback]
  const nextActive = activeKept ? current.activeId : fallback.id
  workspace.setState({ tabs: nextTabs, activeId: nextActive, rightTabId: current.rightTabId })
  if (!activeKept) browserHistory.replace(tabToHash(fallback))
}

/** Offline tier only: a slow refresh on top of the transport's own retry (T464). */
const OFFLINE_POLL_MS = 30_000

let unwatchLiveRuns: (() => void) | undefined
let unwatchLiveState: (() => void) | undefined
let runsRefreshTimer: ReturnType<typeof setTimeout> | undefined
let offlineTimer: ReturnType<typeof setTimeout> | undefined

/**
 * T464: the shell owns the sidebar rows, so it subscribes to the same `runs` topic the views use
 * (one shared transport, one SSE stream). A snapshot is authoritative for ids/states; rows it
 * introduces are upserted on top and get one follow-up `/api/runs` for their display label.
 */
function applyLiveRuns(next: LiveRun[]): void {
  const known = new Set(runs.value.map((run) => run.id))
  runs.value = mergeLiveRuns(runs.value, next, (run) => ({
    id: run.id,
    state: run.state,
    ...(run.started === undefined ? {} : { started: run.started }),
  }))
  setRunIds(runs.value.map((run) => run.id))
  if (next.some((run) => !known.has(run.id))) scheduleRunsRefresh()
}

/** Coalesces the burst of snapshots a fresh run produces into one metadata fetch. */
function scheduleRunsRefresh(): void {
  clearTimeout(runsRefreshTimer)
  runsRefreshTimer = setTimeout(() => void refreshRuns(), 400)
}

async function refreshRuns(): Promise<void> {
  const next = await host.listRuns()
  if (next === null) return
  runs.value = reconcileRuns(runs.value, next)
  setRunIds(runs.value.map((run) => run.id))
  scheduleOfflinePoll()
}

/** `offline` only: a slow timer, never a request per tick, and none while the tab is hidden. */
function scheduleOfflinePoll(): void {
  clearTimeout(offlineTimer)
  if (liveTier() !== 'offline' || document.hidden) return
  offlineTimer = setTimeout(() => void refreshRuns(), OFFLINE_POLL_MS)
}

function onVisibilityChange(): void {
  if (document.hidden) {
    clearTimeout(offlineTimer)
    return
  }
  if (liveTier() === 'offline') void refreshRuns()
  else scheduleOfflinePoll()
}

/**
 * ISO time of the cached lists currently on screen; `null` while the lists are live. Set when a
 * failed load had to fall back to the `localStorage` cache so the banner can say how stale the
 * rows are. A non-empty live list is never replaced by an error or by older cache rows.
 */
const listsStaleAt = ref<string | null>(null)

/** ISO time the banner reports: the cache write time, else the last successful API contact. */
const staleLabel = computed(() => {
  const iso = listsStaleAt.value ?? apiLastContactAt.value
  return iso ? new Date(iso).toLocaleTimeString() : null
})

async function loadDocuments(): Promise<void> {
  const [pipeResult, runResult] = await Promise.allSettled([host.listPipelines(), host.listRuns()])
  if (pipeResult.status === 'fulfilled') {
    pipelines.value = pipeResult.value
    pipelineIds.value = pipeResult.value.map((pipe) => pipe.declared)
    writeListCache('pipelines', pipeResult.value)
  } else if (pipelines.value.length === 0) {
    const cached = readListCache<PipelineInfo[]>('pipelines')
    if (cached) {
      pipelines.value = cached.data
      pipelineIds.value = cached.data.map((pipe) => pipe.declared)
      listsStaleAt.value = cached.at
    }
  }
  if (runResult.status === 'fulfilled' && runResult.value) {
    runs.value = reconcileRuns(runs.value, runResult.value)
    setRunIds(runs.value.map((run) => run.id))
    writeListCache('runs', runResult.value)
    listsStaleAt.value = null
  } else if (runs.value.length === 0) {
    const cached = readListCache<RunInfo[]>('runs')
    if (cached) {
      runs.value = reconcileRuns(runs.value, cached.data)
      setRunIds(runs.value.map((run) => run.id))
      listsStaleAt.value = cached.at
    }
  }
  pruneUnknown()
}

/** Offline banner Retry: kick the transport ladder and refetch both lists immediately. */
function onOfflineRetry(): void {
  retryLiveTransport()
  void loadDocuments()
}

/** Optional project selector: hidden unless the server finds more than the current project. */
async function loadProjects(): Promise<void> {
  const document = await fetchProjects()
  if (document) projects.value = document.projects
}

/**
 * T399: a project switch keeps the same document. Stores tied to the old root are reset,
 * document tabs are dropped (generic view tabs survive), the live transport reconnects under
 * the new `x-mt-project` header, and every boot loader runs again.
 */
async function onProjectChanged(): Promise<void> {
  pipelines.value = []
  pipelineIds.value = undefined
  runs.value = []
  setRunIds(undefined)
  toolRuns.value = {}
  lastToolRunId.value = null
  routerCost.value = undefined
  startedRunIds.clear()
  const kept = state.value.tabs.filter((tab) => tab.kind === 'view')
  workspace.setState({
    tabs: kept.length > 0 ? kept : [viewTab('pipelines')],
    activeId: kept[0]?.id ?? 'view:pipelines',
  })
  resetRunsTransport()
  connectLive()
  void uiStore.hydrate()
  void loadDocuments()
  void loadRouterCost()
  void loadProjects()
}

// vue-watch-allow: a project switch tears down and reloads every project-scoped transport.
watch(activeProjectRef, (next, prev) => {
  if (next === prev) return
  void onProjectChanged()
})

/** Back/forward (and external pushState) land here; hash-only walks never change the project. */
function onPopState(): void {
  const next = projectFromPath(window.location.pathname)
  if (next !== activeProjectRef.value) setActiveProject(next)
}

async function loadRouterCost(): Promise<void> {
  let token = ''
  try {
    token = sessionStorage.getItem(ROUTER_TOKEN_KEY) ?? ''
  } catch {
    token = ''
  }
  const cost = await fetchRouterCost(token)
  if (cost !== null) routerCost.value = cost
}

let disposeDirtyGuard: (() => void) | undefined
let disposeOnlineTracking: (() => void) | undefined
let unsubscribeLive: (() => void) | undefined

/** (Re)subscribe the shell to the shared transport; used at mount and after a project switch. */
function connectLive(): void {
  unwatchLiveRuns?.()
  unwatchLiveState?.()
  unsubscribeLive?.()
  unwatchLiveRuns = subscribeLiveRuns(applyLiveRuns)
  unwatchLiveState = onLiveState(() => scheduleOfflinePoll())
  // The shell owns the one app-wide transport; the status bar only renders what it reports.
  live.value = liveState()
  unsubscribeLive = onLiveState((state) => {
    live.value = state
  })
}

onMounted(() => {
  boot()
  window.addEventListener('hashchange', onHashChange)
  window.addEventListener('popstate', onPopState)
  void uiStore.hydrate()
  void loadDocuments()
  void loadRouterCost()
  void loadProjects()
  connectLive()
  document.addEventListener('visibilitychange', onVisibilityChange)
  scheduleOfflinePoll()
  disposeDirtyGuard = installDirtyGuard(() => dirtyIds.value.length > 0)
  disposeOnlineTracking = startOnlineTracking()
})

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange)
  window.removeEventListener('popstate', onPopState)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  unwatchLiveRuns?.()
  unwatchLiveState?.()
  clearTimeout(runsRefreshTimer)
  clearTimeout(offlineTimer)
  unsubscribeLive?.()
  disposeDirtyGuard?.()
  disposeOnlineTracking?.()
  uiStore.dispose()
})
</script>

<template>
  <div
    data-testid="app-shell"
    class="flex h-screen flex-col overflow-hidden bg-gray-50 text-gray-900"
  >
    <HotkeyHost @command="onCommand" />

    <Toolbar
      :title="activeTitle"
      :target="toolbarTarget"
      :autosave="ui.editor.autosave"
      :projects="projects"
      :project="currentProject"
      :offline="isOffline"
      can-rebuild-search
      @run="onRun"
      @pause="onPause"
      @resume="onResume"
      @stop="onStop"
      @save="onSaveEditor"
      @select-autosave="onSelectAutosave"
      @select-project="onSelectProject"
      @search-select="onSearchSelect"
    />

    <div
      v-if="isOffline"
      data-testid="offline-banner"
      role="status"
      class="flex shrink-0 items-center gap-2 border-b border-amber-300 bg-amber-100 px-2 py-1 text-xs text-amber-900"
    >
      <span data-testid="offline-banner-text" class="min-w-0 flex-1 truncate">
        Offline — the server is unreachable. Showing the last known data<template
          v-if="staleLabel"
        >
          (updated {{ staleLabel }})</template
        >. Run, install and save are disabled until the connection returns.
      </span>
      <button
        type="button"
        data-testid="offline-retry"
        class="shrink-0 rounded border border-amber-400 bg-white px-2 py-0.5 font-medium hover:bg-amber-50"
        @click="onOfflineRetry"
      >
        Retry
      </button>
    </div>

    <TabStrip
      :tabs="tabs"
      :active-id="activeId"
      :run-states="runStates"
      :dirty-ids="dirtyIds"
      @activate="onTabActivate"
      @close="onTabClose"
      @reorder="onTabReorder"
      @menu-action="onTabMenu"
    />

    <div class="px-2 pt-2" data-testid="toast-row">
      <ToastRow
        :key="toast ?? ''"
        :message="toast"
        :severity="toastSeverity"
        @dismiss="toast = null"
      />
    </div>

    <div class="flex min-h-0 flex-1">
      <Sidebar
        :collapsed="ui.sidebar.collapsed"
        :panel="ui.sidebar.panel"
        :active-view="activeView"
        :active-route="activeRoute"
        :pipelines="pipelines"
        :runs="runs"
        :active-doc="activePipeline"
        :active-run="activeRunId"
        :script-runs="recentScripts"
        :explorer-expanded="ui.sidebar.explorer.expanded"
        :active-file="activeFilePath"
        @open-screen="onOpenScreen"
        @open-doc="(doc) => workspace.openTab(doc)"
        @select-panel="onSelectPanel"
        @update:explorer-expanded="onExplorerExpanded"
        @toggle="onToggleSidebar"
        @run-script="onRunScript"
        @open-script-run="onOpenScriptRun"
      />

      <div class="flex min-w-0 flex-1 flex-col">
        <WorkspaceHeader
          v-if="activeTab?.kind === 'doc' && activePipeline"
          :mode="ui.mode"
          :can-explain="activePipeline !== null"
          :editor="editorRef"
          :show-hints="showHints"
          @select-mode="onSelectMode"
          @explain="onExplain"
          @auto-layout="onAutoLayout"
          @toggle-hints="onToggleHints"
        />

        <div class="min-h-0 flex-1">
          <Splitpanes
            data-testid="workspace-panes"
            class="h-full w-full"
            :keyboard-step="2"
            @resized="onResized"
          >
            <Pane
              v-if="ui.mode !== 'flow' || !activePipeline"
              :size="rightDocumentTab ? 50 : ui.mode === 'split' && activePipeline ? ui.split : 100"
              :min-size="25"
            >
              <div data-testid="main-pane" class="h-full overflow-hidden">
                <KeepAlive :max="keepAliveMax">
                  <EditorPane
                    v-if="activePipeline"
                    ref="editorRef"
                    :key="activeTab?.id"
                    :declared="activePipeline"
                    :autosave="ui.editor.autosave"
                    :show-hints="showHints"
                    @dirty-change="(dirty) => onPipelineDirty(activePipeline, dirty)"
                    @toast="onEditorToast"
                    @run-pipeline="onEditorRunPipeline"
                    @run-step="onEditorRunStep"
                    @replay-step="onEditorReplayStep"
                    @explain-target="onEditorExplainTarget"
                  />
                </KeepAlive>
                <div v-if="!activePipeline" class="h-full overflow-auto p-4">
                  <div
                    v-if="missingRunId"
                    data-testid="run-not-found"
                    class="max-w-md space-y-2 rounded border border-gray-300 bg-white p-4"
                  >
                    <p class="text-sm font-medium text-gray-900">Run not found</p>
                    <p class="text-xs text-gray-600">
                      Run <code class="font-mono text-gray-800">{{ missingRunId }}</code> is not
                      registered in this project.
                    </p>
                    <button
                      type="button"
                      data-testid="run-not-found-back"
                      class="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
                      @click="onOpenScreen('runs')"
                    >
                      Back to Runs
                    </button>
                  </div>
                  <KeepAlive v-else :max="keepAliveMax">
                    <component
                      :is="activeComponent"
                      :key="activeTabKey"
                      ref="mainDocumentRef"
                      v-bind="activeProps"
                      @toast="onToast"
                      @open-pipeline="onOpenPipeline"
                      @open-run="onOpenRun"
                      @open-pipelines="onOpenPipelines"
                      @open-compare="onDocumentCompare"
                      @scroll="onDocumentScroll('left')"
                      @run-state="(state: string) => onTabRunState(activeRunTabId, state)"
                      @change="onSettingsChange"
                      @reset="onSettingsReset"
                    />
                  </KeepAlive>
                </div>
              </div>
            </Pane>
            <Pane
              v-if="ui.mode !== 'editor' && activePipeline"
              :size="ui.mode === 'split' ? 100 - ui.split : 100"
              :min-size="25"
            >
              <div data-testid="graph-pane-slot" class="h-full overflow-hidden">
                <GraphPane
                  v-if="activePipeline"
                  ref="graphRef"
                  :key="`graph:${activePipeline}`"
                  :declared="activePipeline"
                  @select-step="(loc) => editorRef?.revealLine(loc.line)"
                  :tool-run-id="lastToolRunId"
                  :tool-result="lastToolResult"
                  :tool-error="lastToolError"
                  @run-pipeline="onGraphRun"
                  @run-tool="onGraphToolRun"
                  @open-tool-run="onOpenToolRun"
                  @replay-pipeline="onGraphReplay"
                  @explain-target="onGraphExplainTarget"
                  @policy-change="onPolicyChange"
                  @toast="onToast"
                />
                <div v-else class="h-full overflow-auto p-4 text-sm text-gray-500">
                  Open a pipeline to see its step graph.
                </div>
              </div>
            </Pane>
            <Pane v-if="rightDocumentTab" :size="50" :min-size="25">
              <div
                data-testid="right-document-pane"
                class="flex h-full flex-col overflow-hidden border-l border-gray-300"
              >
                <div
                  data-testid="right-document-header"
                  class="flex h-7 shrink-0 items-center gap-2 border-b border-gray-300 bg-gray-50 px-3 text-[11px] text-gray-500"
                >
                  <span class="min-w-0 flex-1 truncate font-mono">
                    {{ rightDocumentTab.title }}
                  </span>
                  <button
                    type="button"
                    data-testid="workspace-sync-scroll"
                    :aria-pressed="documentSyncScroll"
                    class="shrink-0 rounded border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
                    @click="documentSyncScroll = !documentSyncScroll"
                  >
                    Sync scroll
                  </button>
                  <button
                    type="button"
                    data-testid="right-document-close"
                    aria-label="Close split pane"
                    class="shrink-0 rounded border border-gray-300 bg-white px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
                    @click="onCloseRightDocument"
                  >
                    Close
                  </button>
                </div>
                <div class="min-h-0 flex-1">
                  <component
                    :is="componentForTab(rightDocumentTab)"
                    :key="rightDocumentTab.id"
                    ref="rightDocumentRef"
                    v-bind="propsForTab(rightDocumentTab)"
                    @toast="onToast"
                    @open-compare="onDocumentCompare"
                    @scroll="onDocumentScroll('right')"
                    @run-state="(state: string) => onTabRunState(rightRunTabId, state)"
                  />
                </div>
              </div>
            </Pane>
          </Splitpanes>
        </div>

        <StatusBar
          :state="statusRun?.state"
          :run-id="statusRun?.id"
          :router-cost="routerCost"
          :live="live"
        />
      </div>
    </div>

    <component
      :is="ExplainPanel"
      v-if="explainOpen && ExplainPanel && activePipeline"
      :key="explainKey"
      :declared="activePipeline"
      :target="explainTarget"
      @close="onExplainClose"
    />

    <GraphRunDialog
      v-if="runDialogOpen && runDialogNode"
      :key="runDialogKey"
      :node="runDialogNode"
      :container="activePipeline"
      :result="runDialogResult"
      :error="runDialogError"
      :tool-run-id="runDialogToolRunId"
      v-model:open="runDialogOpen"
      @run="onRunDialogRun"
      @details="onRunDialogDetails"
      @toast="onToast"
    />

    <RunDrawer
      ref="runDrawerRef"
      @close="onRunDrawerClose"
      @open-details="onRunDrawerDetails"
    />

    <NotificationHost />
  </div>
</template>
