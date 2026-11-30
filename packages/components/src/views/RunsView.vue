<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { type RunInfo, listRuns, pauseRun, resumeRun } from '../lib/api'
import { BUTTONS, TEXT, stateColor, stateLabel } from '../lib/contract'
import { readListCache, writeListCache } from '../lib/list-cache'
import { isOffline } from '../lib/online'
import {
  type LiveRun,
  liveTier,
  mergeLiveRuns,
  onLiveState,
  reconcileRuns,
  subscribeLiveRuns,
} from '../lib/transport/live-runs'

/**
 * Timer fallback cadence (layout.md §6: 3 s while any run is live, 30 s when nothing is). The
 * live transport covers both tiers above `offline`; these timers only run when it gave up.
 */
const ACTIVE_POLL_MS = 3_000
const IDLE_POLL_MS = 30_000

/**
 * Row contract shared with `PipelinesView` (`pipelines-list`): both lists are one family, so the
 * token string must stay byte-identical across the two files (36 px row, same padding/border/hover).
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const ROW_CLASS =
  'flex h-9 items-center justify-between gap-2 rounded-md border border-gray-300 bg-gray-100/70 px-2.5 py-1.5 hover:border-gray-400 transition-colors'

const emit = defineEmits<{
  toast: [message: string]
  'open-run': [runId: string]
  'open-pipelines': []
}>()

// §6 keeps `Pipelines` as a jump link, so the contract sentence is split rather than retyped here.
// biome-ignore lint/correctness/noUnusedVariables: used in template
const [noRunsLead = '', noRunsTail = ''] = TEXT.noRuns.split('Pipelines')

const runs = ref<RunInfo[]>([])

/**
 * A project can accumulate thousands of runs; rendering every row eagerly is the second-largest
 * DOM holder after kept-alive tabs. Cap the page and let the user reveal the rest.
 */
const PAGE_SIZE = 50
const visibleLimit = ref(PAGE_SIZE)
const visibleRuns = computed(() => runs.value.slice(0, visibleLimit.value))
const hiddenRunCount = computed(() => Math.max(0, runs.value.length - visibleRuns.value.length))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const nextRunPageSize = computed(() => Math.min(hiddenRunCount.value, PAGE_SIZE))

// biome-ignore lint/correctness/noUnusedVariables: used in template
function showMoreRuns(): void {
  visibleLimit.value += PAGE_SIZE
}
// §6 has no Runs loading string, so the body stays blank until the first fetch settles: showing the
// empty state while in flight would flash "No runs yet" at every tab switch.
const loaded = ref(false)
/** ISO time of the cached rows on screen; `null` while the list is live (T401). */
const staleAt = ref<string | null>(null)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const staleLabel = computed(() =>
  staleAt.value ? new Date(staleAt.value).toLocaleTimeString() : null,
)
let timer: ReturnType<typeof setTimeout> | undefined
let unwatchLive: (() => void) | undefined
let unwatchState: (() => void) | undefined

/** Test-id-safe fragment, same rule as the tab strip (`TabStrip.vue`). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

function isLive(run: RunInfo): boolean {
  return run.state === 'running' || run.state === 'paused'
}

function schedule(): void {
  clearTimeout(timer)
  // Hidden tab: no polling; the visibilitychange listener restarts it.
  if (document.hidden) return
  // Above `offline` the live transport pushes snapshots; timers would double the work.
  if (liveTier() !== 'offline') return
  timer = setTimeout(refresh, runs.value.some(isLive) ? ACTIVE_POLL_MS : IDLE_POLL_MS)
}

async function refresh(): Promise<void> {
  const next = await listRuns()
  if (next) {
    runs.value = reconcileRuns(runs.value, next)
    writeListCache('runs', next)
    staleAt.value = null
  } else if (runs.value.length === 0) {
    // Offline with nothing on screen: fall back to the last known rows (T401).
    const cached = readListCache<RunInfo[]>('runs')
    if (cached) {
      runs.value = reconcileRuns(runs.value, cached.data)
      staleAt.value = cached.at
    }
  }
  loaded.value = true
  schedule()
}

/**
 * A snapshot is authoritative for ids/states, but `/api/runs` alone carries the display label,
 * so known rows keep their metadata and an id seen for the first time refreshes the list once
 * (T449/T464) instead of leaving the row unlabelled until the next mount.
 */
