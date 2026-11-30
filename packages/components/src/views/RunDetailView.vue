<script setup lang="ts">
import {
  type Ref,
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  onUpdated,
  ref,
  watch,
} from 'vue'
import DrawerSizeToggle from '../components/DrawerSizeToggle.vue'
import ValueViewModes from '../components/ValueViewModes.vue'
import { pauseRun, resumeRun, stopRun } from '../lib/api'
import {
  type DebugExchange,
  type InspectDocument,
  type RunStepTrace,
  fetchInspect,
} from '../lib/chrome-api'
import { BUTTONS, HOTKEYS, stateColor, stateLabel } from '../lib/contract'
import { useDrawerSize } from '../lib/drawer-size'
import { type ListWindow, windowedList } from '../lib/list-window'
import {
  type RunNodeState,
  type RunStepTiming,
  checkpointSummary,
  debugSides,
  filterLogLines,
  flattenCheckpoint,
  formatElapsed,
  formatMillis,
  formatStepDuration,
  isReachedState,
  logFileContents,
  logFileNames,
  mergedLogText,
  runStateMap,
  stepTimings,
  traceRowFor,
  traceStepRows,
} from '../lib/run-detail'
import type { RunEventLine } from '../lib/run-events'
import { trimEventLines } from '../lib/run-events'
import { type LiveRun, subscribeLiveRuns } from '../lib/transport/live-runs'
import { useUiSettingsStore } from '../lib/ui-settings-context'
import { ICONS } from '../shell/icons'
import { pipelineTab, tabToHash } from '../workspace/routes'
import RunEventLog from './RunEventLog.vue'
import RunFlowPane from './RunFlowPane.vue'
import RunInspectDrawer from './RunInspectDrawer.vue'
import RunItemInspector from './RunItemInspector.vue'

/**
 * Run detail tab — same two-pane language as the pipeline workspace.
 *
 * Info side: state/timings, checkpoint tree, aggregated logs, dead letters and the replay
 * before/after snapshot. Flow side: the pipeline graph with a runtime overlay. `Inspect` opens the
 * agent-readable runtime "explain" drawer. `Events` is the layout.md §10.10 arrangement: steps on
 * the left, the live `events.jsonl` log on the right, the item inspector along the bottom.
 */
const props = defineProps<{ runId: string }>()

const emit = defineEmits<{
  /** Open the run's pipeline in the studio editor (same target the info grid link uses). */
  'open-pipeline': [declared: string]
  /** Header action result; the shell owns the toast/notification surface. */
  toast: [message: string]
  /**
   * Run state as this tab's own stream reports it (§10.10: the tab badge follows the tab's stream,
   * not only the shared runs list).
   */
  'run-state': [state: string]
}>()

type RunMode = 'info' | 'split' | 'flow' | 'events'
type RefreshMode = 'manual' | '5s' | '10s' | '30s' | '60s'

/** Refresh cadence choices: `manual` never polls; the rest reload the inspect document. */
const REFRESH_OPTIONS: ReadonlyArray<{ value: RefreshMode; label: string; ms: number | null }> = [
  { value: 'manual', label: 'Manual', ms: null },
  { value: '5s', label: '5s', ms: 5_000 },
  { value: '10s', label: '10s', ms: 10_000 },
  { value: '30s', label: '30s', ms: 30_000 },
  { value: '60s', label: '60s', ms: 60_000 },
]

const doc = ref<InspectDocument | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const copyMessage = ref('')
const inspectOpen = ref(false)
const checkpointOpen = ref(false)
const logsOpen = ref(false)
const infoOpen = ref(false)
const refreshMenuOpen = ref(false)
/** Step-details drawer width mode (`sm` / `md` / `xl`), persisted per drawer kind. */
const {
  size: stepDrawerSize,
  widthClass: stepDrawerWidth,
  setSize: setStepDrawerSize,
} = useDrawerSize('run-detail', 'md')
const refreshMode = ref<RefreshMode>('manual')
const refreshGroup = ref<HTMLElement | null>(null)
const logFilter = ref('')
const logsAll = ref(true)
const stepOpen = ref(false)
const selectedStepId = ref<string | null>(null)
const mode = ref<RunMode>('info')
const modePinned = ref(false)
const focusStepId = ref<string | null>(null)
const now = ref(Date.now())
/**
 * Rows streamed by the events pane, shared with the item inspector so the tab keeps exactly one
 * SSE subscription (§10.10 "Data").
 */
const eventLines = ref<RunEventLine[]>([])
/** stepId → state, patched in place by `step-done`/`failed` events; never reorders the rows. */
const stepPatches = ref<Record<string, string>>({})
/** Run state as this tab's stream reported it; fresher than the inspect snapshot. */
const streamState = ref<string | null>(null)
const actionPending = ref(false)
let loadSeq = 0
let copyTimer: ReturnType<typeof setTimeout> | undefined
let tick: ReturnType<typeof setInterval> | undefined
let refreshTimer: ReturnType<typeof setInterval> | undefined
let unwatchLive: (() => void) | undefined
/** Last `rev` this view reloaded for; snapshots with the same rev change nothing. */
let liveRev: string | null = null

/**
 * Durable settings: `settings.ui.memory.pauseBackground` decides whether a kept-alive but hidden
 * tab tears its timers/SSE down (default) or keeps refreshing in the background.
 */
const uiSettings = useUiSettingsStore()
const pauseBackground = computed(() => uiSettings?.settings.memory.pauseBackground ?? true)
/** True only when this instance actually paused, so activation never re-arms a live timer. */
let backgroundPaused = false

// biome-ignore lint/correctness/noUnusedVariables: used in template
const checkpoint = computed(() => flattenCheckpoint(doc.value?.checkpoint))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const checkpointStats = computed(() => checkpointSummary(doc.value?.checkpoint))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const timings = computed(() => stepTimings(doc.value))
/**
 * Steps grid rows: the checkpoint pre-order (root + nested depths stay visible) enriched with the
 * run trace, the only source that carries per-step durations when the checkpoint tree was written
 * without timing fields. Steps the trace never recorded keep the checkpoint row, so they still
 * render `—` instead of disappearing.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepGrid = computed<RunStepTiming[]>(() =>
  timings.value.map((timing) => {
    const row = traceRowFor(doc.value, timing.stepId)
    const patched = stepPatches.value[timing.stepId]
    const base: RunStepTiming = row
      ? {
          ...timing,
          ...(row.durationMs === undefined ? {} : { durationMs: row.durationMs }),
          ...(timing.startedAt === undefined && row.startedAt ? { startedAt: row.startedAt } : {}),
          ...(timing.finishedAt === undefined && row.endedAt ? { finishedAt: row.endedAt } : {}),
        }
      : timing
    return patched && patched !== base.state ? { ...base, state: patched } : base
  }),
)
/**
 * Step id → kind (`type` from the runtime trace). §10.10 prints it on every timeline row; a step the
 * trace never recorded has no kind and renders `—`.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepKinds = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const row of doc.value?.trace ?? []) map[row.stepId] = row.type
  return map
})
/**
 * Step id → compact duration, reusing the steps-grid rows (checkpoint pre-order enriched from
 * the trace). Every step list prints the same value on its right edge.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepDurations = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const step of stepGrid.value) map[step.stepId] = formatStepDuration(step)
  return map
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const runStates = computed<Record<string, RunNodeState>>(() => runStateMap(doc.value))
const hasFlow = computed(() => Boolean(doc.value?.pipelineFile))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const pipelineHref = computed(() => {
  const file = doc.value?.pipelineFile
  return file ? tabToHash(pipelineTab(file)) : null
})

const debug = computed(() => doc.value?.debug ?? null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const sides = computed(() => (debug.value ? debugSides(debug.value) : {}))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const debugDuration = computed(() =>
  debug.value?.durationMs === undefined ? '—' : formatMillis(debug.value.durationMs),
)

/**
 * Object shape newer backends write into `debug.step`; older snapshots store a plain string.
 * Typed as unknown fields because the shared `DebugSnapshot` type still declares `step?: string`
 * and must stay backwards compatible.
 */
