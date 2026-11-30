<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'
import type { PipelineInfo, RunInfo } from '../lib/api'
import { HOTKEYS } from '../lib/contract'
import { windowedList } from '../lib/list-window'
import type { ScriptRunRef } from '../lib/scripts-api'
import ScriptsView from '../views/ScriptsView.vue'
import { REGISTRY_STUBS, type RegistryName } from '../views/registry-content'
import { type TabRef, VIEW_TITLES, type ViewName, pipelineTab, runTab } from '../workspace/routes'
import SidebarExplorer from './SidebarExplorer.vue'
import { viewIconPaths } from './view-icons'

/**
 * Studio sidebar (layout.md §10.2).
 *
 * A 48 px activity rail plus a 240 px document panel. The rail is navigation chrome, never a tab
 * of its own: every screen is also reachable by deep link and the TUI has no sidebar at all.
 */
const props = defineProps<{
  /** Rail only (48 px) vs rail + panel (288 px). */
  collapsed: boolean
  /** Boot default panel; only used while no route screen is active (e.g. a tool or stale doc tab). */
  panel: ViewName | null
  /** Screen of the active workspace tab when that tab is a plain view, else `null`. */
  activeView: ViewName | null
  /**
   * Screen that logically owns the active tab (a pipeline doc tab keeps Pipelines lit, a run tab
   * keeps Runs lit). Falls back to `activeView`, then to the active pipeline document.
   */
  activeRoute?: ViewName | null
  pipelines: PipelineInfo[]
  runs: RunInfo[]
  /** `declared` of the active pipeline tab; highlights its row in the Pipelines panel. */
  activeDoc?: string | null
  /** `id` of the active run tab; highlights and marks its row in the Runs panel. */
  activeRun?: string | null
  /** Recent `package.json` script runs shown in the Scripts panel (the shell owns the truth). */
  scriptRuns?: ScriptRunRef[]
  /** Explorer tree state (`ui.sidebar.explorer.expanded`), owned by the shell. */
  explorerExpanded?: string[]
  /** Path of the active `file:` tab, highlighted in the Explorer panel. */
  activeFile?: string | null
}>()

