<script setup lang="ts">
import { Pane, Splitpanes } from 'splitpanes'
import type { SplitpanesResizedPayload } from 'splitpanes'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Component } from 'vue'
import ToastRow from './components/ToastRow.vue'
import {
  type PipelineInfo,
  type RunInfo,
  fetchRouterCost,
  listPipelines,
  listRuns,
  pauseRun,
  resumeRun,
  startRun,
} from './lib/api'
import { ROUTER_TOKEN_KEY } from './lib/contract'
import { type UiMode, createUiSettingsStore } from './lib/ui-settings'
import EditorPane from './panes/EditorPane.vue'
import GraphPane from './panes/GraphPane.vue'
import type { EditorPaneHandle, GraphPaneHandle } from './panes/types'
import HotkeyHost from './shell/HotkeyHost.vue'
import PlaceholderPane from './shell/PlaceholderPane.vue'
import Sidebar from './shell/Sidebar.vue'
import StatusBar from './shell/StatusBar.vue'
import TabStrip from './shell/TabStrip.vue'
import Toolbar from './shell/Toolbar.vue'
import WorkspaceHeader from './shell/WorkspaceHeader.vue'
import type { CommandId } from './shell/keymap'
import type { ToolbarTarget } from './shell/types'
import PipelinesView from './views/PipelinesView.vue'
import RouterView from './views/RouterView.vue'
import RunsView from './views/RunsView.vue'
import WorkersView from './views/WorkersView.vue'
import { loadWorkspace, saveWorkspace } from './workspace/persist'
import {
  type TabRef,
  type ViewName,
  type WorkspaceState,
  defaultWorkspaceState,
  isKnownTab,
  parseHash,
  pipelineTab,
  resolveRoute,
  runTab,
  tabToHash,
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

/** §10.9 rule 6: at most 10 cached document tabs; the oldest clean background one goes first. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const KEEP_ALIVE_MAX = 10

const VIEW_COMPONENTS: Record<string, Component> = {
  'view:pipelines': PipelinesView,
  'view:runs': RunsView,
  'view:router': RouterView,
  'view:workers': WorkersView,
}

/** Rail screens that have no view yet: Settings ships in T308, the tab id is reserved for it. */
const VIEW_PLACEHOLDERS: Record<string, string> = {
  'view:settings': 'Settings view loads in T308.',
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

const workspace = useWorkspace({
  holder,
  history: browserHistory,
  onChange: (next) => {
    saveWorkspace(next)
  },
})

const tabs = computed(() => workspace.tabs)
const activeId = computed(() => workspace.activeId)
const activeTab = computed<TabRef | null>(
  () => tabs.value.find((tab) => tab.id === activeId.value) ?? tabs.value[0] ?? null,
)

const toast = ref<string | null>(null)

/**
 * One durable settings document for every shell preference: `mt.json -> settings.ui`, mirrored
 * to `localStorage` for an instant boot. `mode` replaces the old graph-visible boolean.
 */
const uiStore = createUiSettingsStore()
const ui = uiStore.settings

const pipelines = ref<PipelineInfo[]>([])
const runs = ref<RunInfo[]>([])
/** `undefined` while the collection is unknown: every id of that kind is accepted (§10.9). */
const pipelineIds = ref<string[] | undefined>(undefined)
const runIds = ref<string[] | undefined>(undefined)
const routerCost = ref<number | undefined>(undefined)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const activeComponent = computed<Component>(() => {
  const tab = activeTab.value
  if (!tab) return PipelinesView
  if (tab.kind === 'view') return VIEW_COMPONENTS[tab.id] ?? PlaceholderPane
  return PlaceholderPane
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const activeProps = computed<Record<string, unknown>>(() => {
  const tab = activeTab.value
  if (!tab) return {}
  if (tab.id.startsWith('pipeline:')) return { label: 'Editor pane loads in T267.' }
  if (tab.id.startsWith('run:')) return { label: 'Run detail loads in T309.' }
  const placeholder = VIEW_PLACEHOLDERS[tab.id]
  return placeholder ? { label: placeholder } : {}
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const activeTitle = computed(() => activeTab.value?.title ?? '')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const activeView = computed<ViewName | null>(() =>
  activeTab.value ? viewNameFromId(activeTab.value.id) : null,
)

/** `declared` of the active `pipeline:` tab; the editor and graph panes only exist for those. */
const activePipeline = computed<string | null>(() => {
  const id = activeTab.value?.id
  return id?.startsWith('pipeline:') ? id.slice('pipeline:'.length) : null
})

// biome-ignore lint/correctness/noUnusedVariables: used in the template event binding
const editorRef = ref<EditorPaneHandle | null>(null)
const graphRef = ref<GraphPaneHandle | null>(null)

const runStates = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const run of runs.value) map[run.id] = run.state
  return map
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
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
  return null
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onToast(message: string): void {
  toast.value = message
}

function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

async function onRun(): Promise<void> {
  const target = toolbarTarget.value
  if (target?.kind !== 'pipeline') return
  try {
    const { runId } = await startRun(target.ref)
    toast.value = `Run started: ${runId}`
    void loadDocuments()
  } catch (failure) {
    toast.value = `Run failed: ${errorText(failure)}`
  }
}

async function onPause(): Promise<void> {
  const target = toolbarTarget.value
  if (target?.kind !== 'run') return
  try {
    await pauseRun(target.ref)
    toast.value = `Run paused: ${target.ref}`
    void loadDocuments()
  } catch (failure) {
    toast.value = `Pause failed: ${errorText(failure)}`
  }
}

async function onResume(): Promise<void> {
  const target = toolbarTarget.value
  if (target?.kind !== 'run') return
  try {
    await resumeRun(target.ref)
    toast.value = `Run resumed: ${target.ref}`
    void loadDocuments()
  } catch (failure) {
    toast.value = `Resume failed: ${errorText(failure)}`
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
  if (tab) workspace.closeTab(tab.id)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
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
    default:
      // `stop` and `save` have no endpoint yet; their buttons stay disabled.
      break
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onOpenPipeline(declared: string): void {
  // §10.9 rule 4: a row click opens a preview tab; the next click replaces it.
  workspace.openTab({ ...pipelineTab(declared), preview: true })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onOpenRun(runId: string): void {
  workspace.openTab({ ...runTab(runId), preview: true })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onOpenPipelines(): void {
  workspace.openTab(viewTab('pipelines'))
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onOpenScreen(name: ViewName): void {
  workspace.openTab(viewTab(name))
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onTabActivate(id: string): void {
  workspace.activate(id)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onTabClose(id: string): void {
  workspace.closeTab(id)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onSelectPanel(name: ViewName): void {
  uiStore.set({ sidebar: { panel: name } })
}

function onToggleSidebar(collapsed: boolean): void {
  uiStore.set({ sidebar: { collapsed } })
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onResized(payload: SplitpanesResizedPayload): void {
  // A single pane at 100 % in editor/flow mode is not a user-chosen split.
  if (ui.mode !== 'split' || payload.panes.length < 2) return
  const size = payload.panes[0]?.size
  if (size === undefined) return
  uiStore.set({ split: size })
}

/** Load precedence: URL > `mt-workspace` restore > default (§10.9 "Deep links and restore"). */
function boot(): void {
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
    workspace.setState({ tabs: current.tabs, activeId: route.id })
    return
  }
  const tab: TabRef = { id: route.id, kind: route.kind, title: route.title }
  workspace.setState({ tabs: [...current.tabs, tab], activeId: route.id })
}

/** §10.9 rule 8: unknown ids (renamed pipeline, pruned run) are dropped. */
function pruneUnknown(): void {
  const known = { pipelines: pipelineIds.value, runs: runIds.value }
  const current = state.value
  const kept = current.tabs.filter((tab) => tab.kind === 'view' || isKnownTab(tab, known))
  if (kept.length === current.tabs.length) return
  const fallback = kept[0] ?? defaultWorkspaceState().tabs[0]
  if (!fallback) return
  const activeKept = kept.some((tab) => tab.id === current.activeId)
  const nextTabs = kept.length > 0 ? kept : [fallback]
  const nextActive = activeKept ? current.activeId : fallback.id
  workspace.setState({ tabs: nextTabs, activeId: nextActive })
  if (!activeKept) browserHistory.replace(tabToHash(fallback))
}

async function loadDocuments(): Promise<void> {
  const [pipeResult, runResult] = await Promise.allSettled([listPipelines(), listRuns()])
  if (pipeResult.status === 'fulfilled') {
    pipelines.value = pipeResult.value
    pipelineIds.value = pipeResult.value.map((pipe) => pipe.declared)
  }
  if (runResult.status === 'fulfilled' && runResult.value) {
    runs.value = runResult.value
    runIds.value = runResult.value.map((run) => run.id)
  }
  pruneUnknown()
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

onMounted(() => {
  boot()
  window.addEventListener('hashchange', onHashChange)
  void uiStore.hydrate()
  void loadDocuments()
  void loadRouterCost()
})

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange)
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
      @run="onRun"
      @pause="onPause"
      @resume="onResume"
      @auto-layout="onAutoLayout"
    />

    <TabStrip
      :tabs="tabs"
      :active-id="activeId"
      :run-states="runStates"
      @activate="onTabActivate"
      @close="onTabClose"
    />

    <div class="px-2 pt-2" data-testid="toast-row">
      <ToastRow :message="toast" @dismiss="toast = null" />
    </div>

    <div class="flex min-h-0 flex-1">
      <Sidebar
        :collapsed="ui.sidebar.collapsed"
        :panel="ui.sidebar.panel"
        :active-view="activeView"
        :pipelines="pipelines"
        :runs="runs"
        @open-screen="onOpenScreen"
        @open-doc="(doc) => workspace.openTab(doc)"
        @select-panel="onSelectPanel"
        @toggle="onToggleSidebar"
      />

      <div class="flex min-w-0 flex-1 flex-col">
        <WorkspaceHeader :mode="ui.mode" @select-mode="onSelectMode" />

        <div class="min-h-0 flex-1">
          <Splitpanes
            data-testid="workspace-panes"
            class="h-full w-full"
            :keyboard-step="2"
            @resized="onResized"
          >
            <Pane v-if="ui.mode !== 'flow'" :size="ui.mode === 'split' ? ui.split : 100" :min-size="25">
              <div data-testid="main-pane" class="h-full overflow-hidden">
                <EditorPane
                  v-if="activePipeline"
                  ref="editorRef"
                  :key="activeTab?.id"
                  :declared="activePipeline"
                  :active="true"
                />
                <div v-else class="h-full overflow-auto p-4">
                  <KeepAlive :max="KEEP_ALIVE_MAX">
                    <component
                      :is="activeComponent"
                      :key="activeTab?.id ?? 'view:pipelines'"
                      v-bind="activeProps"
                      @toast="onToast"
                      @open-pipeline="onOpenPipeline"
                      @open-run="onOpenRun"
                      @open-pipelines="onOpenPipelines"
                    />
                  </KeepAlive>
                </div>
              </div>
            </Pane>
            <Pane
              v-if="ui.mode !== 'editor'"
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
                />
                <div v-else class="h-full overflow-auto p-4 text-sm text-gray-500">
                  Open a pipeline to see its step graph.
                </div>
              </div>
            </Pane>
          </Splitpanes>
        </div>

        <StatusBar
          :state="statusRun?.state"
          :run-id="statusRun?.id"
          :router-cost="routerCost"
          :sse="false"
        />
      </div>
    </div>
  </div>
</template>
