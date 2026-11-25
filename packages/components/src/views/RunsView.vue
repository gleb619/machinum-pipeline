<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { type RunInfo, listRuns, pauseRun, resumeRun } from '../lib/api'
import { BUTTONS, TEXT, stateColor, stateLabel } from '../lib/contract'

/** Refresh cadence (layout.md §6): 3 s while any run is live, 30 s when nothing is. */
const ACTIVE_POLL_MS = 3_000
const IDLE_POLL_MS = 30_000

const emit = defineEmits<{
  toast: [message: string]
  'open-run': [runId: string]
  'open-pipelines': []
}>()

// §6 keeps `Pipelines` as a jump link, so the contract sentence is split rather than retyped here.
// biome-ignore lint/correctness/noUnusedVariables: used in template
const [noRunsLead = '', noRunsTail = ''] = TEXT.noRuns.split('Pipelines')

const runs = ref<RunInfo[]>([])
// §6 has no Runs loading string, so the body stays blank until the first fetch settles: showing the
// empty state while in flight would flash "No runs yet" at every tab switch.
const loaded = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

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
  timer = setTimeout(refresh, runs.value.some(isLive) ? ACTIVE_POLL_MS : IDLE_POLL_MS)
}

async function refresh(): Promise<void> {
  const next = await listRuns()
  if (next) runs.value = next
  loaded.value = true
  schedule()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function act(
  runId: string,
  request: (id: string) => Promise<void>,
  label: string,
): Promise<void> {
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
  void refresh()
})

onBeforeUnmount(() => {
  clearTimeout(timer)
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

    <ul v-else class="space-y-2" data-testid="runs-list">
      <li
        v-for="run in runs"
        :key="run.id"
        class="flex items-center justify-between rounded-lg border border-gray-300 bg-gray-100/70 px-4 py-3 hover:border-gray-400 transition-colors"
        :data-testid="`run-row-${slug(run.id)}`"
        @click="emit('open-run', run.id)"
      >
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <code class="text-sm text-gray-800 font-mono truncate">{{ run.id }}</code>
            <span class="text-xs font-medium uppercase" :class="stateColor(run.state)">{{
              stateLabel(run.state)
            }}</span>
          </div>
          <span v-if="run.started" class="text-xs text-gray-500 mt-0.5 block">{{ run.started }}</span>
        </div>
        <div class="flex gap-2 ml-4 shrink-0">
          <button
            v-if="run.state === 'running'"
            class="rounded-md bg-yellow-400 px-3 py-1.5 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
            :data-testid="`run-pause-${slug(run.id)}`"
            @click.stop="act(run.id, pauseRun, 'paused')"
          >
            {{ BUTTONS.pause }}
          </button>
          <button
            v-if="run.state === 'paused'"
            class="rounded-md bg-green-400 px-3 py-1.5 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
            :data-testid="`run-resume-${slug(run.id)}`"
            @click.stop="act(run.id, resumeRun, 'resumed')"
          >
            {{ BUTTONS.resume }}
          </button>
        </div>
      </li>
    </ul>
  </div>
</template>
