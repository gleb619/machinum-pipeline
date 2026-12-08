<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { PipelineInfo, RunInfo } from '../lib/api'
import { HOTKEYS } from '../lib/contract'
import type { ScriptRunRef } from '../lib/scripts-api'
import ScriptsView from '../views/ScriptsView.vue'
import { type TabRef, VIEW_TITLES, type ViewName, runTab } from '../workspace/routes'
import SidebarExplorer from './SidebarExplorer.vue'
import SidebarMcpPanel from './SidebarMcpPanel.vue'
import SidebarPipelinesTree from './SidebarPipelinesTree.vue'
import SidebarRegistryPanel from './SidebarRegistryPanel.vue'
import SidebarSkillPanel from './SidebarSkillPanel.vue'
import { SIDEBAR_REGISTRY_KINDS } from './registry-panels'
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
const DOC_ROW_CLASS =
  'flex h-6 w-full items-center border-l-2 pr-3 pl-[10px] text-left font-mono text-xs hover:bg-gray-100'
const DOC_ROW_ACTIVE = 'border-blue-400 bg-blue-50/70 font-medium text-blue-700'
const DOC_ROW_IDLE = 'border-transparent text-gray-700'

/** Compact state dot: keeps the run state visible without adding a second text line. */
const RUN_STATE_DOT: Readonly<Record<string, string>> = {
  running: 'bg-green-400',
  paused: 'bg-yellow-400',
  done: 'bg-blue-400',
  failed: 'bg-red-400',
}

function runDotClass(state: string): string {
  return RUN_STATE_DOT[state] ?? 'bg-gray-400'
}

/** Rail marker: owning screen of a doc tab wins, then the active view screen. */
const railActive = computed<ViewName | null>(
  () => props.activeRoute ?? props.activeView ?? (props.activeDoc ? 'pipelines' : null),
)

/**
 * The panel body always follows the rail's active screen (T467). The persisted `panel` is a boot
 * default only: it fills the body while the route has no screen (tool tabs, stale doc ids).
 */
const panelBody = computed<ViewName | null>(() => railActive.value ?? props.panel)

const emit = defineEmits<{
  /** `toolName` accompanies a Lab handoff so the full screen preselects that tool. */
  'open-screen': [name: ViewName, toolName?: string]
  'open-doc': [ref: TabRef]
  'select-panel': [name: ViewName]
  'update:explorerExpanded': [paths: string[]]
  toggle: [collapsed: boolean]
  /** Scripts panel asked for a run; the shell starts it (panels never call the run API). */
  'run-script': [payload: { name: string }]
  /** Scripts panel asked to open one script run document. */
  'open-script-run': [id: string]
}>()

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

const registryPanel = computed(() => {
  const name = panelBody.value
  if (!name) return null
  const kind = SIDEBAR_REGISTRY_KINDS[name]
  return kind ? { name, kind } : null
})

/**
 * Registry and Lab panels own their scroll: a fixed header keeps the search in place while the
 * list body scrolls. Other panels stay in the single outer scroller.
 */
const panelOwnsScroll = computed(
  () =>
    panelBody.value === 'pipelines' ||
    panelBody.value === 'runs' ||
    panelBody.value === 'explorer' ||
    panelBody.value === 'scripts' ||
    panelBody.value === 'lab' ||
    registryPanel.value !== null,
)

function forwardOpenScreen(name: ViewName, toolName?: string): void {
  if (toolName === undefined) emit('open-screen', name)
  else emit('open-screen', name, toolName)
}

const NARROW_QUERY = '(max-width: 767px)'

/** Below 768 px the sidebar is an overlay drawer, collapsed by default (§10.2). */
const narrow = ref(false)
const drawerOpen = ref(false)
let media: MediaQueryList | undefined

const collapsed = computed(() => (narrow.value ? !drawerOpen.value : props.collapsed))

/** Runs panel filter: local like the pipeline one, sticky across panel switches. */
const runFilter = ref('')

type RunSort = 'newest' | 'oldest' | 'state'

/** Round-robin order of the compact sort button in the Runs header. */
const RUN_SORT_CYCLE: readonly RunSort[] = ['newest', 'oldest', 'state']

const RUN_SORT_ICONS: Readonly<Record<RunSort, readonly string[]>> = {
  newest: ['M8 2v10', 'M4 8l4 4 4-4'],
  oldest: ['M8 14V4', 'M4 8l4-4 4 4'],
  state: ['M3 3h10', 'M5 7h6', 'M7 11h2'],
}

const runSort = ref<RunSort>('newest')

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

const DAY_MS = 86_400_000
const RUN_ID_DATE = /-(\d{8})(?:-|$)/

