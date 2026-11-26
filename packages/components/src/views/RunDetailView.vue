<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  type DebugExchange,
  type InspectDocument,
  type RunStepTrace,
  fetchInspect,
} from '../lib/chrome-api'
import { stateColor, stateLabel } from '../lib/contract'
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
  inspectToMarkdown,
  isReachedState,
  logFileContents,
  logFileNames,
  mergedLogText,
  prettyJson,
  runStateMap,
  stepTimings,
  traceRowFor,
  traceStepRows,
} from '../lib/run-detail'
import { type LiveRun, subscribeLiveRuns } from '../lib/transport/live-runs'
import { pipelineTab, tabToHash } from '../workspace/routes'
import JsonPrettyView from './JsonPrettyView.vue'
import JsonTreeView from './JsonTreeView.vue'
import RunFlowPane from './RunFlowPane.vue'
import RunInspectDrawer from './RunInspectDrawer.vue'

/**
 * Run detail tab — same two-pane language as the pipeline workspace.
 *
 * Info side: state/timings, checkpoint tree, aggregated logs, dead letters and the replay
 * before/after snapshot. Flow side: the pipeline graph with a runtime overlay. `Inspect` opens the
 * agent-readable runtime "explain" drawer.
 */
const props = defineProps<{ runId: string }>()

type RunMode = 'info' | 'split' | 'flow'

const doc = ref<InspectDocument | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const copyMessage = ref('')
const inspectOpen = ref(false)
const logFilter = ref('')
const logsAll = ref(true)
const debugView = ref<'pretty' | 'raw'>('pretty')
const stepView = ref<'pretty' | 'raw' | 'tree'>('pretty')
const stepOpen = ref(false)
const selectedStepId = ref<string | null>(null)
const mode = ref<RunMode>('info')
const modePinned = ref(false)
const focusStepId = ref<string | null>(null)
const now = ref(Date.now())
let loadSeq = 0
let copyTimer: ReturnType<typeof setTimeout> | undefined
let tick: ReturnType<typeof setInterval> | undefined
let unwatchLive: (() => void) | undefined
/** Last `rev` this view reloaded for; snapshots with the same rev change nothing. */
let liveRev: string | null = null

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
    if (!row) return timing
    return {
      ...timing,
      ...(row.durationMs === undefined ? {} : { durationMs: row.durationMs }),
      ...(timing.startedAt === undefined && row.startedAt ? { startedAt: row.startedAt } : {}),
      ...(timing.finishedAt === undefined && row.endedAt ? { finishedAt: row.endedAt } : {}),
    }
  }),
)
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