/**
 * Shared document-row contract: Pipelines and Runs rows must read as one list family, so both
 * use these exact tokens (24 px tall, 12 px mono, 2 px left accent) and differ only in content.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const DOC_ROW_CLASS =
  'flex h-6 w-full items-center border-l-2 pr-3 pl-[10px] text-left font-mono text-xs hover:bg-gray-100'
// biome-ignore lint/correctness/noUnusedVariables: used in template
const DOC_ROW_ACTIVE = 'border-blue-400 bg-blue-50/70 font-medium text-blue-700'
// biome-ignore lint/correctness/noUnusedVariables: used in template
const DOC_ROW_IDLE = 'border-transparent text-gray-700'

/** Compact state dot: keeps the run state visible without adding a second text line. */
const RUN_STATE_DOT: Readonly<Record<string, string>> = {
  running: 'bg-green-400',
  paused: 'bg-yellow-400',
  done: 'bg-blue-400',
  failed: 'bg-red-400',
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function runDotClass(state: string): string {
  return RUN_STATE_DOT[state] ?? 'bg-gray-400'
}

/** Rail marker: owning screen of a doc tab wins, then the active view screen. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const railActive = computed<ViewName | null>(
  () => props.activeRoute ?? props.activeView ?? (props.activeDoc ? 'pipelines' : null),
)

/**
 * The panel body always follows the rail's active screen (T467). The persisted `panel` is a boot
 * default only: it fills the body while the route has no screen (tool tabs, stale doc ids).
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const panelBody = computed<ViewName | null>(() => railActive.value ?? props.panel)

const emit = defineEmits<{
  'open-screen': [name: ViewName]
  'open-doc': [ref: TabRef]
  'select-panel': [name: ViewName]
  'update:explorerExpanded': [paths: string[]]
  toggle: [collapsed: boolean]
  /** Scripts panel asked for a run; the shell starts it (panels never call the run API). */
  'run-script': [payload: { name: string }]
  /** Scripts panel asked to open one script run document. */
  'open-script-run': [id: string]
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const RAIL_SCREENS: ViewName[] = [
  'explorer',
  'info',
  'pipelines',
  'runs',
  'scripts',
  'router',
  'workers',
  'lab',
  'tools',
  'waypoints',
  'filters',
  'annotations',
  'vault',
  'skill',
  'mcp',
]

/** Stable hooks for tests; only the info screen and the registry stubs carry ids. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const RAIL_TEST_IDS: Readonly<Partial<Record<ViewName, string>>> = {
  explorer: 'sidebar-explorer',
  info: 'sidebar-info',
  scripts: 'sidebar-scripts',
  lab: 'sidebar-lab',
  tools: 'sidebar-tools',
  waypoints: 'sidebar-waypoints',
  filters: 'sidebar-filters',
  annotations: 'sidebar-annotations',
  vault: 'sidebar-vault',
  skill: 'sidebar-skill',
  mcp: 'sidebar-mcp',
}

function isRegistry(value: ViewName): value is RegistryName {
  return Object.prototype.hasOwnProperty.call(REGISTRY_STUBS, value)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const registryPanel = computed(() => {
  const name = panelBody.value
  if (!name || !isRegistry(name)) return null
  return { name, stub: REGISTRY_STUBS[name] }
})

const NARROW_QUERY = '(max-width: 767px)'

/** Below 768 px the sidebar is an overlay drawer, collapsed by default (§10.2). */
const narrow = ref(false)
const drawerOpen = ref(false)
let media: MediaQueryList | undefined

const collapsed = computed(() => (narrow.value ? !drawerOpen.value : props.collapsed))

/** Local only: the sidebar owns its filter, App never sees it. Sticky across panel switches. */
const pipelineFilter = ref('')

const filteredPipelines = computed(() => {
  const query = pipelineFilter.value.trim().toLowerCase()
  if (!query) return props.pipelines
  return props.pipelines.filter((pipe) => {
    const declared = pipe.declared.toLowerCase()
    const base = declared.slice(declared.lastIndexOf('/') + 1)
    return declared.includes(query) || base.includes(query)
  })
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const pipelineCountLabel = computed(() => {
  const total = props.pipelines.length
  const shown = filteredPipelines.value.length
  const noun = (count: number) => `pipeline${count === 1 ? '' : 's'}`
  if (!pipelineFilter.value.trim()) return `${total} ${noun(total)}`
  return `${shown} of ${total} ${noun(total)}`
})

/** Runs panel filter: local like the pipeline one, sticky across panel switches. */
const runFilter = ref('')

type RunSort = 'newest' | 'oldest' | 'state'

/** Round-robin order of the compact sort button in the Runs header. */
const RUN_SORT_CYCLE: readonly RunSort[] = ['newest', 'oldest', 'state']

// biome-ignore lint/correctness/noUnusedVariables: used in template
const RUN_SORT_ICONS: Readonly<Record<RunSort, readonly string[]>> = {
  newest: ['M8 2v10', 'M4 8l4 4 4-4'],
  oldest: ['M8 14V4', 'M4 8l4-4 4 4'],
  state: ['M3 3h10', 'M5 7h6', 'M7 11h2'],
}

const runSort = ref<RunSort>('newest')

// biome-ignore lint/correctness/noUnusedVariables: used in template
const runSortLabel = computed(() => `Sort: ${runSort.value}`)

/**
 * Run family scope: every rerun of the same pipeline source text shares a CRC-32 family. While a
 * run carrying a family is active the list defaults to that family; the header chip clears it and
 * restoring is the same click again. No watcher: the scope is derived from props + `clearedFamily`.
 */
const clearedFamily = ref<string | null>(null)

const activeFamily = computed<string | null>(() => {
  const id = props.activeRun
  if (!id) return null
  return props.runs.find((run) => run.id === id)?.family ?? null
})

const familyActive = computed(
  () => activeFamily.value !== null && clearedFamily.value !== activeFamily.value,
)

const familyRuns = computed(() => {
  const family = activeFamily.value
  if (!familyActive.value || family === null) return props.runs
  return props.runs.filter((run) => run.family === family)
})

const filteredRuns = computed(() => {
  const query = runFilter.value.trim().toLowerCase()
  if (!query) return familyRuns.value
  return familyRuns.value.filter(
    (run) => run.id.toLowerCase().includes(query) || run.state.toLowerCase().includes(query),
  )
})

/** `started` when the API has it, else the id — both sortable as strings. */
function runOrderKey(run: RunInfo): [string, string] {
  return [run.started ?? '', run.id]
}

const sortedRuns = computed(() => {
  const rows = [...filteredRuns.value]
  if (runSort.value === 'state') {
    return rows.sort((a, b) => a.state.localeCompare(b.state) || a.id.localeCompare(b.id))
  }
  const direction = runSort.value === 'newest' ? -1 : 1
  return rows.sort((a, b) => {
    const [startA, idA] = runOrderKey(a)
    const [startB, idB] = runOrderKey(b)
    if (startA !== startB) return startA < startB ? -direction : direction
    return idA.localeCompare(idB) * direction
  })
})

/**
 * Both document lists are fixed-row (24 px), so they are windowed instead of rendering hundreds
 * of rows at once. jsdom and the first paint report no client height; the fallback keeps a
 * bounded page visible until `onMounted`/`onUpdated` measure the real container.
 */
const DOC_ROW_HEIGHT = 24
const LIST_OVERSCAN = 4
const FALLBACK_VIEWPORT_ROWS = 20

const pipelineListEl = ref<HTMLElement | null>(null)
const pipelineScrollTop = ref(0)
const pipelineViewport = ref(DOC_ROW_HEIGHT * FALLBACK_VIEWPORT_ROWS)
const runListEl = ref<HTMLElement | null>(null)
const runScrollTop = ref(0)
const runViewport = ref(DOC_ROW_HEIGHT * FALLBACK_VIEWPORT_ROWS)

function measuredViewport(el: HTMLElement | null): number {
  const height = el?.clientHeight ?? 0
  return height > 0 ? height : DOC_ROW_HEIGHT * FALLBACK_VIEWPORT_ROWS
}

function readScrollTop(event: Event): number {
  const el = event.currentTarget
  return el instanceof HTMLElement ? el.scrollTop : 0
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPipelineScroll(event: Event): void {
  pipelineScrollTop.value = readScrollTop(event)
  pipelineViewport.value = measuredViewport(pipelineListEl.value)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onRunScroll(event: Event): void {
  runScrollTop.value = readScrollTop(event)
  runViewport.value = measuredViewport(runListEl.value)
}

/** Measure after mount and after a panel switch; guarded so the refs do not loop renders. */
function syncViewports(): void {
  const pipelineHeight = measuredViewport(pipelineListEl.value)
  if (pipelineViewport.value !== pipelineHeight) pipelineViewport.value = pipelineHeight
  const runHeight = measuredViewport(runListEl.value)
  if (runViewport.value !== runHeight) runViewport.value = runHeight
}

const pipelineWindow = computed(() =>
  windowedList({
    total: filteredPipelines.value.length,
    scrollTop: pipelineScrollTop.value,
    viewport: pipelineViewport.value,
    rowHeight: DOC_ROW_HEIGHT,
    overscan: LIST_OVERSCAN,
  }),
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const visiblePipelines = computed(() =>
  filteredPipelines.value.slice(pipelineWindow.value.start, pipelineWindow.value.end),
)

const runWindow = computed(() =>
  windowedList({
    total: sortedRuns.value.length,
    scrollTop: runScrollTop.value,
    viewport: runViewport.value,
    rowHeight: DOC_ROW_HEIGHT,
    overscan: LIST_OVERSCAN,
  }),
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const visibleRuns = computed(() =>
  sortedRuns.value.slice(runWindow.value.start, runWindow.value.end),
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const pipelineListStyle = computed(() => ({
  paddingTop: `${pipelineWindow.value.topPad}px`,
  paddingBottom: `${pipelineWindow.value.bottomPad + 8}px`,
}))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const runListStyle = computed(() => ({
  paddingTop: `${runWindow.value.topPad}px`,
  paddingBottom: `${runWindow.value.bottomPad + 8}px`,
}))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const runCountLabel = computed(() => {
  const total = props.runs.length
  const shown = filteredRuns.value.length
  const noun = (count: number) => `run${count === 1 ? '' : 's'}`
  if (!runFilter.value.trim() && !familyActive.value) return `${total} ${noun(total)}`
  return `${shown} of ${total} ${noun(total)}`
})

/** Lab stub (T412): sample tool names only; the arena runner is not implemented yet. */
const LAB_TOOLS = [
  'word-counter',
  'heuristic-summary',
  'chapter-split',
  'markdown-tool',
  'ru-grammar',
] as const

const labFilter = ref('')

// biome-ignore lint/correctness/noUnusedVariables: used in template
const filteredLabTools = computed(() => {
  const query = labFilter.value.trim().toLowerCase()
  if (!query) return LAB_TOOLS
  return LAB_TOOLS.filter((tool) => tool.includes(query))
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const panelTitle = computed(() => (panelBody.value ? VIEW_TITLES[panelBody.value] : 'Documents'))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const asideClass = computed(() => {
  if (narrow.value) {
    return drawerOpen.value ? 'fixed inset-y-0 left-0 z-30 w-72 shadow-md' : 'hidden'
  }
  return collapsed.value ? 'w-12' : 'w-72'
})

function toggle(): void {
  if (narrow.value) drawerOpen.value = !drawerOpen.value
  else emit('toggle', !props.collapsed)
}

/**
 * §10.2: the active icon toggles the panel, another icon expands to its own panel.
 *
 * The selection is still emitted so the shell can persist it as the boot default; the visible body
 * follows the route (`panelBody`), not the persisted value.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onRailClick(name: ViewName): void {
  emit('open-screen', name)
  emit('select-panel', name)
  if (name === props.activeView) {
    emit('toggle', !props.collapsed)
    return
  }
  if (props.collapsed) emit('toggle', false)
}

function openPipeline(declared: string): void {
  emit('open-doc', { ...pipelineTab(declared), preview: true })
}

function openRun(runId: string): void {
  const nextFamily = props.runs.find((run) => run.id === runId)?.family ?? null
  // Opening a run of another family scopes to it by default again; same-family clicks keep the
  // user's current cleared/active choice.
  if (nextFamily !== activeFamily.value) clearedFamily.value = null
  emit('open-doc', { ...runTab(runId), preview: true })
}

/** Chip click: clear the active family scope, or restore it when already cleared. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleRunFamily(): void {
  const family = activeFamily.value
  if (family === null) return
  clearedFamily.value = familyActive.value ? family : null
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clearPipelineFilter(): void {
  pipelineFilter.value = ''
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clearRunFilter(): void {
  runFilter.value = ''
}

/** newest → oldest → state → newest. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function cycleRunSort(): void {
  const index = RUN_SORT_CYCLE.indexOf(runSort.value)
  runSort.value = RUN_SORT_CYCLE[(index + 1) % RUN_SORT_CYCLE.length] ?? 'newest'
}

/** Enter in the runs filter opens the first visible row; Escape clears the query. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onRunFilterEnter(): void {
  const first = filteredRuns.value[0]
  if (first) openRun(first.id)
}

/** Enter in the filter opens the first visible row; Escape clears the query. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onPipelineFilterEnter(): void {
  const first = filteredPipelines.value[0]
  if (first) openPipeline(first.declared)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

function onKeydown(event: KeyboardEvent): void {
  // Typing in the filter (or any field) must never fire global shell shortcuts such as Ctrl+B.
  if (isEditableTarget(event.target)) return
  if (event.key === 'Escape' && narrow.value && drawerOpen.value) {
    drawerOpen.value = false
    return
  }
  if (!event.ctrlKey || event.altKey || event.metaKey) return
  if (event.key.toLowerCase() !== 'b') return
  event.preventDefault()
  toggle()
}

function updateNarrow(): void {
  narrow.value = media?.matches ?? false
  if (!narrow.value) drawerOpen.value = false
}

onMounted(() => {
  try {
    media = window.matchMedia(NARROW_QUERY)
    updateNarrow()
    media.addEventListener('change', updateNarrow)
  } catch {
    media = undefined
  }
  window.addEventListener('keydown', onKeydown)
  syncViewports()
})

onUpdated(syncViewports)

onBeforeUnmount(() => {
  media?.removeEventListener('change', updateNarrow)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <button
    v-if="narrow && !drawerOpen"
    type="button"
    aria-controls="mt-sidebar-panel"
    :aria-expanded="false"
    aria-label="Open sidebar"
    title="Open sidebar (Ctrl+B)"
    class="fixed left-1 top-[72px] z-30 flex h-10 w-10 items-center justify-center rounded-md border border-gray-300 bg-gray-100 text-gray-600 shadow-md hover:text-gray-900"
    @click="drawerOpen = true"
  >
    <span aria-hidden="true">&#9776;</span>
  </button>

  <div
    v-if="narrow && drawerOpen"
    class="fixed inset-0 z-20 bg-gray-900/20"
    aria-hidden="true"
    @click="drawerOpen = false"
  />

  <aside
    data-testid="sidebar"
    class="flex h-full shrink-0 overflow-hidden border-r border-gray-300 bg-gray-50 transition-[width] duration-200 motion-reduce:transition-none"
    :class="asideClass"
  >
    <div
      data-testid="sidebar-rail"
      role="tablist"
      aria-orientation="vertical"
      aria-label="Screens"
      class="flex h-full w-12 shrink-0 flex-col items-center border-r border-gray-300 bg-gray-100"
    >
      <button
        type="button"
        aria-controls="mt-sidebar-panel"
        :aria-expanded="!collapsed"
        aria-label="Toggle sidebar panel"
        :title="`Toggle sidebar panel (${HOTKEYS.toggleSidebar})`"
        :data-tooltip="`Toggle sidebar panel (${HOTKEYS.toggleSidebar})`"
        data-tooltip-align="start"
        class="flex h-10 w-full items-center justify-center text-gray-600 hover:text-gray-900"
        @click="toggle"
      >
        <span aria-hidden="true">&#9776;</span>
      </button>

      <template v-for="screen in RAIL_SCREENS" :key="screen">
        <button
          type="button"
          role="tab"
          :aria-label="VIEW_TITLES[screen]"
          :aria-selected="screen === railActive"
          :data-testid="RAIL_TEST_IDS[screen]"
          :title="VIEW_TITLES[screen]"
          :data-tooltip="
            screen === 'pipelines'
              ? `${VIEW_TITLES[screen]} (${HOTKEYS.focusPipelineFilter})`
              : VIEW_TITLES[screen]
          "
          data-tooltip-align="start"
          class="flex h-10 w-full items-center justify-center border-l-2"
          :class="
            screen === railActive
              ? 'border-blue-400 bg-blue-50/60 font-medium text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          "
          @click="onRailClick(screen)"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-4 w-4"
          >
            <path v-for="d in viewIconPaths(screen)" :key="d" :d="d" />
          </svg>
        </button>
        <div
          v-if="screen === 'workers' || screen === 'annotations'"
          role="separator"
          class="my-1 h-px w-6 bg-gray-300"
        />
      </template>

      <div class="flex-1" />

      <button
        type="button"
        role="tab"
        :aria-label="VIEW_TITLES.settings"
        :aria-selected="railActive === 'settings'"
        :title="VIEW_TITLES.settings"
        :data-tooltip="VIEW_TITLES.settings"
        data-tooltip-align="start"
        class="flex h-10 w-full items-center justify-center border-l-2"
        :class="
          railActive === 'settings'
            ? 'border-blue-400 bg-blue-50/60 font-medium text-blue-600'
            : 'border-transparent text-gray-500 hover:text-gray-900'
        "
        @click="onRailClick('settings')"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-4 w-4"
        >
          <path v-for="d in viewIconPaths('settings')" :key="d" :d="d" />
        </svg>
      </button>
    </div>

    <div
      v-if="!collapsed"
      id="mt-sidebar-panel"
      data-testid="sidebar-panel"
      class="w-60 shrink-0 border-r border-gray-300 bg-gray-50"
      :class="
        panelBody === 'pipelines' || panelBody === 'runs' || panel === 'explorer' || panel === 'scripts'
          ? 'flex flex-col overflow-hidden'
          : 'overflow-y-auto'
      "
    >
      <div class="shrink-0 px-3 py-2 text-xs font-medium uppercase tracking-wide text-gray-500">
        {{ panelTitle }}
      </div>

      <section
        v-if="panelBody === 'pipelines'"
        data-testid="sidebar-pipelines"
        class="flex min-h-0 flex-1 flex-col"
      >
        <div class="shrink-0 border-b border-gray-300 px-3 py-2">
          <div class="relative">
            <input
              v-model="pipelineFilter"
              type="text"
              placeholder="Filter pipelines…"
              aria-label="Filter pipelines"
              data-testid="sidebar-pipelines-filter"
              class="h-7 w-full rounded border border-gray-300 bg-white px-2 pr-7 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
              @keydown.enter.prevent="onPipelineFilterEnter"
              @keydown.esc.stop.prevent="clearPipelineFilter"
            />
            <button
              v-if="pipelineFilter"
              type="button"
              aria-label="Clear filter"
              data-testid="sidebar-pipelines-clear"
              class="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              @click="clearPipelineFilter"
            >
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
        </div>

        <ul
          ref="pipelineListEl"
          data-testid="sidebar-pipelines-list"
          class="min-h-0 flex-1 overflow-y-auto"
          :style="pipelineListStyle"
          @scroll="onPipelineScroll"
        >
          <li v-for="pipe in visiblePipelines" :key="pipe.declared">
            <button
              type="button"
              :class="[
                DOC_ROW_CLASS,
                pipe.declared === props.activeDoc ? DOC_ROW_ACTIVE : DOC_ROW_IDLE,
              ]"
              :aria-current="pipe.declared === props.activeDoc ? 'page' : undefined"
              @click="openPipeline(pipe.declared)"
            >
              <span class="min-w-0 flex-1 truncate">{{ pipe.declared }}</span>
            </button>
          </li>
          <li v-if="pipelines.length === 0" class="px-3 py-1 text-xs text-gray-500">
            No pipelines registered.
          </li>
          <li
            v-else-if="filteredPipelines.length === 0"
            class="px-3 py-1 text-xs text-gray-500"
          >
            No matching pipelines.
          </li>
        </ul>

        <div
          data-testid="sidebar-pipelines-count"
          class="flex h-6 shrink-0 items-center border-t border-gray-300 px-3 text-[11px] text-gray-500"
        >
          {{ pipelineCountLabel }}
        </div>
      </section>

      <section
        v-else-if="panel === 'explorer'"
        data-testid="sidebar-explorer-panel"
        class="flex min-h-0 flex-1 flex-col"
      >
        <SidebarExplorer
          :expanded="explorerExpanded ?? []"
          :pipelines="pipelines"
          :active-file="activeFile"
          @open-doc="(doc) => emit('open-doc', doc)"
          @update:expanded="(paths) => emit('update:explorerExpanded', paths)"
        />
      </section>

      <section
        v-else-if="panelBody === 'info'"
        data-testid="sidebar-info-panel"
        class="space-y-2 px-3 py-2"
      >
        <p class="text-xs text-gray-500">Project overview from <code>mt info</code>.</p>
        <button
          type="button"
          data-testid="sidebar-info-open"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
          @click="emit('open-screen', 'info')"
        >
          Open Info
        </button>
      </section>

      <section
        v-else-if="panelBody === 'runs'"
        data-testid="sidebar-runs"
        class="flex min-h-0 flex-1 flex-col"
      >
        <div class="shrink-0 border-b border-gray-300 px-3 py-2">
          <div class="flex items-center gap-1">
            <div class="relative min-w-0 flex-1">
              <input
                v-model="runFilter"
                type="text"
                placeholder="Filter runs…"
                aria-label="Filter runs"
                data-testid="sidebar-runs-filter"
                class="h-7 w-full rounded border border-gray-300 bg-white px-2 pr-7 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
                @keydown.enter.prevent="onRunFilterEnter"
                @keydown.esc.stop.prevent="clearRunFilter"
              />
              <button
                v-if="runFilter"
                type="button"
                aria-label="Clear run filter"
                data-testid="sidebar-runs-clear"
                class="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                @click="clearRunFilter"
              >
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <button
              type="button"
              data-testid="sidebar-runs-sort"
              :data-sort="runSort"
              :title="runSortLabel"
              :aria-label="runSortLabel"
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded text-gray-500 hover:bg-gray-100 hover:text-gray-900"
              @click="cycleRunSort"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3.5 w-3.5"
              >
                <path v-for="d in RUN_SORT_ICONS[runSort]" :key="d" :d="d" />
              </svg>
            </button>
          </div>
          <button
            v-if="activeFamily"
            type="button"
            data-testid="sidebar-runs-family"
            :title="`Filter runs by family ${activeFamily} — reruns of the same pipeline text`"
            :aria-pressed="familyActive ? 'true' : 'false'"
            class="mt-1.5 h-5 rounded border px-1.5 font-mono text-[11px] leading-none"
            :class="
              familyActive
                ? 'border-blue-300 bg-blue-50 text-blue-700'
                : 'border-gray-200 bg-white text-gray-400'
            "
            @click="toggleRunFamily"
          >
            {{ activeFamily }}
          </button>
        </div>

        <ul
          ref="runListEl"
          data-testid="sidebar-runs-list"
          class="min-h-0 flex-1 overflow-y-auto"
          :style="runListStyle"
          @scroll="onRunScroll"
        >
          <li v-for="run in visibleRuns" :key="run.id">
            <button
              type="button"
              :class="[
                DOC_ROW_CLASS,
                run.id === props.activeRun ? DOC_ROW_ACTIVE : DOC_ROW_IDLE,
              ]"
              :aria-current="run.id === props.activeRun ? 'page' : undefined"
              :title="`${run.id} · ${run.state}`"
              :data-testid="`sidebar-run-${run.id}`"
              @click="openRun(run.id)"
            >
              <span
                aria-hidden="true"
                class="mr-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                :class="runDotClass(run.state)"
              ></span>
              <span class="min-w-0 flex-1 truncate">{{ run.id }}</span>
            </button>
          </li>
          <li v-if="runs.length === 0" class="px-3 py-1 text-xs text-gray-500">No runs yet.</li>
          <li
            v-else-if="filteredRuns.length === 0"
            data-testid="sidebar-runs-empty"
            class="px-3 py-1 text-xs text-gray-500"
          >
            No matching runs.
          </li>
        </ul>

        <div
          data-testid="sidebar-runs-count"
          class="flex h-6 shrink-0 items-center border-t border-gray-300 px-3 text-[11px] text-gray-500"
        >
          {{ runCountLabel }}
        </div>
      </section>

      <section
        v-else-if="panel === 'scripts'"
        data-testid="sidebar-scripts-panel"
        class="flex min-h-0 flex-1 flex-col px-3 py-2"
      >
        <ScriptsView
          :runs="props.scriptRuns ?? []"
          @run-script="(payload) => emit('run-script', payload)"
          @open-script-run="(id) => emit('open-script-run', id)"
        />
      </section>

      <section
        v-else-if="panelBody === 'lab'"
        data-testid="sidebar-lab-panel"
        class="space-y-2 px-3 py-2"
      >
        <p class="text-xs text-gray-500">
          Tool arena: try a tool with different inputs and settings.
        </p>
        <input
          v-model="labFilter"
          type="search"
          placeholder="Find a tool…"
          aria-label="Find a tool"
          data-testid="lab-tool-search"
          class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
        <ul data-testid="lab-tool-list" class="space-y-0.5">
          <li v-for="tool in filteredLabTools" :key="tool" class="truncate font-mono text-[11px] text-gray-700">
            {{ tool }}
          </li>
          <li v-if="filteredLabTools.length === 0" class="text-[11px] text-gray-500">
            No matching tools.
          </li>
        </ul>
        <p data-testid="lab-stub" class="text-[11px] text-gray-400">
          Runs, inputs and settings arrive with the arena runner (T412).
        </p>
      </section>

      <section
        v-else-if="panelBody === 'waypoints'"
        data-testid="sidebar-waypoints-panel"
        class="space-y-2 px-3 py-2"
      >
        <p class="text-xs text-gray-500">
          Every URI scheme registered by @mt/waypoint: lifestyle, source/target capability, example
          and docs.
        </p>
        <button
          type="button"
          data-testid="sidebar-waypoints-open"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
          @click="emit('open-screen', 'waypoints')"
        >
          Open {{ VIEW_TITLES.waypoints }}
        </button>
      </section>

      <section
        v-else-if="registryPanel"
        :data-testid="`sidebar-${registryPanel.name}-panel`"
        class="space-y-2 px-3 py-2"
      >
        <p class="text-xs text-gray-500">{{ registryPanel.stub.summary }}</p>
        <ul class="list-disc space-y-0.5 pl-4 text-[11px] text-gray-500">
          <li v-for="bullet in registryPanel.stub.bullets" :key="bullet">{{ bullet }}</li>
        </ul>
        <p class="text-[11px] text-gray-400">
          {{
            registryPanel.stub.live
              ? `Live on the ${VIEW_TITLES[registryPanel.name]} screen`
              : `Tracked as ${registryPanel.stub.taskId}`
          }}
        </p>
        <button
          type="button"
          :data-testid="`sidebar-${registryPanel.name}-open`"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
          @click="emit('open-screen', registryPanel.name)"
        >
          Open {{ VIEW_TITLES[registryPanel.name] }}
        </button>
      </section>

      <p v-else class="px-3 py-1 text-xs text-gray-500">No documents.</p>
    </div>
  </aside>
</template>