function runDate(run: RunInfo): Date | null {
  if (run.started) {
    const started = new Date(run.started)
    if (!Number.isNaN(started.getTime())) return started
  }
  const match = RUN_ID_DATE.exec(run.id)
  if (!match?.[1]) return null
  const year = Number(match[1].slice(0, 4))
  const month = Number(match[1].slice(4, 6))
  const day = Number(match[1].slice(6, 8))
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(year, month - 1, day)
  return Number.isNaN(date.getTime()) ? null : date
}

/** One effective timestamp for both sorting and date grouping. */
function runTimestamp(run: RunInfo): number | null {
  return runDate(run)?.getTime() ?? null
}

function dayStart(value: Date): number {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
}

const RUN_DATE_ORDER = ['Today', 'Yesterday', 'Last 7 days', 'Last 30 days', 'Earlier'] as const

type RunDateSection = (typeof RUN_DATE_ORDER)[number] | 'Unknown'

function runDateSection(run: RunInfo): RunDateSection {
  const date = runDate(run)
  if (!date) return 'Unknown'
  const days = Math.round((dayStart(new Date()) - dayStart(date)) / DAY_MS)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days <= 7) return 'Last 7 days'
  if (days <= 30) return 'Last 30 days'
  return 'Earlier'
}

/** Date buckets follow the time direction; undated runs stay in a trailing `Unknown` bucket. */
function runBucketOrder(): readonly RunDateSection[] {
  const dates = runSort.value === 'oldest' ? [...RUN_DATE_ORDER].reverse() : RUN_DATE_ORDER
  return [...dates, 'Unknown']
}

function compareRuns(a: RunInfo, b: RunInfo): number {
  if (runSort.value === 'state') {
    return a.state.localeCompare(b.state) || a.id.localeCompare(b.id)
  }
  const direction = runSort.value === 'newest' ? -1 : 1
  const timeA = runTimestamp(a)
  const timeB = runTimestamp(b)
  if (timeA !== null && timeB !== null && timeA !== timeB) {
    return timeA < timeB ? -direction : direction
  }
  return a.id.localeCompare(b.id) * direction
}

const sortedRuns = computed(() => {
  const buckets = new Map<RunDateSection, RunInfo[]>()
  for (const run of filteredRuns.value) {
    const label = runDateSection(run)
    const bucket = buckets.get(label)
    if (bucket) bucket.push(run)
    else buckets.set(label, [run])
  }
  const ordered: RunInfo[] = []
  for (const label of runBucketOrder()) {
    const bucket = buckets.get(label)
    if (bucket) ordered.push(...bucket.sort(compareRuns))
  }
  return ordered
})

const RUN_PAGE_SIZE = 50

/** The visible window belongs to one query/sort/family scope; any change starts a fresh page. */
const runScope = computed(() =>
  JSON.stringify([runFilter.value, runSort.value, familyActive.value, activeFamily.value]),
)

const runPage = ref({ scope: runScope.value, limit: RUN_PAGE_SIZE })

const visibleRunLimit = computed(() =>
  runPage.value.scope === runScope.value ? runPage.value.limit : RUN_PAGE_SIZE,
)

const visibleRuns = computed(() => sortedRuns.value.slice(0, visibleRunLimit.value))

const hiddenRunCount = computed(() =>
  Math.max(0, sortedRuns.value.length - visibleRuns.value.length),
)

function loadMoreRuns(): void {
  runPage.value = { scope: runScope.value, limit: visibleRunLimit.value + RUN_PAGE_SIZE }
}

interface RunSection {
  label: RunDateSection
  runs: RunInfo[]
}

const visibleRunSections = computed<RunSection[]>(() => {
  const sections: RunSection[] = []
  for (const run of visibleRuns.value) {
    const label = runDateSection(run)
    const last = sections.at(-1)
    if (last && last.label === label) last.runs.push(run)
    else sections.push({ label, runs: [run] })
  }
  return sections
})

const runCountLabel = computed(() => {
  const total = props.runs.length
  const shown = filteredRuns.value.length
  const noun = (count: number) => `run${count === 1 ? '' : 's'}`
  if (!runFilter.value.trim() && !familyActive.value) return `${total} ${noun(total)}`
  return `${shown} of ${total} ${noun(total)}`
})

const panelTitle = computed(() => (panelBody.value ? VIEW_TITLES[panelBody.value] : 'Documents'))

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
function onRailClick(name: ViewName): void {
  emit('open-screen', name)
  emit('select-panel', name)
  if (name === props.activeView) {
    emit('toggle', !props.collapsed)
    return
  }
  if (props.collapsed) emit('toggle', false)
}

