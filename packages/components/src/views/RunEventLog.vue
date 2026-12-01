<script setup lang="ts">
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onBeforeUpdate,
  onDeactivated,
  onMounted,
  ref,
} from 'vue'
import { TEXT, eventLevelColor } from '../lib/contract'
import { type ListWindow, windowedList } from '../lib/list-window'
import { prettyJson } from '../lib/run-detail'
import { subscribeRunEvents } from '../lib/run-event-stream'
import {
  LEVEL_FILTERS,
  type LevelFilter,
  type RunEventLine,
  filterEventLines,
  parseRunEventLine,
  runStateFromEvent,
  stepPatchFromEvent,
  trimEventLines,
} from '../lib/run-events'

/**
 * Event log (layout.md §10.10, right pane).
 *
 * Append-only view of the run's `events.jsonl`, streamed over one SSE connection owned by this
 * component: `onMounted`/`onActivated` open it, `onDeactivated`/`onBeforeUnmount` close it, so a
 * tab that is hidden or closed never holds a stream (§10.9 rule 7). A transport failure keeps the
 * last good rows on screen and shows the error row instead of clearing the list.
 *
 * Keys: `/` focuses the search field, `f` toggles follow-tail. Scrolling up unfollows; returning to
 * the bottom follows again.
 */
const props = defineProps<{ runId: string }>()

const emit = defineEmits<{
  /** Run state implied by a lifecycle event (`started` → `running`, `done` → `done`, …). */
  'run-state': [state: string]
  /** In-place step patch from a `step-done` / `failed` event. */
  'step-patch': [patch: { stepId: string; state: string }]
  /** Every parsed row, so the tab's item inspector can read pushed items without a second stream. */
  line: [line: RunEventLine]
  toast: [message: string]
}>()

const ROW_HEIGHT = 18
const OVERSCAN = 6

const lines = ref<RunEventLine[]>([])
const filter = ref<LevelFilter>('ALL')
const query = ref('')
const follow = ref(true)
const streamError = ref<string | null>(null)
const streamClosed = ref(false)
const expanded = ref<number | null>(null)
const listEl = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
const scrollTop = ref(0)

let stream: ReturnType<typeof subscribeRunEvents> | null = null
let activeRunId = ''
let seq = 0
/** Scroll position this component last set itself; the matching scroll event is not a user scroll. */
let programmaticTop = -1

const visible = computed(() => filterEventLines(lines.value, filter.value, query.value))
const listWindow = computed<ListWindow>(() => {
  const node = listEl.value
  const viewport = node?.clientHeight ?? 0
  return windowedList({
    total: visible.value.length,
    scrollTop: scrollTop.value,
    viewport,
    rowHeight: ROW_HEIGHT,
    overscan: OVERSCAN,
  })
})

