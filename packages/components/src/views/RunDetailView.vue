<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { type InspectDocument, fetchInspect } from '../lib/chrome-api'
import { stateColor, stateLabel } from '../lib/contract'
import {
  checkpointSummary,
  filterLogLines,
  flattenCheckpoint,
  formatElapsed,
  inspectToMarkdown,
  isReachedState,
  prettyJson,
} from '../lib/run-detail'
import MarkdownLog from '../panes/MarkdownLog.vue'

/** Full run report tab: inspect document rendered as a Markdown page. */
const props = defineProps<{ runId: string }>()

const doc = ref<InspectDocument | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const copyMessage = ref('')
const inspectOpen = ref(false)
let loadSeq = 0
let copyTimer: ReturnType<typeof setTimeout> | undefined

const markdown = computed(() => (doc.value ? inspectToMarkdown(doc.value) : ''))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const checkpoint = computed(() => flattenCheckpoint(doc.value?.checkpoint))
const debug = computed(() => doc.value?.debug ?? null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const debugItem = computed(() => prettyJson(debug.value?.exchange.item))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const debugMeta = computed(() => prettyJson(debug.value?.exchange.meta))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const debugVariables = computed(() => prettyJson(debug.value?.exchange.variables))

const logFilter = ref('')
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | undefined

const filteredLog = computed(() => filterLogLines(doc.value?.logTail ?? [], logFilter.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const logEmpty = computed(
  () => (doc.value?.logTail.length ?? 0) > 0 && filteredLog.value.length === 0,
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const checkpointStats = computed(() => checkpointSummary(doc.value?.checkpoint))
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

async function load(): Promise<void> {
  const seq = ++loadSeq
  loading.value = true
  error.value = null
  try {
    const document = await fetchInspect(props.runId)
    if (seq !== loadSeq) return
    doc.value = document
    syncTick()
  } catch (err) {
    if (seq !== loadSeq) return
    doc.value = null
    error.value = err instanceof Error ? err.message : 'Failed to load run'
  } finally {
    if (seq === loadSeq) loading.value = false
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
    copyMessage.value = ''
    inspectOpen.value = false
    logFilter.value = ''
    void load()
  },
)

onMounted(() => {
  void load()
})

onBeforeUnmount(() => {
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
        <div class="flex items-center gap-2">
          <h1 class="truncate font-mono text-sm font-semibold text-gray-900">
            Run {{ doc?.runId ?? runId }}
          </h1>
          <span v-if="doc" class="text-xs font-medium uppercase" :class="stateColor(doc.state)">{{
            stateLabel(doc.state)
          }}</span>
        </div>
        <p v-if="doc" class="mt-0.5 truncate font-mono text-[11px] text-gray-500">
          {{ doc.pipelineId }}
          <template v-if="doc.startedAt">
            <span class="text-gray-300"> · </span>
            <span>{{ doc.startedAt }}</span>
            <span class="text-gray-300"> → </span>
            <span>{{ doc.updatedAt ?? 'now' }}</span>
          </template>
        </p>
        <p
          v-if="doc?.startedAt"
          class="mt-0.5 flex items-baseline gap-1.5 text-[11px] text-gray-500"
        >
          <span class="uppercase tracking-wide text-gray-400">Duration</span>
          <span
            data-testid="run-detail-duration"
            class="font-mono font-medium text-gray-700"
            :title="durationTitle"
            >{{ duration }}</span
          >
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span v-if="copyMessage" class="text-[11px] text-gray-500">{{ copyMessage }}</span>
        <button
          type="button"
          data-testid="run-detail-inspect"
          class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400 disabled:opacity-50"
          :disabled="!doc"
          :aria-expanded="inspectOpen"
          @click="inspectOpen = !inspectOpen"
        >
          Inspect
        </button>
        <button
          type="button"
          data-testid="run-detail-refresh"
          class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400"
          @click="load"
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
        @click="load"
      >
        Retry
      </button>
    </div>

    <div v-else-if="doc" class="min-h-0 flex-1 overflow-y-auto py-3">
      <section
        v-if="debug"
        data-testid="run-detail-debug"
        class="mb-3 rounded-md border border-amber-300 bg-amber-50/70 p-2 text-[11px]"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="font-semibold uppercase tracking-wide text-amber-700">Paused after step</h2>
          <span data-testid="run-detail-debug-at" class="font-mono text-[10px] text-gray-500">{{
            debug.at
          }}</span>
        </div>
        <p data-testid="run-detail-debug-step" class="mt-0.5 truncate font-mono text-gray-700">
          {{ debug.pipelineId }} · step {{ debug.stepIndex }} · exchange {{ debug.exchange.id }}
        </p>
        <div class="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3">
          <div class="min-w-0">
            <h3 class="font-semibold uppercase tracking-wide text-gray-500">Item</h3>
            <pre
              data-testid="run-detail-debug-item"
              class="mt-1 max-h-48 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
              >{{ debugItem }}</pre
            >
          </div>
          <div class="min-w-0">
            <h3 class="font-semibold uppercase tracking-wide text-gray-500">Meta</h3>
            <pre
              data-testid="run-detail-debug-meta"
              class="mt-1 max-h-48 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
              >{{ debugMeta }}</pre
            >
          </div>
          <div class="min-w-0">
            <h3 class="font-semibold uppercase tracking-wide text-gray-500">Variables</h3>
            <pre
              data-testid="run-detail-debug-variables"
              class="mt-1 max-h-48 overflow-auto rounded border border-amber-200 bg-white/70 p-1.5 font-mono text-gray-700"
              >{{ debugVariables }}</pre
            >
          </div>
        </div>
      </section>

      <section
        v-if="inspectOpen"
        data-testid="run-detail-inspect-panel"
        class="mb-3 rounded-md border border-gray-300 bg-gray-100/70 p-2 text-[11px]"
      >
        <div class="grid grid-cols-1 gap-2 md:grid-cols-3">
          <div data-testid="run-detail-inspect-checkpoint">
            <div class="flex items-baseline justify-between gap-2">
              <h2 class="font-semibold uppercase tracking-wide text-gray-500">Checkpoint</h2>
              <span
                v-if="checkpoint.length > 0"
                data-testid="run-detail-checkpoint-summary"
                class="font-mono text-[10px] text-gray-500"
                :title="`${checkpointStats.done} of ${checkpointStats.total} steps done`"
              >
                {{ checkpointStats.done }} / {{ checkpointStats.total }}
                <span v-if="checkpointStats.failed > 0" class="text-red-600">
                  · {{ checkpointStats.failed }} failed
                </span>
              </span>
            </div>
            <ul v-if="checkpoint.length > 0" class="mt-1 space-y-0.5 font-mono text-gray-700">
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
                <span class="w-14 shrink-0 text-[10px] uppercase text-gray-500">{{
                  step.state
                }}</span>
                <span class="truncate">{{ step.stepId }}</span>
                <span v-if="step.error" class="truncate text-red-600">— {{ step.error }}</span>
              </li>
            </ul>
            <p v-else class="mt-1 text-gray-500" data-testid="run-detail-checkpoint-empty">
              No checkpoint yet.
            </p>
          </div>

          <div data-testid="run-detail-inspect-dead-letters">
            <h2 class="font-semibold uppercase tracking-wide text-gray-500">Dead letters</h2>
            <ul v-if="doc.deadLetters.length > 0" class="mt-1 space-y-0.5 font-mono text-gray-700">
              <li v-for="(letter, index) in doc.deadLetters" :key="index">
                <span class="text-gray-500">{{ letter.stepId }}</span>
                {{ letter.error.name }}: {{ letter.error.message }}
              </li>
            </ul>
            <p v-else class="mt-1 text-gray-500">None.</p>
          </div>

          <div data-testid="run-detail-inspect-log" class="min-w-0">
            <div class="flex items-center justify-between gap-2">
              <h2 class="font-semibold uppercase tracking-wide text-gray-500">Log</h2>
              <input
                v-model="logFilter"
                type="search"
                data-testid="run-detail-log-filter"
                placeholder="Filter log…"
                aria-label="Filter log"
                class="w-28 rounded border border-gray-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-gray-700 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
              />
            </div>
            <pre
              v-if="filteredLog.length > 0"
              class="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-gray-700"
              >{{ filteredLog.join('\n') }}</pre
            >
            <p v-else-if="logEmpty" data-testid="run-detail-log-empty" class="mt-1 text-gray-500">
              No matching lines.
            </p>
            <p v-else class="mt-1 text-gray-500">No log lines.</p>
          </div>
        </div>
      </section>

      <MarkdownLog :markdown="markdown" />
    </div>
  </div>
</template>
