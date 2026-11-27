<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { stateColor, stateLabel } from '../lib/contract'
import {
  type ScriptLine,
  type ScriptRunSnapshot,
  readScriptRun,
  stopScript,
} from '../lib/scripts-api'

/** Poll cadence while the child is alive (brief: 700 ms). */
const POLL_MS = 700
/** Client-side cap; the server keeps 5000, the DOM only needs a tail. */
const LINE_CAP = 2000
/** "Pinned" tolerance: the user counts as at the bottom within 32 px. */
const PIN_SLACK_PX = 32

const props = defineProps<{ scriptRunId: string }>()

const run = ref<ScriptRunSnapshot | null>(null)
/** Accumulated tail across polls (the server sends only `seq > since`). */
const lines = ref<ScriptLine[]>([])
const since = ref(0)
const error = ref<string | null>(null)
const stopping = ref(false)
const scroller = ref<HTMLElement | null>(null)

let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
/** The first poll is mount-time output: never auto-scroll for it. */
let firstLoad = true

const isRunning = computed(() => run.value?.status === 'running')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const statusLabel = computed(() => (run.value === null ? 'LOADING' : stateLabel(run.value.status)))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const statusColor = computed(() => stateColor(run.value?.status ?? 'loading'))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const exitLabel = computed(() => {
  const current = run.value
  if (current === null || current.status === 'running') return ''
  return `exit ${current.exitCode ?? '—'}`
})

function stopPolling(): void {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

function schedule(): void {
  stopPolling()
  if (disposed) return
  timer = setTimeout(() => {
    timer = undefined
    void poll()
  }, POLL_MS)
}

function isPinned(): boolean {
  const node = scroller.value
  if (node === null) return true
  return node.scrollHeight - node.scrollTop - node.clientHeight < PIN_SLACK_PX
}

function scrollToBottom(): void {
  const node = scroller.value
  if (node !== null) node.scrollTop = node.scrollHeight
}

/** Merge one snapshot: drop already-seen seqs (the stop route replies `since = 0`). */
function apply(snapshot: ScriptRunSnapshot): void {
  const fresh = snapshot.lines.filter((line) => line.seq > since.value)
  run.value = snapshot
  since.value = snapshot.nextSince
  if (fresh.length > 0) lines.value = [...lines.value, ...fresh].slice(-LINE_CAP)
}

async function poll(): Promise<void> {
  const pinned = !firstLoad && isPinned()
  try {
    const snapshot = await readScriptRun(props.scriptRunId, since.value)
    if (disposed) return
    apply(snapshot)
    firstLoad = false
    error.value = null
    if (pinned) {
      await nextTick()
      if (!disposed) scrollToBottom()
    }
    if (snapshot.status === 'running') schedule()
  } catch (err) {
    if (disposed) return
    error.value = err instanceof Error ? err.message : 'Failed to read script run'
    stopPolling()
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function refresh(): Promise<void> {
  stopPolling()
  await poll()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function stop(): Promise<void> {
  if (!isRunning.value) return
  stopping.value = true
  stopPolling()
  try {
    const snapshot = await stopScript(props.scriptRunId)
    if (disposed) return
    apply(snapshot)
    error.value = null
    if (snapshot.status === 'running') schedule()
  } catch (err) {
    if (disposed) return
    error.value = err instanceof Error ? err.message : 'Failed to stop script run'
  } finally {
    stopping.value = false
  }
}

onMounted(() => {
  void poll()
})

onUnmounted(() => {
  disposed = true
  stopPolling()
})
</script>

<template>
  <div class="flex h-full flex-col gap-2" data-testid="script-run-view">
    <div class="flex h-6 items-center justify-between gap-2" data-testid="script-run-header">
      <div class="flex min-w-0 items-center gap-2">
        <code class="truncate font-mono text-xs text-gray-800">{{
          run?.name ?? props.scriptRunId
        }}</code>
        <span
          data-testid="script-run-status"
          class="shrink-0 rounded border border-gray-300 bg-white px-1 py-px text-[10px] font-medium uppercase leading-none"
          :class="statusColor"
        >{{ statusLabel }}</span>
        <span v-if="exitLabel" class="shrink-0 text-[10px] leading-none text-gray-500">{{
          exitLabel
        }}</span>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          data-testid="script-run-refresh"
          class="h-6 rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 hover:bg-gray-100"
          @click="refresh"
        >
          Refresh
        </button>
        <button
          type="button"
          data-testid="script-run-stop"
          :disabled="!isRunning || stopping"
          class="h-6 rounded-md bg-red-400 px-2 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          @click="stop"
        >
          Stop
        </button>
      </div>
    </div>

    <div
      v-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="script-run-error"
    >
      {{ error }}
    </div>

    <div
      ref="scroller"
      data-testid="script-run-log"
      class="min-h-0 flex-1 overflow-auto rounded-md border border-gray-300 bg-gray-50 p-2 font-mono text-xs leading-[1.35]"
    >
      <div v-if="lines.length === 0" data-testid="script-run-empty" class="text-gray-500">
        Waiting for output…
      </div>
      <div
        v-for="line in lines"
        :key="line.seq"
        data-testid="script-run-line"
        class="whitespace-pre-wrap break-words"
        :class="line.stream === 'stderr' ? 'text-rose-400' : 'text-gray-800'"
      >{{ line.text }}</div>
    </div>
  </div>
</template>