const filteredLog = computed(() => filterLogLines(doc.value?.logTail ?? [], logFilter.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const logContents = computed(() => logFileContents(doc.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const mergedLog = computed(() => mergedLogText(doc.value, logFilter.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const mergedLogEmpty = computed(
  () => mergedLog.value.trim().length === 0 && logContents.value.length > 0,
)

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
/**
 * Step panel value renderer: semantic `Pretty` (`<dl>`/`<ol>`), compact `Tree`, or `Raw` text.
 * Same three modes as the tool-run view, so run | replay | tool detailisation read alike.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const stepValueComponent = computed(() =>
  stepView.value === 'tree' ? JsonTreeView : JsonPrettyView,
)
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

const markdown = computed(() => (doc.value ? inspectToMarkdown(doc.value) : ''))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const duration = computed(() => {
  const current = doc.value
  if (!current?.startedAt) return '—'
  const live = current.state === 'running' || current.state === 'pending'
  const end = live || !current.updatedAt ? now.value : Date.parse(current.updatedAt)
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
  if (next !== 'info' && !hasFlow.value) return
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
  stepView.value = 'pretty'
  stepOpen.value = true
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function closeStep(): void {
  stepOpen.value = false
}

/** Flow node click: same focus as the timing rows, plus the trace inspector. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onFlowSelect(payload: { nodeId: string }): void {
  focusStepId.value = payload.nodeId
  openStep(payload.nodeId)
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

function rawJson(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** Pretty/raw rendering of one side of the replay snapshot (item/meta/variables). */
function exchangeText(
  exchange: DebugExchange | undefined,
  part: 'item' | 'meta' | 'variables',
  view: 'pretty' | 'raw' = debugView.value,
) {
  const value = exchange?.[part]
  return view === 'pretty' ? prettyJson(value) : rawJson(value)
}

function syncTick(): void {
  if (tick !== undefined) {
    clearInterval(tick)
    tick = undefined
  }
  const state = doc.value?.state
  if (state !== 'running' && state !== 'pending') return
  now.value = Date.now()
  tick = setInterval(() => {
    now.value = Date.now()
  }, 1_000)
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copyMarkdown(): Promise<void> {
  if (!doc.value) return
  try {
    await writeClipboard(markdown.value)
    flashCopy('Copied')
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
    logFilter.value = ''
    logsAll.value = true
    debugView.value = 'pretty'
    stepView.value = 'pretty'
    stepOpen.value = false
    selectedStepId.value = null
    focusStepId.value = null
    modePinned.value = false
    mode.value = 'info'
    void load()
  },
)

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && stepOpen.value) stepOpen.value = false
}

onMounted(() => {
  unwatchLive = subscribeLiveRuns(onLiveRuns)
  void load()
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  unwatchLive?.()
  unwatchLive = undefined
  loadSeq += 1
  if (copyTimer !== undefined) clearTimeout(copyTimer)
  if (tick !== undefined) clearInterval(tick)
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
          <span v-if="doc" class="text-xs font-medium uppercase" :class="stateColor(doc.state)">{{
            stateLabel(doc.state)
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
        <p v-if="doc" class="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-gray-500">
          <span class="truncate font-mono" :title="doc.pipelineName ?? doc.pipelineId">{{
            doc.pipelineName ?? doc.pipelineId
          }}</span>
          <span v-if="doc.startedAt" class="text-gray-300">·</span>
          <span v-if="doc.startedAt" class="uppercase tracking-wide text-gray-400">Duration</span>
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
        <button
          type="button"
          data-testid="run-detail-refresh"
          class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400"
          @click="load()"
        >
          Refresh
        </button>
        <button
          type="button"
          data-testid="run-detail-copy"
          class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400 disabled:opacity-50"
          :disabled="!doc"
          @click="copyMarkdown"
        >
          Copy Markdown
        </button>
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

    <div
      v-else-if="doc"
      class="flex min-h-0 flex-1 gap-3 py-3"
      :class="mode === 'split' ? 'flex-col lg:flex-row' : 'flex-col'"
    >
      <div
        v-show="mode !== 'flow'"
        data-testid="run-detail-info"
        class="min-h-0 overflow-y-auto pr-1"
        :class="mode === 'split' ? 'min-h-[240px] lg:w-[40%] lg:min-w-[300px]' : 'flex-1'"
      >
        <section class="rounded-md border border-gray-300 bg-gray-50 p-2 text-[11px]">
          <dl class="grid grid-cols-2 gap-x-3 gap-y-1">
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
                  data-testid="run-detail-pipeline-link"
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
            <h2 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
              Checkpoint
            </h2>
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
              <span class="ml-auto shrink-0 tabular-nums text-gray-500">{{
                formatStepDuration(step)
              }}</span>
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
            <h2 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Log</h2>
            <div class="flex min-w-0 items-center gap-1">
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
          </div>
          <pre
            v-if="logsAll && mergedLog.length > 0"
            data-testid="run-detail-logs-merged"
            class="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-gray-700"
            >{{ mergedLog }}</pre
          >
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
          <pre
            v-if="filteredLog.length > 0"
            data-testid="run-detail-log-lines"
            class="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-gray-700"
            >{{ filteredLog.join('\n') }}</pre
          >
          <p v-else-if="logEmpty" data-testid="run-detail-log-empty" class="mt-1 text-gray-500">
            No matching lines.
          </p>
          <p v-else class="mt-1 text-gray-500">
            {{ logFiles.length > 0 ? 'No aggregated log lines.' : 'No log lines.' }}
          </p>
          </template>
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
          <p data-testid="run-detail-debug-step" class="mt-0.5 truncate font-mono text-gray-700">
            {{ debug.pipelineId }} · step {{ debug.stepIndex }}
            <template v-if="debug.step"> · {{ debug.step }}</template>
            · {{ debugDuration }}
          </p>
          <div class="mt-1 flex items-center justify-end gap-1 text-[10px]">
            <button
              type="button"
              data-testid="run-detail-debug-view-pretty"
              class="rounded border px-1 py-0.5"
              :class="
                debugView === 'pretty'
                  ? 'border-amber-400 bg-white text-amber-800'
                  : 'border-amber-200 text-gray-500'
              "
              @click="debugView = 'pretty'"
            >
              Pretty
            </button>
            <button
              type="button"
              data-testid="run-detail-debug-view-raw"
              class="rounded border px-1 py-0.5"
              :class="
                debugView === 'raw'
                  ? 'border-amber-400 bg-white text-amber-800'
                  : 'border-amber-200 text-gray-500'
              "
              @click="debugView = 'raw'"
            >
              Raw
            </button>
          </div>
          <div class="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
            <div data-testid="run-detail-debug-before" class="min-w-0">
              <h3 class="font-semibold uppercase tracking-wide text-gray-500">Before (input)</h3>
              <template v-if="sides.before">
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Item</h4>
                <pre
                  data-testid="run-detail-debug-before-item"
                  class="mt-0.5 max-h-40 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
                  >{{ exchangeText(sides.before, 'item') }}</pre
                >
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Meta</h4>
                <pre
                  data-testid="run-detail-debug-before-meta"
                  class="mt-0.5 max-h-24 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
                  >{{ exchangeText(sides.before, 'meta') }}</pre
                >
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Variables</h4>
                <pre
                  data-testid="run-detail-debug-before-variables"
                  class="mt-0.5 max-h-24 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
                  >{{ exchangeText(sides.before, 'variables') }}</pre
                >
              </template>
              <p v-else data-testid="run-detail-debug-before-empty" class="mt-1 text-gray-500">
                Not captured — replay snapshots only record the exchange after the step.
              </p>
            </div>
            <div data-testid="run-detail-debug-after" class="min-w-0">
              <h3 class="font-semibold uppercase tracking-wide text-gray-500">After (output)</h3>
              <template v-if="sides.after">
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Item</h4>
                <pre
                  data-testid="run-detail-debug-after-item"
                  class="mt-0.5 max-h-40 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
                  >{{ exchangeText(sides.after, 'item') }}</pre
                >
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Meta</h4>
                <pre
                  data-testid="run-detail-debug-after-meta"
                  class="mt-0.5 max-h-24 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
                  >{{ exchangeText(sides.after, 'meta') }}</pre
                >
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Variables</h4>
                <pre
                  data-testid="run-detail-debug-after-variables"
                  class="mt-0.5 max-h-24 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
                  >{{ exchangeText(sides.after, 'variables') }}</pre
                >
              </template>
              <p v-else class="mt-1 text-gray-500">Not captured.</p>
            </div>
          </div>
        </section>

      </div>

      <div
        v-if="mode !== 'info'"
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
        />
      </div>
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
        class="relative flex h-full w-[440px] max-w-[94vw] flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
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

            <div class="mt-2 flex items-center justify-end gap-1 text-[10px]">
              <button
                type="button"
                data-testid="run-step-view-pretty"
                class="rounded border px-1 py-0.5"
                :class="
                  stepView === 'pretty'
                    ? 'border-gray-400 bg-white text-gray-800'
                    : 'border-gray-200 text-gray-500'
                "
                @click="stepView = 'pretty'"
              >
                Pretty
              </button>
              <button
                type="button"
                data-testid="run-step-view-tree"
                class="rounded border px-1 py-0.5"
                :class="
                  stepView === 'tree'
                    ? 'border-gray-400 bg-white text-gray-800'
                    : 'border-gray-200 text-gray-500'
                "
                @click="stepView = 'tree'"
              >
                Tree
              </button>
              <button
                type="button"
                data-testid="run-step-view-raw"
                class="rounded border px-1 py-0.5"
                :class="
                  stepView === 'raw'
                    ? 'border-gray-400 bg-white text-gray-800'
                    : 'border-gray-200 text-gray-500'
                "
                @click="stepView = 'raw'"
              >
                Raw
              </button>
            </div>

            <div class="mt-2 grid grid-cols-1 gap-2">
              <div data-testid="run-step-before" class="min-w-0">
                <h3 class="font-semibold uppercase tracking-wide text-gray-500">
                  Before (input)
                </h3>
                <template v-if="stepSides.before">
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Item</h4>
                <div
                  data-testid="run-step-before-item"
                  class="mt-0.5 max-h-56 overflow-auto rounded border border-gray-200 bg-white p-1.5"
                >
                  <pre v-if="stepView === 'raw'" class="font-mono">{{ rawJson(stepSides.before.item) }}</pre>
                  <component
                    :is="stepValueComponent"
                    v-else
                    :value="stepSides.before.item"
                  />
                </div>
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Meta</h4>
                <div
                  data-testid="run-step-before-meta"
                  class="mt-0.5 max-h-32 overflow-auto rounded border border-gray-200 bg-white p-1.5"
                >
                  <pre v-if="stepView === 'raw'" class="font-mono">{{ rawJson(stepSides.before.meta) }}</pre>
                  <component
                    :is="stepValueComponent"
                    v-else
                    :value="stepSides.before.meta"
                  />
                </div>
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Variables</h4>
                <div
                  data-testid="run-step-before-variables"
                  class="mt-0.5 max-h-32 overflow-auto rounded border border-gray-200 bg-white p-1.5"
                >
                  <pre v-if="stepView === 'raw'" class="font-mono">{{ rawJson(stepSides.before.variables) }}</pre>
                  <component
                    :is="stepValueComponent"
                    v-else
                    :value="stepSides.before.variables"
                  />
                </div>
                </template>
                <p v-else data-testid="run-step-before-empty" class="mt-1 text-gray-500">
                  Not captured.
                </p>
              </div>
              <div data-testid="run-step-after" class="min-w-0">
                <h3 class="font-semibold uppercase tracking-wide text-gray-500">
                  After (output)
                </h3>
                <template v-if="stepSides.after">
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Item</h4>
                <div
                  data-testid="run-step-after-item"
                  class="mt-0.5 max-h-56 overflow-auto rounded border border-gray-200 bg-white p-1.5"
                >
                  <pre v-if="stepView === 'raw'" class="font-mono">{{ rawJson(stepSides.after.item) }}</pre>
                  <component
                    :is="stepValueComponent"
                    v-else
                    :value="stepSides.after.item"
                  />
                </div>
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Meta</h4>
                <div
                  data-testid="run-step-after-meta"
                  class="mt-0.5 max-h-32 overflow-auto rounded border border-gray-200 bg-white p-1.5"
                >
                  <pre v-if="stepView === 'raw'" class="font-mono">{{ rawJson(stepSides.after.meta) }}</pre>
                  <component
                    :is="stepValueComponent"
                    v-else
                    :value="stepSides.after.meta"
                  />
                </div>
                <h4 class="mt-1 text-[10px] uppercase text-gray-400">Variables</h4>
                <div
                  data-testid="run-step-after-variables"
                  class="mt-0.5 max-h-32 overflow-auto rounded border border-gray-200 bg-white p-1.5"
                >
                  <pre v-if="stepView === 'raw'" class="font-mono">{{ rawJson(stepSides.after.variables) }}</pre>
                  <component
                    :is="stepValueComponent"
                    v-else
                    :value="stepSides.after.variables"
                  />
                </div>
                </template>
                <p v-else data-testid="run-step-after-empty" class="mt-1 text-gray-500">
                  Not captured.
                </p>
              </div>
            </div>

          </template>
          <p v-else data-testid="run-step-empty" class="text-gray-500">
            No trace for this step (launch the run with tracing enabled).
          </p>
        </div>
      </aside>
    </div>

    <RunInspectDrawer :doc="doc" :open="inspectOpen" @close="inspectOpen = false" />
  </div>
</template>
