<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import DrawerSizeToggle from '../components/DrawerSizeToggle.vue'
import ExchangeContextView from '../components/ExchangeContextView.vue'
import { RUN_LOG_LEVELS, type RunLogLevel, readRunLogLevel, writeRunLogLevel } from '../lib/api'
import { type InspectCheckpointNode, type InspectDocument, fetchInspect } from '../lib/chrome-api'
import { stateColor, stateLabel } from '../lib/contract'
import { useDrawerSize } from '../lib/drawer-size'
import { copyText } from '../lib/notifications'
import {
  type FlattenedCheckpointStep,
  type RunDetailInfo,
  debugSides,
  fetchRunInfo,
} from '../lib/run-detail'
import { type LiveRun, liveTier, onLiveState, subscribeLiveRuns } from '../lib/transport/live-runs'
import type { RunDrawerHandle } from './types'

/** Timer fallback cadence while the transport is `offline` and the run is pending or running. */
const POLL_MS = 1_000

/**
 * The drawer owns its visibility (T469): App calls the exposed `open()` with the run to show, so
 * nothing reacts to an `open`/`runId` prop. `pending` is the eager open — `startRun` is in flight
 * and no run id exists yet, so the body renders the waiting skeleton.
 */
const visible = ref(false)
const runId = ref<string | null>(null)
const pending = ref(false)