function applyLive(next: LiveRun[]): void {
  const known = new Set(runs.value.map((run) => run.id))
  runs.value = mergeLiveRuns(runs.value, next, (run) => ({
    id: run.id,
    state: run.state,
    ...(run.started === undefined ? {} : { started: run.started }),
  }))
  loaded.value = true
  if (next.some((run) => !known.has(run.id))) void refresh()
  schedule()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function act(
  runId: string,
  request: (id: string) => Promise<void>,
  label: string,
): Promise<void> {
  if (isOffline.value) return
  try {
    await request(runId)
    emit('toast', `Run ${runId} ${label}`)
    await refresh()
  } catch (err) {
    emit('toast', `Error: ${err instanceof Error ? err.message : 'Unknown'}`)
  }
}

function onVisibilityChange(): void {
  if (document.hidden) clearTimeout(timer)
  else void refresh()
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
  unwatchLive = subscribeLiveRuns(applyLive)
  unwatchState = onLiveState(() => schedule())
  void refresh()
})

onBeforeUnmount(() => {
  clearTimeout(timer)
  unwatchLive?.()
  unwatchState?.()
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
  <div data-testid="runs-view">
    <div v-if="!loaded" data-testid="runs-loading" aria-busy="true"></div>

    <div v-else-if="runs.length === 0" class="text-gray-600 text-sm" data-testid="runs-empty">
      {{ noRunsLead }}<button
        class="underline text-blue-400 hover:opacity-80"
        data-testid="runs-open-pipelines"
        @click="emit('open-pipelines')"
      >Pipelines</button>{{ noRunsTail }}
    </div>

    <template v-else>
      <p
        v-if="staleLabel"
        data-testid="runs-stale"
        class="mb-1 text-[11px] text-amber-700"
      >
        Showing cached data from {{ staleLabel }}.
      </p>
      <ul class="space-y-1" data-testid="runs-list">
        <li
          v-for="run in visibleRuns"
          :key="run.id"
          :class="[ROW_CLASS, '[content-visibility:auto] [contain-intrinsic-size:auto_36px]']"
          :data-testid="`run-row-${slug(run.id)}`"
          @click="emit('open-run', run.id)"
        >
        <div class="flex min-w-0 flex-1 flex-col justify-center">
          <div class="flex min-w-0 items-center gap-1.5">
            <code class="block min-w-0 truncate font-mono text-xs leading-[1.1] text-gray-800">{{
              run.id
            }}</code>
            <span
              class="shrink-0 rounded border border-gray-300 bg-white px-1 py-px text-[10px] font-medium uppercase leading-none"
              :class="stateColor(run.state)"
            >{{ stateLabel(run.state) }}</span>
          </div>
          <span v-if="run.started" class="mt-0.5 block truncate text-[10px] leading-none text-gray-500">{{
            run.started
          }}</span>
        </div>
        <div class="ml-4 flex shrink-0 items-center gap-2">
          <span
            v-if="run.pipelineName"
            class="max-w-[10rem] truncate font-mono text-[11px] leading-none text-gray-500"
            :title="run.pipelineFile ?? run.pipelineName"
            data-testid="run-pipeline-name"
          >{{ run.pipelineName }}</span>
          <button
            v-if="run.state === 'running'"
            class="shrink-0 rounded-md bg-yellow-400 px-2 py-1 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
            :data-testid="`run-pause-${slug(run.id)}`"
            :disabled="isOffline"
            :title="isOffline ? 'Offline: the server is unreachable' : undefined"
            @click.stop="act(run.id, pauseRun, 'paused')"
          >
            {{ BUTTONS.pause }}
          </button>
          <button
            v-if="run.state === 'paused'"
            class="shrink-0 rounded-md bg-green-400 px-2 py-1 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
            :data-testid="`run-resume-${slug(run.id)}`"
            :disabled="isOffline"
            :title="isOffline ? 'Offline: the server is unreachable' : undefined"
            @click.stop="act(run.id, resumeRun, 'resumed')"
          >
            {{ BUTTONS.resume }}
          </button>
        </div>
        </li>
      </ul>
      <div v-if="hiddenRunCount > 0" class="mt-1 flex justify-center">
        <button
          type="button"
          data-testid="runs-show-more"
          class="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
          @click="showMoreRuns"
        >
          Show {{ nextRunPageSize }} more ({{ hiddenRunCount }} hidden)
        </button>
      </div>
    </template>
  </div>
</template>