interface DebugStepRef {
  stepId?: unknown
  name?: unknown
  index?: unknown
  type?: unknown
}

function nonEmptyString(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : ''
}

/**
 * Human label for `debug.step`: legacy snapshots store a string, newer ones an object
 * `{ stepId, name, index, type }`. Rendering the object directly printed `[object Object]`.
 *
 * `name ?? stepId` is the label; the step index (`#n`) and type follow as a secondary suffix.
 */
function debugStepLabel(step: unknown): string {
  if (typeof step === 'string') return step
  if (step === null || typeof step !== 'object') return ''
  const ref = step as DebugStepRef
  const label = nonEmptyString(ref.name) || nonEmptyString(ref.stepId)
  const suffix: string[] = []
  if (typeof ref.index === 'number' && Number.isFinite(ref.index)) suffix.push(`#${ref.index}`)
  if (nonEmptyString(ref.type).length > 0) suffix.push(String(ref.type))
  if (label.length === 0) return suffix.join(' · ')
  return suffix.length > 0 ? `${label} (${suffix.join(' · ')})` : label
}

/** Full replay-snapshot context line; the block wraps instead of truncating. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const debugStepText = computed(() => {
  const snapshot = debug.value
  if (!snapshot) return ''
  const parts = [`${snapshot.pipelineId} · step ${snapshot.stepIndex}`]
  const step = debugStepLabel(snapshot.step)
  if (step.length > 0) parts.push(step)
  parts.push(debugDuration.value)
  return parts.join(' · ')
})

const filteredLog = computed(() => filterLogLines(doc.value?.logTail ?? [], logFilter.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const logContents = computed(() => logFileContents(doc.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const mergedLog = computed(() => mergedLogText(doc.value, logFilter.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const mergedLogEmpty = computed(
  () => mergedLog.value.trim().length === 0 && logContents.value.length > 0,
)

/**
 * Log virtualization (memory plan §3.5): a long run tail is thousands of lines and rendering it
 * as one `<pre>` string costs a huge text node plus one layout pass over the whole tail. Both log
 * views render a fixed 16 px row window instead, with a bounded first-200-line fallback while the
 * container has no measured height (jsdom, first paint).
 */
const LOG_ROW_HEIGHT = 16
const LOG_OVERSCAN = 8
const LOG_FALLBACK_ROWS = 200

interface LogWindowState {
  viewport: Ref<number>
  scrollTop: Ref<number>
  element: Ref<HTMLElement | null>
  measure: () => void
}

/** Measured scroll state for one virtualized log container. */
function createLogWindowState(): LogWindowState {
  const viewport = ref(0)
  const scrollTop = ref(0)
  const element = ref<HTMLElement | null>(null)
  function measure(): void {
    const node = element.value
    if (!node) return
    viewport.value = node.clientHeight
    scrollTop.value = node.scrollTop
  }
  return { viewport, scrollTop, element, measure }
}

const {
  viewport: mergedLogViewport,
  scrollTop: mergedLogScrollTop,
  element: mergedLogElement,
  measure: measureMergedLog,
} = createLogWindowState()
const {
  viewport: fileLogViewport,
  scrollTop: fileLogScrollTop,
  element: fileLogElement,
  measure: measureFileLog,
} = createLogWindowState()

/**
 * Visible row slice for one log container. Unmeasured (clientHeight 0) means jsdom or the first
 * paint, where we render a bounded prefix instead of the whole tail.
 */
function logWindow(viewport: number, scrollTop: number, total: number): ListWindow {
  if (viewport <= 0) {
    return { start: 0, end: Math.min(total, LOG_FALLBACK_ROWS), topPad: 0, bottomPad: 0 }
  }
  return windowedList({
    total,
    scrollTop,
    viewport,
    rowHeight: LOG_ROW_HEIGHT,
    overscan: LOG_OVERSCAN,
  })
}