const emit = defineEmits<{
  close: []
  'open-details': [runId: string]
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('run')

const run = ref<RunDetailInfo | null>(null)
const inspect = ref<InspectDocument | null>(null)
const checkedAt = ref<number | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const copied = ref(false)
/** Sticky studio preference: minimum level kept by the next run's logger (T459). */
const logLevel = ref<RunLogLevel | ''>(readRunLogLevel() ?? '')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const RUN_LOG_LEVEL_LABELS: Readonly<Record<RunLogLevel, string>> = {
  debug: 'Debug',
  info: 'Info',
  warn: 'Warn',
  error: 'Error',
  silent: 'Silent',
}
let timer: ReturnType<typeof setTimeout> | undefined
let sequence = 0
let unwatchLive: (() => void) | undefined
let unwatchState: (() => void) | undefined
/** Last `rev` this drawer refetched for; a snapshot with the same rev changes nothing. */
let liveRev: string | null = null

// biome-ignore lint/correctness/noUnusedVariables: used in template
const heading = computed(() => (runId.value ? `Run ${shortId(runId.value)}` : 'Run'))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const elapsed = computed(() =>
  run.value?.startedAt ? formatElapsed(run.value.startedAt, checkedAt.value ?? Date.now()) : '—',
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const steps = computed(() =>
  flattenCheckpoint(run.value?.checkpoint ?? inspect.value?.checkpoint ?? null),
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const debug = computed(() => inspect.value?.debug ?? null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const logCount = computed<number | null>(
  () => run.value?.logTail?.length ?? inspect.value?.logTail.length ?? null,
)
/** Replay-to-step stop: the exchange entering and leaving the paused step. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const pausedSides = computed(() => (debug.value ? debugSides(debug.value) : {}))
/** Nothing to render yet: an eager open or the first summary fetch still in flight. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const showSkeleton = computed(() => pending.value || (loading.value && run.value === null))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const pausedStepName = computed(() => {
  // `step` is a name on legacy snapshots and a `{ stepId, name, index, type }` record on new ones.
  const step: unknown = debug.value?.step
  if (typeof step === 'string') return step
  if (step !== null && typeof step === 'object') {
    const name = (step as { name?: unknown }).name
    if (typeof name === 'string') return name
  }
  return null
})

function shortId(value: string): string {
  return value.slice(0, 8)
}

function flattenCheckpoint(
  node: InspectCheckpointNode | null | undefined,
  depth = 0,
  out: FlattenedCheckpointStep[] = [],
): FlattenedCheckpointStep[] {
  if (!node) return out
  out.push({
    depth,
    stepId: node.stepId,
    state: node.state,
    ...(node.error === undefined ? {} : { error: node.error }),
  })
  for (const child of node.children ?? []) flattenCheckpoint(child, depth + 1, out)
  return out
}

function formatElapsed(startIso: string, now = Date.now()): string {
  const start = new Date(startIso).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(now)) return '—'

  const totalSeconds = Math.max(0, Math.floor((now - start) / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`

  const seconds = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) return `${totalMinutes}m ${pad(seconds)}s`

  const minutes = totalMinutes % 60
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) return `${totalHours}h ${pad(minutes)}m ${pad(seconds)}s`

  const hours = totalHours % 24
  return `${Math.floor(totalHours / 24)}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copyError(): Promise<void> {
  if (!error.value) return
  const ok = await copyText(error.value)
  copied.value = ok
  if (ok) {
    setTimeout(() => {
      copied.value = false
    }, 1500)
  }
}

function close(): void {
  if (!visible.value) return
  visible.value = false
  pending.value = false
  stopPolling()
  detachLive()
  emit('close')
}

/**
 * Show one run. A new `runId` drops the previous body (the old run stays reachable through its
 * tab); `pending: true` keeps the skeleton until the start request names the run.
 */
function open(payload: { runId?: string | null; pending?: boolean } = {}): void {
  const nextRunId = payload.runId ?? null
  const previousRunId = runId.value
  stopPolling()
  detachLive()
  sequence += 1
  runId.value = nextRunId
  pending.value = payload.pending === true
  if (previousRunId !== nextRunId || run.value?.id !== nextRunId) {
    run.value = null
    inspect.value = null
    checkedAt.value = null
    error.value = null
  }
  visible.value = true
  attachLive()
  void load()
}

defineExpose<RunDrawerHandle>({ open, close })

// biome-ignore lint/correctness/noUnusedVariables: used in template
function openDetails(): void {
  if (runId.value) emit('open-details', runId.value)
}

function stopPolling(): void {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
}

function isLive(state: string | undefined): boolean {
  return state === 'running' || state === 'pending'
}

function schedule(): void {
  stopPolling()
  // Live snapshots drive the drawer above `offline`; the timer exists only as the last resort.
  if (liveTier() !== 'offline') return
  if (!visible.value || !isLive(run.value?.state)) return
  timer = setTimeout(() => void load(), POLL_MS)
}

/** One pushed snapshot: refetch only when this run's files changed since the last refetch. */
function onLiveRuns(next: LiveRun[]): void {
  if (!visible.value) return
  const id = runId.value?.trim()
  if (!id) return
  const entry = next.find((row) => row.id === id)
  if (entry === undefined || entry.rev === liveRev) return
  liveRev = entry.rev
  void load()
}

function attachLive(): void {
  if (unwatchLive !== undefined) return
  liveRev = null
  unwatchLive = subscribeLiveRuns(onLiveRuns)
  unwatchState = onLiveState(() => schedule())
  schedule()
}

function detachLive(): void {
  unwatchLive?.()
  unwatchState?.()
  unwatchLive = undefined
  unwatchState = undefined
  liveRev = null
}

async function loadInspect(id: string, seq: number): Promise<void> {
  try {
    const doc = await fetchInspect(id)
    if (seq !== sequence || !visible.value) return
    inspect.value = doc
  } catch {
    // The summary remains useful when the inspect endpoint is unavailable.
  }
}

async function load(): Promise<void> {
  const id = runId.value?.trim()
  if (!visible.value || !id) return

  const seq = ++sequence
  loading.value = run.value === null
  let shouldPoll = false

  try {
    const info = await fetchRunInfo(id)
    if (seq !== sequence || !visible.value) return
    run.value = info
    checkedAt.value = Date.now()
    error.value = null
    shouldPoll = isLive(info.state)
    // Also refetch when the run settles: a replay-to-step run pauses, and its debug snapshot
    // only exists after that, so the drawer must not wait for a reopen to show it.
    if (!shouldPoll || info.checkpoint === undefined || info.logTail === undefined) {
      void loadInspect(id, seq)
    }
  } catch (err) {
    if (seq !== sequence || !visible.value) return
    error.value = err instanceof Error ? err.message : 'Failed to load run'
  } finally {
    if (seq === sequence) {
      loading.value = false
      if (shouldPoll) schedule()
      else stopPolling()
    }
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (!visible.value) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
  }
}

/** Sticky preference: the select's change is the only writer, so no watcher mirrors it (T459). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function persistLogLevel(): void {
  writeRunLogLevel(logLevel.value === '' ? null : logLevel.value)
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  sequence += 1
  stopPolling()
  detachLive()
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div v-if="visible">
    <div
      data-testid="run-drawer-backdrop"
      class="fixed inset-0 z-30 bg-gray-900/20"
      aria-hidden="true"
      @click="close"
    />

    <aside
      class="fixed inset-y-0 right-0 z-40 flex flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
      :class="widthClass"
      role="dialog"
      aria-modal="true"
      :aria-label="heading"
      :data-phase="run?.state ?? (showSkeleton ? 'pending' : 'unknown')"
    >
      <header class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3">
        <span class="min-w-0 truncate text-xs font-semibold uppercase tracking-wide text-gray-600">{{
          heading
        }}</span>
        <div class="flex shrink-0 items-center gap-1">
          <DrawerSizeToggle :size="size" @update:size="setSize" />
          <button
            type="button"
            data-testid="run-drawer-close"
            aria-label="Close run drawer"
            title="Close (Esc)"
            class="flex h-7 w-7 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
            @click="close"
          >
            <span aria-hidden="true">&times;</span>
          </button>
        </div>
      </header>

      <div
        data-testid="run-drawer"
        class="min-h-0 flex-1 overflow-y-auto px-3 py-3"
        :aria-busy="showSkeleton"
      >
        <div v-if="showSkeleton" data-testid="run-drawer-loading">
          <p
            data-testid="run-drawer-pending"
            class="mb-2 flex items-center gap-2 text-[11px] text-gray-500"
          >
            <span
              class="h-3 w-3 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600"
              aria-hidden="true"
            />
            {{ pending ? 'Starting run…' : 'Waiting for the run to start…' }}
          </p>
          <div class="space-y-2">
            <div class="h-4 w-2/3 animate-pulse rounded bg-gray-200" />
            <div class="h-3 w-full animate-pulse rounded bg-gray-200" />
            <div class="h-16 w-full animate-pulse rounded bg-gray-200" />
          </div>
        </div>

        <div
          v-else-if="error"
          class="rounded border border-red-300 bg-red-50 px-2 py-2 text-[11px] text-red-600"
          data-testid="run-drawer-error"
        >
          <span class="block break-words">{{ error }}</span>
          <div class="mt-1 flex items-center gap-2">
            <button
              type="button"
              data-testid="run-drawer-error-copy"
              class="underline hover:opacity-80"
              @click="copyError"
            >
              {{ copied ? 'Copied' : 'Copy' }}
            </button>
            <button type="button" class="underline hover:opacity-80" @click="load()">Retry</button>
          </div>
        </div>

        <template v-else-if="run">
          <dl class="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1 text-[11px]">
            <dt class="text-gray-500">State</dt>
            <dd class="font-medium uppercase" :class="stateColor(run.state)">
              {{ stateLabel(run.state) }}
            </dd>
            <dt class="text-gray-500">Pipeline</dt>
            <dd class="truncate font-mono text-gray-800">{{ run.pipelineId ?? '—' }}</dd>
            <dt class="text-gray-500">Started</dt>
            <dd class="truncate font-mono text-gray-600">{{ run.startedAt ?? '—' }}</dd>
            <dt class="text-gray-500">Updated</dt>
            <dd class="truncate font-mono text-gray-600">{{ run.updatedAt ?? '—' }}</dd>
            <dt class="text-gray-500">Elapsed</dt>
            <dd class="font-mono text-gray-800">{{ elapsed }}</dd>
            <dt class="text-gray-500">Log lines</dt>
            <dd class="font-mono text-gray-800">{{ logCount ?? '—' }}</dd>
          </dl>

          <p
            v-if="debug"
            data-testid="run-drawer-debug"
            class="mt-3 truncate rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-800"
            :title="`${debug.pipelineId} · step ${debug.stepIndex} · ${debug.at}`"
          >
            Paused after step {{ debug.stepIndex }} of {{ debug.pipelineId }}
            <span v-if="pausedStepName" class="font-mono">· {{ pausedStepName }}</span>
          </p>

          <section
            v-if="debug"
            data-testid="run-drawer-paused"
            class="mt-2 space-y-2 rounded border border-amber-200 bg-amber-50/40 p-2"
          >
            <div>
              <h4 class="text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                Before (input)
              </h4>
              <div class="mt-1">
                <ExchangeContextView
                  v-if="pausedSides.before"
                  :exchange="pausedSides.before"
                  side="before"
                  test-id="run-drawer-step-before"
                />
                <p
                  v-else
                  data-testid="run-drawer-step-before-empty"
                  class="rounded border border-amber-200 bg-white p-1.5 text-[11px] text-gray-500"
                >
                  Not captured by this snapshot.
                </p>
              </div>
            </div>
            <div>
              <h4 class="text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                After (output)
              </h4>
              <div class="mt-1">
                <ExchangeContextView
                  v-if="pausedSides.after"
                  :exchange="pausedSides.after"
                  side="after"
                  test-id="run-drawer-step-after"
                />
                <p
                  v-else
                  data-testid="run-drawer-step-after-empty"
                  class="rounded border border-amber-200 bg-white p-1.5 text-[11px] text-gray-500"
                >
                  Not captured by this snapshot.
                </p>
              </div>
            </div>
          </section>

          <section class="mt-3 border-t border-gray-200 pt-2">
            <h3 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
              Checkpoint
            </h3>
            <ul v-if="steps.length > 0" class="mt-1 space-y-0.5 font-mono text-[11px]">
              <li
                v-for="(step, index) in steps"
                :key="`${step.depth}:${step.stepId}:${index}`"
                class="truncate"
                :style="{ paddingLeft: `${step.depth * 12}px` }"
              >
                <span class="text-gray-400">{{ step.state }}</span>
                <span class="ml-1 text-gray-700">{{ step.stepId }}</span>
                <span v-if="step.error" class="ml-1 text-red-500">{{ step.error }}</span>
              </li>
            </ul>
            <p v-else class="mt-1 text-[11px] text-gray-500">No checkpoint yet.</p>
          </section>

          <p class="mt-3 border-t border-gray-200 pt-2 font-mono text-[10px] text-gray-500">
            Last log tail: {{ logCount ?? 0 }} line{{ logCount === 1 ? '' : 's' }}
          </p>
        </template>
      </div>

      <footer class="shrink-0 border-t border-gray-300 px-3 py-2">
        <div class="mb-2" data-testid="run-drawer-log-level-row">
          <label
            class="flex items-center justify-between gap-2 text-[11px] text-gray-600"
            title="Applies to runs started from the studio"
          >
            <span class="whitespace-nowrap">Next run log level</span>
            <select
              v-model="logLevel"
              data-testid="run-drawer-log-level"
              class="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[11px] text-gray-800 focus:border-gray-400 focus:outline-none"
              @change="persistLogLevel"
            >
              <option value="">Default</option>
              <option v-for="level in RUN_LOG_LEVELS" :key="level" :value="level">
                {{ RUN_LOG_LEVEL_LABELS[level] }}
              </option>
            </select>
          </label>
          <p class="mt-0.5 text-[10px] text-gray-500" data-testid="run-drawer-log-level-hint">
            Applies to runs started from the studio.
          </p>
        </div>
        <button
          type="button"
          data-testid="run-drawer-details"
          class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400"
          :disabled="!runId"
          @click="openDetails"
        >
          Details
        </button>
      </footer>
    </aside>
  </div>
</template>