function openRun(runId: string): void {
  const nextFamily = props.runs.find((run) => run.id === runId)?.family ?? null
  // Opening a run of another family scopes to it by default again; same-family clicks keep the
  // user's current cleared/active choice.
  if (nextFamily !== activeFamily.value) clearedFamily.value = null
  emit('open-doc', { ...runTab(runId), preview: true })
}

/** Chip click: clear the active family scope, or restore it when already cleared. */
function toggleRunFamily(): void {
  const family = activeFamily.value
  if (family === null) return
  clearedFamily.value = familyActive.value ? family : null
}

function clearRunFilter(): void {
  runFilter.value = ''
}

/** newest → oldest → state → newest. */
function cycleRunSort(): void {
  const index = RUN_SORT_CYCLE.indexOf(runSort.value)
  runSort.value = RUN_SORT_CYCLE[(index + 1) % RUN_SORT_CYCLE.length] ?? 'newest'
}

/** Enter in the runs filter opens the top rendered row; Escape clears the query. */
function onRunFilterEnter(): void {
  const first = visibleRuns.value[0]
  if (first) openRun(first.id)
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
})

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
      :class="panelOwnsScroll ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'"
    >
      <div class="shrink-0 px-3 py-2 text-xs font-medium uppercase tracking-wide text-gray-500">
        {{ panelTitle }}
      </div>

      <section
        v-if="panelBody === 'pipelines'"
        data-testid="sidebar-pipelines"
        class="flex min-h-0 flex-1 flex-col"
      >
        <SidebarPipelinesTree
          :pipelines="pipelines"
          :active-doc="activeDoc"
          :active-file="activeFile"
          @open-doc="(doc) => emit('open-doc', doc)"
        />
      </section>

      <section
        v-else-if="panelBody === 'explorer'"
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

        <ul data-testid="sidebar-runs-list" class="min-h-0 flex-1 overflow-y-auto">
          <template v-for="(section, index) in visibleRunSections" :key="`${section.label}-${index}`">
            <li
              data-testid="sidebar-runs-section"
              class="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-400"
            >
              {{ section.label }}
            </li>
            <li v-for="run in section.runs" :key="run.id">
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
          </template>
          <li v-if="runs.length === 0" class="px-3 py-1 text-xs text-gray-500">No runs yet.</li>
          <li
            v-else-if="filteredRuns.length === 0"
            data-testid="sidebar-runs-empty"
            class="px-3 py-1 text-xs text-gray-500"
          >
            No matching runs.
          </li>
        </ul>

        <div v-if="hiddenRunCount > 0" class="shrink-0 px-3 py-1.5">
          <button
            type="button"
            data-testid="sidebar-runs-load-more"
            class="w-full rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100"
            @click="loadMoreRuns"
          >
            Load more ({{ hiddenRunCount }} remaining)
          </button>
        </div>

        <div
          data-testid="sidebar-runs-count"
          class="flex h-6 shrink-0 items-center border-t border-gray-300 px-3 text-[11px] text-gray-500"
        >
          {{ runCountLabel }}
        </div>
      </section>

      <section
        v-else-if="panelBody === 'scripts'"
        data-testid="sidebar-scripts-panel"
        class="flex min-h-0 flex-1 flex-col px-3 py-2"
      >
        <ScriptsView
          :runs="props.scriptRuns ?? []"
          @run-script="(payload) => emit('run-script', payload)"
          @open-script-run="(id) => emit('open-script-run', id)"
        />
      </section>

      <SidebarRegistryPanel
        v-else-if="panelBody === 'lab'"
        kind="tools"
        test-id="sidebar-lab-panel"
        screen="lab"
        summary="Tool arena: try a tool with different inputs and settings."
        search-label="Find a tool"
        search-placeholder="Find a tool…"
        search-test-id="sidebar-lab-tool-search"
        list-test-id="sidebar-lab-tool-list"
        @open-screen="(name, toolName) => forwardOpenScreen(name, toolName)"
      />

      <SidebarRegistryPanel
        v-else-if="registryPanel"
        :key="registryPanel.kind"
        :kind="registryPanel.kind"
        :test-id="`sidebar-${registryPanel.name}-panel`"
        :screen="registryPanel.name"
        @open-screen="(name, toolName) => forwardOpenScreen(name, toolName)"
      />

      <SidebarSkillPanel
        v-else-if="panelBody === 'skill'"
        @open-screen="(name) => emit('open-screen', name)"
      />

      <SidebarMcpPanel
        v-else-if="panelBody === 'mcp'"
        @open-screen="(name) => emit('open-screen', name)"
      />

      <p v-else class="px-3 py-1 text-xs text-gray-500">No documents.</p>
    </div>
  </aside>
</template>