const mergedLogLines = computed(() =>
  mergedLog.value.length > 0 ? mergedLog.value.split('\n') : [],
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const mergedLogSlice = computed(() => {
  const window = logWindow(
    mergedLogViewport.value,
    mergedLogScrollTop.value,
    mergedLogLines.value.length,
  )
  return {
    window,
    text: mergedLogLines.value.slice(window.start, window.end).join('\n'),
  }
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const fileLogSlice = computed(() => {
  const window = logWindow(fileLogViewport.value, fileLogScrollTop.value, filteredLog.value.length)
  return {
    window,
    text: filteredLog.value.slice(window.start, window.end).join('\n'),
  }
})

/** Collapsed-header summary: total log lines, file count and the active filter. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const logSummary = computed(() => {
  const files = logFiles.value.length
  // `mergedLogText` joins files with `---` dividers; they are not log lines.
  const contentLines = mergedLogLines.value.filter((line) => line !== '---').length
  // Bodies are not always inlined; fall back to the per-file line counts the API reports.
  const metaLines = (doc.value?.logFiles ?? []).reduce((sum, file) => {
    if (typeof file === 'string') return sum
    return Number.isFinite(file.lines) ? sum + file.lines : sum
  }, 0)
  const filter = logFilter.value.trim()
  const lines = contentLines > 0 || filter.length > 0 ? contentLines : metaLines
  const parts = [
    `${lines} ${lines === 1 ? 'line' : 'lines'}`,
    `${files} ${files === 1 ? 'file' : 'files'}`,
  ]
  if (filter.length > 0) parts.push(`filter: ${filter}`)
  return parts.join(' · ')
})

function measureLogWindows(): void {
  measureMergedLog()
  measureFileLog()
}

/** Trace rows used when the checkpoint tree only carries its root (older runs). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const traceRows = computed(() => traceStepRows(doc.value))
/**
 * Engine step id → graph index: the flow graph names nodes `<pipeline>#<index>` while the run
 * states are engine ids (`source-source-1`); the pane bridges them through this list.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepIndexRefs = computed(() =>
  (doc.value?.trace ?? []).map((row) => ({ id: row.stepId, index: row.index })),
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const usesTraceSteps = computed(() => checkpoint.value.length <= 1 && traceRows.value.length > 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepSummary = computed(() => {
  if (!usesTraceSteps.value) return checkpointStats.value
  const rows = traceRows.value
  return {
    total: rows.length,
    done: rows.filter((row) => row.state === 'done').length,
    failed: rows.filter((row) => row.state === 'failed').length,
  }
})
/** Run (or process export) the step belongs to — the panel's context line. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepRunName = computed(() => doc.value?.pipelineName ?? doc.value?.pipelineId ?? '—')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepTimingLabel = computed(() => {
  const row = stepTrace.value
  if (!row) return '—'
  const started = row.startedAt ? row.startedAt.slice(11, 19) : null
  const ended = row.endedAt ? row.endedAt.slice(11, 19) : null
  const span = started ? `${started}${ended ? ` → ${ended}` : ''}` : ''
  const duration = row.durationMs === undefined ? null : formatMillis(row.durationMs)
  if (span && duration) return `${span} (${duration})`
  return span || duration || '—'
})
const stepTrace = computed<RunStepTrace | null>(() => {
  const stepId = selectedStepId.value
  return stepId ? (traceRowFor(doc.value, stepId) ?? null) : null
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepSides = computed<{ before?: DebugExchange; after?: DebugExchange }>(() => {
  const row = stepTrace.value
  if (!row) return {}
  const dbg = debug.value
  const matchesDebug =
    dbg !== null &&
    ((dbg.stepIndex > 0 && dbg.stepIndex === row.index) ||
      (dbg.stepIndex > 0 && dbg.stepIndex === stepSuffix(row.stepId)) ||
      (dbg.step !== undefined && dbg.step === row.name))
  return {
    ...((row.before ?? (matchesDebug ? sides.value.before : undefined))
      ? { before: (row.before ?? sides.value.before) as DebugExchange }
      : {}),
    ...((row.after ?? (matchesDebug ? sides.value.after : undefined))
      ? { after: (row.after ?? sides.value.after) as DebugExchange }
      : {}),
  }
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const logEmpty = computed(
  () => (doc.value?.logTail.length ?? 0) > 0 && filteredLog.value.length === 0,
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const logFiles = computed(() => logFileNames(doc.value))

/**
 * Pipeline name chip: unnamed pipelines export as `default`, which is noise in a header. The id
 * already shows in the flow, so skip the chip entirely in that case.
 */
/**
 * State for the §5 badge and the header actions: this tab's own stream wins over the inspect
 * snapshot, which is only as fresh as the last load.
 */
const runState = computed(() => streamState.value ?? doc.value?.state ?? '')
const liveRun = computed(() => runState.value === 'running' || runState.value === 'pending')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canPause = computed(() => liveRun.value)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canResume = computed(() => runState.value === 'paused')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canStop = computed(() => liveRun.value || runState.value === 'paused')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const pipelineLabel = computed(() => {
  const name = doc.value?.pipelineName
  return name && name !== 'default' ? name : null
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const startedCompact = computed(() => {
  const started = doc.value?.startedAt
  return started ? started.slice(0, 16).replace('T', ' ') : null
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const duration = computed(() => {
  const current = doc.value
  if (!current?.startedAt) return '—'
  const end = liveRun.value || !current.updatedAt ? now.value : Date.parse(current.updatedAt)
  return formatElapsed(current.startedAt, Number.isFinite(end) ? end : now.value)
})
// biome-ignore lint/correctness/noUnusedVariables: used in template
const durationTitle = computed(() => {
  const current = doc.value
  if (!current?.startedAt) return ''
  return `${current.startedAt} → ${current.updatedAt ?? 'now'}`
})

const STEP_DOTS: Readonly<Record<string, string>> = {
  done: 'bg-green-500',
  running: 'bg-blue-500 animate-pulse',
  failed: 'bg-red-500',
  paused: 'bg-amber-500',
  pending: 'bg-gray-300',
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function stepDot(state: string): string {
  return STEP_DOTS[state] ?? 'bg-gray-300'
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function setMode(next: RunMode): void {
  // Only the flow-backed modes need `pipelineFile`; §10.10's events layout works without it.
  if (next !== 'info' && next !== 'events' && !hasFlow.value) return
  mode.value = next
  modePinned.value = true
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function focusStep(stepId: string): void {
  focusStepId.value = focusStepId.value === stepId ? null : stepId
}

function stepSuffix(stepId: string): number {
  const match = /#(\d+)$/.exec(stepId)
  return match ? Number(match[1]) : 0
}

/** Info-pane step selection: highlight the flow node and open the per-step inspector. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function selectStep(stepId: string): void {
  focusStepId.value = stepId
  openStep(stepId)
}

function openStep(stepId: string): void {
  selectedStepId.value = stepId
  stepOpen.value = true
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function closeStep(): void {
  stepOpen.value = false
}

/** Flow node click: highlight the node only; the details panel's button opens the inspector. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onFlowSelect(payload: { nodeId: string }): void {
  focusStepId.value = payload.nodeId
}

/** Details button in the flow panel: exactly a timing-row click (focus + step inspector). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onFlowDetails(payload: { stepId: string }): void {
  selectStep(payload.stepId)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleLogsAll(): void {
  logsAll.value = !logsAll.value
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function useLogFile(file: string): void {
  logFilter.value = logFilter.value === file ? '' : file
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function logFileActive(file: string): boolean {
  return logFilter.value.trim() === file
}

/** Drop the polling interval; called whenever the selection or run changes. */
function stopRefresh(): void {
  if (refreshTimer !== undefined) {
    clearInterval(refreshTimer)
    refreshTimer = undefined
  }
}

/** Arm the poll timer for the current cadence; `manual` leaves no timer behind. */
function armRefresh(): void {
  stopRefresh()
  const option = REFRESH_OPTIONS.find((entry) => entry.value === refreshMode.value)
  if (option?.ms) {
    refreshTimer = setInterval(() => {
      void load(true)
    }, option.ms)
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
/** Apply a refresh cadence; `manual` (and deactivation/unmount) leaves no timer behind. */
function chooseRefresh(mode: RefreshMode): void {
  refreshMode.value = mode
  refreshMenuOpen.value = false
  armRefresh()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
/** Menu row "Refresh now": one fetch without changing the cadence. */
function refreshNow(): void {
  refreshMenuOpen.value = false
  void load()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
/** Header pipeline button: open the editor tab in-app (no document reload). */
function openPipeline(): void {
  const file = doc.value?.pipelineFile
  if (file) emit('open-pipeline', file)
}

function onRefreshPointerDown(event: Event): void {
  if (!refreshMenuOpen.value) return
  const root = refreshGroup.value
  if (root && event.target instanceof Node && root.contains(event.target)) return
  refreshMenuOpen.value = false
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function durationOf(stepId: string): string {
  return stepDurations.value[stepId] ?? '—'
}

function syncTick(): void {
  if (tick !== undefined) {
    clearInterval(tick)
    tick = undefined
  }
  const state = runState.value
  if (state !== 'running' && state !== 'pending') return
  now.value = Date.now()
  tick = setInterval(() => {
    now.value = Date.now()
  }, 1_000)
}

/**
 * The tab's stream reported a run state. `streamState` overlays the inspect snapshot until the next
 * successful load, which is read later and is therefore authoritative.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onStreamState(state: string): void {
  if (streamState.value === state) return
  streamState.value = state
  emit('run-state', state)
  syncTick()
}

/** §10.10: a `step-done`/`failed` event patches its row in place; rows are never reordered. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onStepPatch(patch: { stepId: string; state: string }): void {
  stepPatches.value = { ...stepPatches.value, [patch.stepId]: patch.state }
}

/** Kept for the item inspector: the tab shares the one stream instead of opening a second. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onEventLine(line: RunEventLine): void {
  eventLines.value = trimEventLines([...eventLines.value, line])
}

/**
 * Header action (`Pause` / `Resume` / `Stop`).
 *
 * Failures surface as a toast — a 404 from a run that is no longer live in this process must not
 * take the tab down. On success the optimistic state keeps the badge honest while the stream and
 * the reload catch up.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
async function act(
  request: (runId: string) => Promise<void>,
  label: string,
  next: string,
): Promise<void> {
  if (actionPending.value) return
  actionPending.value = true
  try {
    await request(props.runId)
    emit('toast', `Run ${props.runId} ${label}`)
    onStreamState(next)
    await load(true)
  } catch (err) {
    emit('toast', `Error: ${err instanceof Error ? err.message : 'Unknown'}`)
  } finally {
    actionPending.value = false
  }
}

/** Same button-title convention as the shell toolbar (`Toolbar.hint`). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function hint(label: string, shortcut: string): string {
  return `${label} (${shortcut})`
}

/**
 * Reload the inspect document. `quiet` keeps the current document on screen while a live push
 * refreshes it (the skeleton is only for the first load and for the explicit Refresh button).
 */
async function load(quiet = false): Promise<void> {
  const seq = ++loadSeq
  if (!quiet) loading.value = true
  error.value = null
  try {
    const document = await fetchInspect(props.runId)
    if (seq !== loadSeq) return
    doc.value = document
    // A fresh read is newer than the stream overlay: it replaces both, and the badge follows it.
    streamState.value = null
    stepPatches.value = {}
    emit('run-state', document.state)
    if (!modePinned.value) mode.value = document.pipelineFile ? 'split' : 'info'
    if (!document.pipelineFile && mode.value !== 'info') {
      mode.value = 'info'
      modePinned.value = false
    }
    syncTick()
  } catch (err) {
    if (seq !== loadSeq) return
    doc.value = null
    error.value = err instanceof Error ? err.message : 'Failed to load run'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

/** A pushed snapshot: reload when this run's files changed and no load is in flight. */
function onLiveRuns(next: LiveRun[]): void {
  const entry = next.find((row) => row.id === props.runId)
  if (entry === undefined || entry.rev === liveRev) return
  liveRev = entry.rev
  if (loading.value) return
  void load(true)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copyRunId(): Promise<void> {
  if (!doc.value) return
  try {
    await writeClipboard(doc.value.runId)
    flashCopy('Run id copied')
  } catch {
    flashCopy('Copy failed')
  }
}

async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Permission denied or an insecure context: try the legacy path below.
    }
  }
  if (!legacyCopy(text)) throw new Error('Clipboard unavailable')
}

function legacyCopy(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  try {
    return typeof document.execCommand === 'function' && document.execCommand('copy')
  } finally {
    area.remove()
  }
}

function flashCopy(message: string): void {
  copyMessage.value = message
  if (copyTimer !== undefined) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copyMessage.value = ''
  }, 1_500)
}

watch(
  () => props.runId,
  () => {
    doc.value = null
    liveRev = null
    copyMessage.value = ''
    inspectOpen.value = false
    checkpointOpen.value = false
    infoOpen.value = false
    refreshMenuOpen.value = false
    refreshMode.value = 'manual'
    stopRefresh()
    logFilter.value = ''
    logsAll.value = true
    logsOpen.value = false
    stepOpen.value = false
    selectedStepId.value = null
    focusStepId.value = null
    eventLines.value = []
    stepPatches.value = {}
    streamState.value = null
    modePinned.value = false
    mode.value = 'info'
    void load()
  },
)

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (stepOpen.value) stepOpen.value = false
  if (refreshMenuOpen.value) refreshMenuOpen.value = false
}

/**
 * Background work is only allowed while the tab is visible: `KeepAlive` keeps this instance
 * mounted offscreen, so the 1 s duration tick, the poll interval and the live-run subscription
 * must be torn down on `onDeactivated` and re-armed on `onActivated`. Selection, log filter,
 * scroll offsets and the loaded document survive the pause.
 */
function stopBackground(): void {
  if (tick !== undefined) {
    clearInterval(tick)
    tick = undefined
  }
  stopRefresh()
  unwatchLive?.()
  unwatchLive = undefined
  // Drop an inspect fetch still in flight: its result must not mutate the hidden tab.
  loadSeq += 1
  if (copyTimer !== undefined) {
    clearTimeout(copyTimer)
    copyTimer = undefined
  }
}

function startBackground(): void {
  if (!unwatchLive) unwatchLive = subscribeLiveRuns(onLiveRuns)
  armRefresh()
  // Quiet reload: keep the last snapshot on screen instead of flashing the skeleton.
  void load(true)
}

/** `onActivated` also fires right after the first mount, which already loaded + subscribed. */
let activatedOnce = false

onMounted(() => {
  unwatchLive = subscribeLiveRuns(onLiveRuns)
  void load()
  measureLogWindows()
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('pointerdown', onRefreshPointerDown)
})

onActivated(() => {
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  if (backgroundPaused) {
    backgroundPaused = false
    startBackground()
  }
  measureLogWindows()
})

onDeactivated(() => {
  activatedOnce = true
  // With `memory.pauseBackground = false` the hidden tab keeps its tick/poll/SSE running.
  if (pauseBackground.value) {
    backgroundPaused = true
    stopBackground()
  }
})

onUpdated(() => {
  measureLogWindows()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('pointerdown', onRefreshPointerDown)
  stopBackground()
})
</script>

<template>
  <div data-testid="run-detail-view" class="flex min-h-0 flex-1 flex-col">
    <header
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-300 pb-2"
    >
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="truncate font-mono text-sm font-semibold text-gray-900">
            Run {{ doc?.runId ?? runId }}
          </h1>
          <span v-if="runState" class="text-xs font-medium uppercase" :class="stateColor(runState)">{{
            stateLabel(runState)
          }}</span>
          <button
            v-if="doc"
            type="button"
            data-testid="run-detail-copy-id"
            title="Copy run id"
            class="rounded border border-transparent px-1 text-[10px] font-medium text-gray-500 hover:border-gray-300 hover:bg-white hover:text-gray-800"
            @click="copyRunId"
          >
            Copy id
          </button>
          <span v-if="copyMessage" class="text-[11px] text-gray-500">{{ copyMessage }}</span>
        </div>
        <p
          v-if="doc && (pipelineLabel || doc.startedAt)"
          class="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-gray-500"
        >
          <span v-if="pipelineLabel" class="truncate font-mono" :title="pipelineLabel">{{
            pipelineLabel
          }}</span>
          <span v-if="pipelineLabel && doc.startedAt" class="text-gray-300">·</span>
          <span
            v-if="doc.startedAt"
            data-testid="run-detail-duration"
            class="font-mono font-medium text-gray-700"
            :title="durationTitle"
            >{{ duration }}</span
          >
        </p>
      </div>
      <div class="flex shrink-0 flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="run-detail-pipeline-link"
          class="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:border-gray-400 disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!doc?.pipelineFile"
          :title="doc?.pipelineFile ? `Open ${doc.pipelineFile}` : 'Pipeline file unknown'"
          @click="openPipeline"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-3 w-3"
          >
            <path d="M9.5 2.5H13.5V6.5" />
            <path d="M13.5 2.5 7 9" />
            <path d="M11.5 9.5v3a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h3" />
          </svg>
          Pipeline
        </button>
        <div
          class="inline-flex overflow-hidden rounded-md border border-gray-300 bg-white text-[11px]"
          role="group"
          aria-label="Run view mode"
        >
          <button
            type="button"
            data-testid="run-mode-info"
            class="px-2 py-1 font-medium"
            :class="mode === 'info' ? 'bg-gray-200 text-gray-900' : 'text-gray-600 hover:bg-gray-100'"
            :aria-pressed="mode === 'info'"
            @click="setMode('info')"
          >
            Info
          </button>
          <button
            type="button"
            data-testid="run-mode-split"
            class="border-l border-gray-300 px-2 py-1 font-medium disabled:opacity-40"
            :class="mode === 'split' ? 'bg-gray-200 text-gray-900' : 'text-gray-600 hover:bg-gray-100'"
            :disabled="!hasFlow"
            :aria-pressed="mode === 'split'"
            :title="hasFlow ? 'Info and flow' : 'Pipeline file unknown'"
            @click="setMode('split')"
          >
            Split
          </button>
          <button
            type="button"
            data-testid="run-mode-flow"
            class="border-l border-gray-300 px-2 py-1 font-medium disabled:opacity-40"
            :class="mode === 'flow' ? 'bg-gray-200 text-gray-900' : 'text-gray-600 hover:bg-gray-100'"
            :disabled="!hasFlow"
            :aria-pressed="mode === 'flow'"
            :title="hasFlow ? 'Flow only' : 'Pipeline file unknown'"
            @click="setMode('flow')"
          >
            Flow
          </button>
          <button
            type="button"
            data-testid="run-mode-events"
            class="border-l border-gray-300 px-2 py-1 font-medium"
            :class="mode === 'events' ? 'bg-gray-200 text-gray-900' : 'text-gray-600 hover:bg-gray-100'"
            :aria-pressed="mode === 'events'"
            title="Steps, live events and items (layout.md §10.10)"
            @click="setMode('events')"
          >
            Events
          </button>
        </div>
        <div
          class="inline-flex items-center gap-1 text-[11px]"
          role="group"
          aria-label="Run actions"
          data-testid="run-detail-actions"
        >
          <button
            v-if="canPause"
            type="button"
            data-testid="run-detail-pause"
            class="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 font-medium text-amber-700 hover:border-amber-400 disabled:opacity-40"
            :disabled="actionPending"
            :title="hint(BUTTONS.pause, HOTKEYS.pause)"
            :aria-keyshortcuts="HOTKEYS.pause"
            @click="act(pauseRun, 'paused', 'paused')"
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" stroke="none" class="h-3 w-3">
              <path v-for="d in ICONS.pauseSolid" :key="d" :d="d" />
            </svg>
            <span>{{ BUTTONS.pause }}</span>
          </button>
          <button
            v-if="canResume"
            type="button"
            data-testid="run-detail-resume"
            class="inline-flex items-center gap-1 rounded-md border border-green-300 bg-white px-2 py-1 font-medium text-green-700 hover:border-green-400 disabled:opacity-40"
            :disabled="actionPending"
            :title="hint(BUTTONS.resume, HOTKEYS.resume)"
            :aria-keyshortcuts="HOTKEYS.resume"
            @click="act(resumeRun, 'resumed', 'running')"
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" stroke="none" class="h-3 w-3">
              <path v-for="d in ICONS.playSolid" :key="d" :d="d" />
            </svg>
            <span>{{ BUTTONS.resume }}</span>
          </button>
          <button
            v-if="canStop"
            type="button"
            data-testid="run-detail-stop"
            class="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2 py-1 font-medium text-red-700 hover:border-red-400 disabled:opacity-40"
            :disabled="actionPending"
            :title="hint(BUTTONS.stop, HOTKEYS.stop)"
            :aria-keyshortcuts="HOTKEYS.stop"
            @click="act(stopRun, 'stopped', 'paused')"
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" stroke="none" class="h-3 w-3">
              <path v-for="d in ICONS.stopSolid" :key="d" :d="d" />
            </svg>
            <span>{{ BUTTONS.stop }}</span>
          </button>
        </div>
        <button
          type="button"
          data-testid="run-detail-inspect"
          class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400 disabled:opacity-50"
          :disabled="!doc"
          :aria-expanded="inspectOpen"
          title="Agent-readable runtime explanation"
          @click="inspectOpen = true"
        >
          Inspect
        </button>
        <div ref="refreshGroup" class="relative inline-flex items-stretch">
          <button
            type="button"
            data-testid="run-detail-refresh"
            class="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400"
            :aria-expanded="refreshMenuOpen"
            aria-haspopup="menu"
            :title="refreshMode === 'manual' ? 'Refresh now' : `Auto-refresh: ${refreshMode}`"
            @click="refreshMenuOpen = !refreshMenuOpen"
          >
            <span>Refresh</span>
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="h-3 w-3 text-gray-400"
              :class="refreshMode === 'manual' ? '' : 'text-blue-500'"
            >
              <path d="m4 6 4 4 4-4" />
            </svg>
          </button>
          <div
            v-if="refreshMenuOpen"
            data-testid="run-detail-refresh-menu"
            role="menu"
            aria-label="Refresh cadence"
            class="absolute right-0 top-full z-50 mt-1 w-36 overflow-hidden rounded-md border border-gray-300 bg-white py-0.5 text-[11px] shadow-md"
          >
            <button
              type="button"
              role="menuitem"
              data-testid="run-detail-refresh-now"
              class="flex w-full items-center px-2.5 py-1 text-left text-gray-700 hover:bg-gray-100"
              @click="refreshNow"
            >
              Refresh now
            </button>
            <div class="my-0.5 border-t border-gray-200" role="separator" />
            <button
              v-for="option in REFRESH_OPTIONS"
              :key="option.value"
              type="button"
              role="menuitemradio"
              :aria-checked="refreshMode === option.value"
              :data-testid="`run-detail-refresh-${option.value}`"
              class="flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left text-gray-700 hover:bg-gray-100"
              @click="chooseRefresh(option.value)"
            >
              <span>{{ option.label }}</span>
              <span
                v-if="refreshMode === option.value"
                aria-hidden="true"
                class="text-green-500"
                >&#10003;</span
              >
            </button>
          </div>
        </div>
      </div>
    </header>

    <div v-if="loading" class="space-y-2 py-3" data-testid="run-detail-loading" aria-busy="true">
      <div class="h-5 w-48 animate-pulse rounded bg-gray-200" />
      <div class="h-3 w-2/3 animate-pulse rounded bg-gray-200" />
      <div class="h-24 w-full animate-pulse rounded bg-gray-200" />
      <div class="h-3 w-4/5 animate-pulse rounded bg-gray-200" />
    </div>

    <div
      v-else-if="error"
      class="my-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-600"
      data-testid="run-detail-error"
    >
      {{ error }}
      <button
        type="button"
        data-testid="run-detail-retry"
        class="ml-3 underline hover:opacity-80"
        @click="load()"
      >
        Retry
      </button>
    </div>

    <div v-else-if="doc" class="flex min-h-0 flex-1 flex-col gap-2 py-3">
      <div
        class="flex min-h-0 flex-1 gap-3"
        :class="mode === 'split' || mode === 'events' ? 'flex-col lg:flex-row' : 'flex-col'"
      >
      <div
        v-show="mode !== 'flow'"
        data-testid="run-detail-info-pane"
        class="min-h-0 overflow-y-auto pr-1"
        :class="
          mode === 'split'
            ? 'min-h-[240px] lg:w-[40%] lg:min-w-[300px]'
            : mode === 'events'
              ? 'min-h-[240px] lg:w-[45%] lg:min-w-[300px]'
              : 'flex-1'
        "
      >
        <section
          data-testid="run-detail-info"
          class="rounded-md bg-gray-50 text-[11px]"
        >
          <button
            type="button"
            data-testid="run-detail-info-toggle"
            class="flex w-full items-center justify-between gap-2 py-1.5 text-left"
            :aria-expanded="infoOpen"
            title="Toggle run info"
            @click="infoOpen = !infoOpen"
          >
            <span class="flex min-w-0 items-center gap-1">
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3 w-3 shrink-0 text-gray-400 transition-transform"
                :class="infoOpen ? 'rotate-90' : ''"
              >
                <path d="m6 4 4 4-4 4" />
              </svg>
              <span class="text-[10px] font-semibold uppercase tracking-wide text-gray-500"
                >Run info</span
              >
            </span>
            <span
              data-testid="run-detail-info-summary"
              class="min-w-0 truncate font-mono text-[10px] text-gray-500"
            >
              Duration {{ duration }}<template v-if="startedCompact">
                · {{ startedCompact }}</template
              >
            </span>
          </button>
          <dl v-if="infoOpen" class="grid grid-cols-2 gap-x-3 gap-y-1 px-2 pb-2">
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Started</dt>
              <dd class="truncate font-mono text-gray-700">{{ doc.startedAt }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Updated</dt>
              <dd class="truncate font-mono text-gray-700">{{ doc.updatedAt }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Duration</dt>
              <dd class="font-mono font-medium text-gray-700">{{ duration }}</dd>
            </div>
            <div class="min-w-0">
              <dt class="text-[10px] uppercase tracking-wide text-gray-400">Pipeline file</dt>
              <dd class="truncate font-mono text-gray-700">
                <a
                  v-if="pipelineHref"
                  data-testid="run-detail-pipeline-file-link"
                  :href="pipelineHref"
                  class="text-blue-600 hover:underline"
                  :title="doc.pipelineFile"
                  >{{ doc.pipelineFile }}</a
                >
                <span v-else class="text-gray-500">unknown</span>
              </dd>
            </div>
          </dl>
        </section>

        <section data-testid="run-detail-checkpoint" class="mt-3">
          <div class="flex items-baseline justify-between gap-2">
            <button
              type="button"
              data-testid="run-detail-checkpoint-toggle"
              class="flex items-center gap-1"
              :aria-expanded="checkpointOpen"
              title="Toggle checkpoint tree"
              @click="checkpointOpen = !checkpointOpen"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3 w-3 shrink-0 text-gray-400 transition-transform"
                :class="checkpointOpen ? 'rotate-90' : ''"
              >
                <path d="m6 4 4 4-4 4" />
              </svg>
              <h2 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                Checkpoint
              </h2>
            </button>
            <span
              v-if="stepSummary.total > 0"
              data-testid="run-detail-checkpoint-summary"
              class="font-mono text-[10px] text-gray-500"
              :title="`${stepSummary.done} of ${stepSummary.total} steps done`"
            >
              {{ stepSummary.done }} / {{ stepSummary.total }}
              <span v-if="stepSummary.failed > 0" class="text-red-600">
                · {{ stepSummary.failed }} failed
              </span>
            </span>
          </div>
          <div v-if="checkpointOpen" data-testid="run-detail-checkpoint-body">
          <ul v-if="checkpoint.length > 1" class="mt-1 space-y-0.5 font-mono text-[11px] text-gray-700">
            <li
              v-for="(step, index) in checkpoint"
              :key="`${step.stepId}:${index}`"
              :data-testid="`run-detail-step-${step.stepId}`"
              :title="isReachedState(step.state) ? undefined : 'Not reached'"
              class="flex min-w-0 items-center gap-1.5"
              :class="isReachedState(step.state) ? '' : 'text-gray-400'"
              :style="{ paddingLeft: `${step.depth * 12}px` }"
            >
              <span
                class="h-1.5 w-1.5 shrink-0 rounded-full"
                :class="stepDot(step.state)"
                aria-hidden="true"
              />
              <span class="w-14 shrink-0 text-[10px] uppercase text-gray-500">{{ step.state }}</span>
              <span class="truncate">{{ step.stepId }}</span>
              <span v-if="step.error" class="truncate text-red-600">— {{ step.error }}</span>
              <span
                class="ml-auto shrink-0 tabular-nums text-[10px] text-gray-500"
                :data-testid="`run-detail-step-duration-${step.stepId}`"
                >{{ durationOf(step.stepId) }}</span
              >
            </li>
          </ul>
          <ul
            v-else-if="usesTraceSteps"
            data-testid="run-detail-steps-trace"
            class="mt-1 space-y-0.5 font-mono text-[11px] text-gray-700"
          >
            <li
              v-for="(step, index) in traceRows"
              :key="`${step.stepId}:${index}`"
              :data-testid="`run-detail-trace-step-${step.stepId}`"
              class="flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 hover:bg-gray-100"
              :class="focusStepId === step.stepId ? 'bg-blue-50 text-blue-700' : ''"
              :title="`Focus ${step.stepId} in the flow`"
              @click="selectStep(step.stepId)"
            >
              <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="stepDot(step.state)" />
              <span class="w-14 shrink-0 text-[10px] uppercase text-gray-500">{{ step.state }}</span>
              <span class="truncate">{{ step.stepId }}</span>
              <span
                class="ml-auto shrink-0 tabular-nums text-gray-500"
                :data-testid="`run-detail-step-duration-${step.stepId}`"
                >{{ formatStepDuration(step) }}</span
              >
            </li>
          </ul>
          <p v-else class="mt-1 text-gray-500" data-testid="run-detail-checkpoint-empty">
            No checkpoint yet.
          </p>
          <p
            v-if="usesTraceSteps"
            data-testid="run-detail-steps-trace-note"
            class="mt-1 text-[10px] text-gray-400"
          >
            Checkpoint stores only the root step for this run; the list is rebuilt from the run
            trace.
          </p>
          </div>
        </section>

        <section
          v-if="debug"
          data-testid="run-detail-debug"
          class="mt-3 rounded-md border border-amber-300 bg-amber-50/70 p-2 text-[11px]"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="font-semibold uppercase tracking-wide text-amber-700">Replay snapshot</h2>
            <span data-testid="run-detail-debug-at" class="font-mono text-[10px] text-gray-500">{{
              debug.at
            }}</span>
          </div>
          <p
            data-testid="run-detail-debug-step"
            class="mt-0.5 whitespace-pre-wrap break-words font-mono text-gray-700"
            :title="debugStepText"
          >
            {{ debugStepText }}
          </p>
          <div
            data-testid="run-detail-debug-fields"
            data-view-mode="diff"
            class="mt-2 min-w-0 rounded border border-amber-200 bg-white/70 p-1.5"
          >
            <ValueViewModes
              v-if="sides.before && sides.after"
              surface="run-detail-debug"
              :modes="['diff']"
              :value="sides.after"
              :compare-with="sides.before"
              mode-prefix="run-detail-debug-view"
              test-id="run-detail-debug-diff"
            />
            <p v-else data-testid="run-detail-debug-diff-empty" class="text-gray-500">
              Diff needs both sides — this replay snapshot only captured the exchange after the
              step.
            </p>
          </div>

        </section>

        <section data-testid="run-detail-timings" class="mt-3">
          <h2 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Steps</h2>
          <ul v-if="stepGrid.length > 0" class="mt-1 space-y-0.5 font-mono text-[11px]">
            <li
              v-for="timing in stepGrid"
              :key="timing.stepId"
              :data-testid="`run-detail-timing-${timing.stepId}`"
              class="flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-gray-700 hover:bg-gray-100"
              :class="focusStepId === timing.stepId ? 'bg-blue-50 text-blue-700' : ''"
              :title="`Focus ${timing.stepId} in the flow`"
              @click="selectStep(timing.stepId)"
            >
              <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="stepDot(timing.state)" />
              <span class="w-6 shrink-0 text-right text-[10px] text-gray-400">{{
                timing.index + 1
              }}</span>
              <span class="truncate" :style="{ paddingLeft: `${timing.depth * 10}px` }">{{
                timing.stepId
              }}</span>
              <span
                class="w-14 shrink-0 truncate text-[10px] uppercase text-gray-400"
                :data-testid="`run-detail-timing-kind-${timing.stepId}`"
                :title="stepKinds[timing.stepId] ? 'Step kind' : 'Kind not recorded'"
                >{{ stepKinds[timing.stepId] ?? '—' }}</span
              >
              <span
                class="ml-auto shrink-0 tabular-nums text-gray-500"
                :data-testid="`run-detail-timing-duration-${timing.stepId}`"
                >{{ formatStepDuration(timing) }}</span
              >
            </li>
          </ul>
          <p v-else class="mt-1 text-gray-500">No step timings recorded.</p>
        </section>

        <section data-testid="run-detail-logs" class="mt-3">
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="run-detail-logs-toggle"
              class="flex items-center gap-1"
              :aria-expanded="logsOpen"
              title="Toggle run logs"
              @click="logsOpen = !logsOpen"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3 w-3 shrink-0 text-gray-400 transition-transform"
                :class="logsOpen ? 'rotate-90' : ''"
              >
                <path d="m6 4 4 4-4 4" />
              </svg>
              <h2 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Log</h2>
            </button>
            <span
              data-testid="run-detail-logs-summary"
              class="min-w-0 truncate font-mono text-[10px] text-gray-500"
              :title="logSummary"
              >{{ logSummary }}</span
            >
          </div>
          <div v-if="logsOpen" data-testid="run-detail-logs-body">
            <div class="mt-1 flex min-w-0 items-center justify-end gap-1">
              <button
                type="button"
                data-testid="run-detail-logs-all"
                class="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                :class="
                  logsAll
                    ? 'border-blue-300 bg-blue-50 text-blue-700'
                    : 'border-gray-300 bg-white text-gray-600 hover:border-gray-400'
                "
                :aria-pressed="logsAll"
                title="Show every log file concatenated with --- dividers"
                @click="toggleLogsAll"
              >
                All logs
              </button>
              <input
                v-model="logFilter"
                type="search"
                data-testid="run-detail-log-filter"
                placeholder="Filter log…"
                aria-label="Filter log"
                class="w-32 rounded border border-gray-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-gray-700 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
              />
            </div>
            <div
              v-if="logsAll && mergedLog.length > 0"
              ref="mergedLogElement"
              data-testid="run-detail-logs-merged"
              class="mt-1 max-h-56 overflow-auto font-mono text-[11px] text-gray-700"
              @scroll="measureMergedLog"
            >
              <div aria-hidden="true" :style="{ height: `${mergedLogSlice.window.topPad}px` }" />
              <pre class="w-max min-w-full whitespace-pre leading-4">{{ mergedLogSlice.text }}</pre>
              <div aria-hidden="true" :style="{ height: `${mergedLogSlice.window.bottomPad}px` }" />
            </div>
            <p
              v-else-if="logsAll && mergedLogEmpty"
              data-testid="run-detail-log-empty"
              class="mt-1 text-gray-500"
            >
              No matching lines.
            </p>
            <p v-else-if="logsAll" class="mt-1 text-gray-500">No log lines.</p>
            <template v-else>
              <div v-if="logFiles.length > 0" class="mt-1 flex flex-wrap gap-1">
                <button
                  v-for="file in logFiles"
                  :key="file"
                  type="button"
                  :data-testid="`run-detail-log-file-${file.replace(/[^a-zA-Z0-9_-]+/g, '-')}`"
                  class="rounded border px-1 py-0.5 font-mono text-[10px]"
                  :class="
                    logFileActive(file)
                      ? 'border-blue-300 bg-blue-50 text-blue-700'
                      : 'border-gray-300 bg-white text-gray-600 hover:border-gray-400'
                  "
                  :title="`Filter by ${file}`"
                  @click="useLogFile(file)"
                >
                  {{ file }}
                </button>
              </div>
              <div
                v-if="filteredLog.length > 0"
                ref="fileLogElement"
                data-testid="run-detail-log-lines"
                class="mt-1 max-h-56 overflow-auto font-mono text-[11px] text-gray-700"
                @scroll="measureFileLog"
              >
                <div aria-hidden="true" :style="{ height: `${fileLogSlice.window.topPad}px` }" />
                <pre class="w-max min-w-full whitespace-pre leading-4">{{ fileLogSlice.text }}</pre>
                <div aria-hidden="true" :style="{ height: `${fileLogSlice.window.bottomPad}px` }" />
              </div>
              <p v-else-if="logEmpty" data-testid="run-detail-log-empty" class="mt-1 text-gray-500">
                No matching lines.
              </p>
              <p v-else class="mt-1 text-gray-500">
                {{ logFiles.length > 0 ? 'No aggregated log lines.' : 'No log lines.' }}
              </p>
            </template>
          </div>
        </section>

        <section data-testid="run-detail-dead-letters" class="mt-3">
          <h2 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Dead letters
          </h2>
          <ul v-if="doc.deadLetters.length > 0" class="mt-1 space-y-0.5 font-mono text-[11px] text-gray-700">
            <li v-for="(letter, index) in doc.deadLetters" :key="index">
              <span class="text-gray-500">{{ letter.stepId }}</span>
              {{ letter.error.name }}: {{ letter.error.message }}
            </li>
          </ul>
          <p v-else class="mt-1 text-gray-500">None.</p>
        </section>


      </div>

        <div v-if="mode === 'events'" class="flex min-h-[280px] flex-1 flex-col">
          <RunEventLog
            :run-id="runId"
            @run-state="onStreamState"
            @step-patch="onStepPatch"
            @line="onEventLine"
            @toast="(message) => emit('toast', message)"
          />
        </div>
        <div
          v-if="mode === 'split' || mode === 'flow'"
          class="min-h-0"
          :class="mode === 'split' ? 'min-h-[320px] flex-1' : 'flex-1'"
        >
          <RunFlowPane
            :pipeline-file="doc.pipelineFile ?? null"
            :pipeline-id="doc.pipelineId"
            :pipeline-name="doc.pipelineName ?? null"
            :run-states="runStates"
            :focus-step-id="focusStepId"
            :steps="stepIndexRefs"
            @select-node="onFlowSelect"
            @open-details="onFlowDetails"
          />
        </div>
      </div>

      <RunItemInspector
        v-if="mode === 'events'"
        :run-id="runId"
        :step-id="selectedStepId"
        :trace="stepTrace"
        :lines="eventLines"
      />
    </div>

    <div
      v-if="stepOpen"
      data-testid="run-step-details"
      role="dialog"
      aria-modal="true"
      aria-label="Step details"
      class="fixed inset-0 z-40 flex justify-end"
    >
      <div class="absolute inset-0 bg-gray-900/20" aria-hidden="true" @click="closeStep" />
      <aside
        class="relative flex h-full flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
        :class="stepDrawerWidth"
      >
        <header
          class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span class="text-xs font-semibold uppercase tracking-wide text-gray-600">Step</span>
            <code class="truncate font-mono text-[11px] text-gray-500">{{
              selectedStepId
            }}</code>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <DrawerSizeToggle :size="stepDrawerSize" @update:size="setStepDrawerSize" />
            <button
              type="button"
              data-testid="run-step-close"
              aria-label="Close step details"
              title="Close (Esc)"
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
              @click="closeStep"
            >
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
        </header>

        <div class="min-h-0 flex-1 overflow-auto p-3 text-[11px] text-gray-700">
          <template v-if="stepTrace">
            <dl class="grid grid-cols-2 gap-x-3 gap-y-1">
              <div class="min-w-0">
                <dt class="text-[10px] uppercase tracking-wide text-gray-400">Step</dt>
                <dd data-testid="run-step-name" class="truncate font-mono">
                  {{ stepTrace.name }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-[10px] uppercase tracking-wide text-gray-400">Type</dt>
                <dd class="truncate font-mono">{{ stepTrace.type }}</dd>
              </div>
              <div class="min-w-0">
                <dt class="text-[10px] uppercase tracking-wide text-gray-400">State</dt>
                <dd class="font-medium uppercase" :class="stateColor(stepTrace.state)">
                  {{ stateLabel(stepTrace.state) }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-[10px] uppercase tracking-wide text-gray-400">Duration</dt>
                <dd class="font-mono tabular-nums">
                  {{
                    stepTrace.durationMs === undefined
                      ? '—'
                      : formatMillis(stepTrace.durationMs)
                  }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-[10px] uppercase tracking-wide text-gray-400">Run</dt>
                <dd data-testid="run-step-run-name" class="truncate font-mono" :title="stepRunName">
                  {{ stepRunName }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-[10px] uppercase tracking-wide text-gray-400">Timing</dt>
                <dd data-testid="run-step-timing" class="truncate font-mono tabular-nums">
                  {{ stepTimingLabel }}
                </dd>
              </div>
            </dl>
            <p v-if="stepTrace.error" class="mt-2 rounded border border-red-300 bg-red-50 px-2 py-1 text-red-600">
              {{ stepTrace.error }}
            </p>

            <ValueViewModes
              v-if="stepSides.before || stepSides.after"
              class="mt-2"
              surface="run-step-details"
              :modes="['pretty', 'diff', 'raw']"
              :value="stepSides.after ?? stepSides.before"
              :compare-with="stepSides.before"
              mode-prefix="run-step-view"
              test-id="run-step-view"
            />
            <p v-else data-testid="run-step-sides-empty" class="mt-2 text-gray-500">
              No exchange captured for this step.
            </p>
          </template>
          <p v-else data-testid="run-step-empty" class="text-gray-500">
            No trace for this step (launch the run with tracing enabled).
          </p>
        </div>
      </aside>
    </div>

    <!-- Mounting is opening (T469): the drawer fetches its explanation in `onMounted`, and the key
         swaps the instance when the run document arrives or names another pipeline file. -->
    <RunInspectDrawer
      v-if="inspectOpen"
      :key="`${runId}|${doc?.pipelineFile ?? ''}`"
      :doc="doc"
      @close="inspectOpen = false"
    />
  </div>
</template>