const slice = computed(() => visible.value.slice(listWindow.value.start, listWindow.value.end))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const empty = computed(() => lines.value.length === 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const emptyText = computed(() => (streamClosed.value ? TEXT.noEvents : TEXT.loadingEvents))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const noMatches = computed(() => lines.value.length > 0 && visible.value.length === 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const summary = computed(() => {
  const hidden = lines.value.length - visible.value.length
  const parts = [`${lines.value.length} events`]
  if (hidden > 0) parts.push(`${hidden} hidden`)
  return parts.join(' · ')
})

/** Distance from the bottom; `0` while jsdom reports no layout, which keeps follow on. */
function distanceFromBottom(node: HTMLElement): number {
  return node.scrollHeight - node.scrollTop - node.clientHeight
}

function onScroll(): void {
  const node = listEl.value
  if (!node) return
  scrollTop.value = node.scrollTop
  if (node.scrollTop === programmaticTop) {
    programmaticTop = -1
    return
  }
  // Any upward scroll unfollows; landing back on the bottom re-arms it (§10.10 pause-on-scroll).
  follow.value = distanceFromBottom(node) <= ROW_HEIGHT
}

function scrollToBottom(): void {
  const node = listEl.value
  if (!node) return
  node.scrollTop = node.scrollHeight
  programmaticTop = node.scrollTop
  scrollTop.value = node.scrollTop
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleFollow(): void {
  follow.value = !follow.value
  if (follow.value) void scrollToBottom()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function chooseFilter(next: LevelFilter): void {
  filter.value = next
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clearQuery(): void {
  query.value = ''
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleRow(line: RunEventLine): void {
  expanded.value = expanded.value === line.seq ? null : line.seq
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function rowTitle(line: RunEventLine): string {
  return line.raw
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function rowClock(line: RunEventLine): string {
  return line.ts.length >= 19 ? line.ts.slice(11, 19) : '--:--:--'
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function prettyPayload(line: RunEventLine): string {
  return prettyJson(line.payload ?? line.raw)
}

async function copyRow(line: RunEventLine): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(line.raw)
    else throw new Error('clipboard unavailable')
    emit('toast', `Copied event #${line.seq}`)
  } catch {
    emit('toast', 'Error: Copy failed')
  }
}

/**
 * Append one streamed line and propagate its state effects.
 *
 * The list is never re-sorted: `seq` is arrival order, so a late event patches a row in place
 * instead of moving it (§10.10 "never reorder rows").
 */
function onLine(raw: string, id: number | null): void {
  const line = parseRunEventLine(raw, seq++, id)
  lines.value = trimEventLines([...lines.value, line])
  emit('line', line)
  const state = runStateFromEvent(line.type)
  if (state) emit('run-state', state)
  const patch = stepPatchFromEvent(line)
  if (patch) emit('step-patch', patch)
  if (follow.value) void nextTick(scrollToBottom)
}

function reset(): void {
  lines.value = []
  seq = 0
  expanded.value = null
  follow.value = true
}

function open(): void {
  // KeepAlive fires `activated` right after `mounted`: one connection per visible tab, never two.
  if (stream && activeRunId === props.runId) return
  if (activeRunId !== '' && activeRunId !== props.runId) reset()
  if (stream) close()
  activeRunId = props.runId
  streamError.value = null
  streamClosed.value = false
  stream = subscribeRunEvents(props.runId, {
    onLine: (frame) => onLine(frame.raw, frame.id),
    onStatus: (status, detail) => {
      streamError.value = status === 'error' ? (detail ?? 'stream error') : null
      streamClosed.value = status === 'closed'
    },
  })
}

function close(): void {
  stream?.close()
  stream = null
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function retryStream(): void {
  if (stream) stream.retry()
  else open()
}

function onKeydown(event: KeyboardEvent): void {
  const target = event.target
  const typing =
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  if (typing) return
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === '/') {
    event.preventDefault()
    searchEl.value?.focus()
  } else if (event.key === 'f') {
    event.preventDefault()
    toggleFollow()
  }
}

onBeforeUpdate(() => {
  if (props.runId !== activeRunId) open()
})

onMounted(open)

onBeforeUnmount(close)
onDeactivated(close)
onActivated(open)

window.addEventListener('keydown', onKeydown)
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <section data-testid="run-event-log" class="flex min-h-0 flex-col">
    <div class="flex shrink-0 flex-wrap items-center gap-1 pb-1">
      <h2 class="mr-auto text-[10px] font-semibold uppercase tracking-wide text-gray-500">
        Events
      </h2>
      <div
        class="inline-flex overflow-hidden rounded border border-gray-300 text-[10px]"
        role="group"
        aria-label="Event level filter"
        data-testid="run-event-levels"
      >
        <button
          v-for="level in LEVEL_FILTERS"
          :key="level"
          type="button"
          :data-testid="`run-event-level-${level}`"
          class="px-1.5 py-0.5 font-medium"
          :class="
            filter === level
              ? 'bg-gray-200 text-gray-900'
              : 'bg-white text-gray-600 hover:bg-gray-100'
          "
          :aria-pressed="filter === level"
          @click="chooseFilter(level)"
        >
          {{ level }}
        </button>
      </div>
      <input
        ref="searchEl"
        v-model="query"
        type="search"
        data-testid="run-event-search"
        placeholder="/ search"
        aria-label="Search events"
        class="w-28 rounded border border-gray-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-gray-700 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
      />
      <button
        type="button"
        data-testid="run-event-follow"
        class="rounded border px-1.5 py-0.5 text-[10px] font-medium"
        :class="
          follow
            ? 'border-blue-300 bg-blue-50 text-blue-700'
            : 'border-gray-300 bg-white text-gray-600 hover:border-gray-400'
        "
        :aria-pressed="follow"
        title="Follow tail (f)"
        @click="toggleFollow"
      >
        f
      </button>
      <span data-testid="run-event-summary" class="font-mono text-[10px] text-gray-500">{{
        summary
      }}</span>
    </div>

    <div
      ref="listEl"
      data-testid="run-event-list"
      class="min-h-0 flex-1 overflow-auto rounded border border-gray-200 bg-white font-mono text-[11px]"
      @scroll="onScroll"
    >
      <div aria-hidden="true" :style="{ height: `${listWindow.topPad}px` }" />
      <template v-for="line in slice" :key="line.seq">
        <div
          :data-testid="`run-event-row-${line.seq}`"
          class="flex items-start gap-1.5 border-b border-gray-100 px-1.5 leading-[18px] last:border-b-0 hover:bg-gray-50"
          :title="rowTitle(line)"
        >
          <button
            type="button"
            :data-testid="`run-event-expand-${line.seq}`"
            class="shrink-0 text-gray-400 hover:text-gray-700"
            :aria-expanded="expanded === line.seq"
            aria-label="Toggle event payload"
            @click="toggleRow(line)"
          >
            <span
              aria-hidden="true"
              class="inline-block transition-transform"
              :class="expanded === line.seq ? 'rotate-90' : ''"
              >&#8250;</span
            >
          </button>
          <span class="shrink-0 text-gray-400">{{ rowClock(line) }}</span>
          <span class="w-12 shrink-0 uppercase" :class="eventLevelColor(line.level)">{{
            line.level
          }}</span>
          <span class="min-w-0 flex-1 whitespace-pre-wrap break-words text-gray-700">{{
            line.text
          }}</span>
          <button
            type="button"
            :data-testid="`run-event-copy-${line.seq}`"
            class="shrink-0 text-[10px] text-gray-400 hover:text-gray-700"
            title="Copy raw line"
            @click="copyRow(line)"
          >
            copy
          </button>
        </div>
        <pre
          v-if="expanded === line.seq"
          :data-testid="`run-event-payload-${line.seq}`"
          class="whitespace-pre-wrap break-words bg-gray-50 px-3 py-1 text-[10px] text-gray-600"
          >{{ prettyPayload(line) }}</pre
        >
      </template>
      <div aria-hidden="true" :style="{ height: `${listWindow.bottomPad}px` }" />
      <p
        v-if="empty && !streamError"
        data-testid="run-event-empty"
        class="px-2 py-1 text-gray-500"
      >
        {{ emptyText }}
      </p>
      <p v-else-if="noMatches" data-testid="run-event-none" class="px-2 py-1 text-gray-500">
        {{ TEXT.noMatchingEvents }}
      </p>
      <p
        v-if="streamError"
        data-testid="run-event-error"
        class="flex items-center gap-2 border-t border-red-200 bg-red-50 px-2 py-1 text-red-600"
      >
        <span class="min-w-0 flex-1 truncate" :title="streamError">{{ streamError }}</span>
        <button
          type="button"
          data-testid="run-event-retry"
          class="underline hover:opacity-80"
          @click="retryStream"
        >
          Retry
        </button>
      </p>
    </div>
  </section>
</template>
