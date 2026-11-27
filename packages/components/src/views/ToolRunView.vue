<script setup lang="ts">
import { computed, ref } from 'vue'
import ValueViewModes from '../components/ValueViewModes.vue'
import type { ToolRunRequest, ToolRunResult } from '../lib/api'
import { runTool } from '../lib/api'
import { copyText } from '../lib/notifications'
import {
  type CachedToolRun,
  readCachedToolRun,
  rememberToolRun,
  rememberToolRunAlias,
  toolRunHistory,
} from '../lib/tool-run-cache'

/**
 * Standalone tool-run document (`tool:<id>` tab) and the graph drawer's phase-2 result body.
 *
 * The graph drawer invokes one tool through `POST /api/tools/run` (the `mt tool` code path) and
 * shows the result in place, then hands the same result to this view in a `tool:<id>` tab.
 * Everything here is read-only: the input exchange, the persisted output projection and the
 * tool's captured log lines, each copyable.
 *
 * One shared `ValueViewModes` renders the whole run (`{ input, output }`): Pretty is a merged
 * tree, Diff compares against a cached earlier call, Raw is JSON. The mode lives in
 * `settings.ui.views['tool-run']` (localStorage fallback), so it survives reloads and matches the
 * rest of the app. `compact` drops the page header for the drawer.
 *
 * A tab restored after a reload has no in-memory result. The request is persisted with the run
 * (see `lib/tool-run-cache`), so the empty state can offer a refresh instead of a dead end; the
 * refreshed result is aliased onto the old id so reloading that tab keeps working.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const TOOL_MODES = ['pretty', 'diff', 'raw'] as const

const props = defineProps<{
  result?: ToolRunResult | null
  /** Exchange the tool consumed; kept alongside the result because the API returns output only. */
  input?: unknown
  /** Drawer variant: no page header, output grows to fill the drawer. */
  compact?: boolean
  /** `tool:<id>` tab suffix, used to recover the request/result from the local cache. */
  toolRunId?: string | null
  /** In-memory request from the parent tab entry; falls back to the persisted cache. */
  request?: ToolRunRequest | null
}>()

const emit = defineEmits<{ toast: [message: string]; again: [] }>()

/** Fresh result produced by the Refresh action when the parent has no in-memory result. */
const localResult = ref<ToolRunResult | null>(null)
const refreshing = ref(false)
const refreshError = ref<string | null>(null)
/** User-picked diff baseline (a history entry id); `null` means "newest previous call". */
const baselineId = ref<string | null>(null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const historyOpen = ref(true)

const cached = computed<CachedToolRun | null>(() =>
  props.toolRunId ? readCachedToolRun(props.toolRunId) : null,
)
const shownResult = computed<ToolRunResult | null>(
  () => props.result ?? localResult.value ?? cached.value?.result ?? null,
)
/** Request that produced the shown result: live tab entry first, then the persisted cache. */
const resolvedRequest = computed<ToolRunRequest | null>(
  () => props.request ?? cached.value?.request ?? null,
)
const shownInput = computed<unknown>(() =>
  props.input === undefined ? resolvedRequest.value?.input : props.input,
)
const currentId = computed<string | null>(() => shownResult.value?.id ?? null)

/**
 * Cached calls for this `(declared, toolName)`, newest first. Recomputes when the shown result
 * changes (a refresh prepends the fresh entry) or when the tab points at another run.
 */
const history = computed<CachedToolRun[]>(() => {
  const request = resolvedRequest.value
  const result = shownResult.value
  const declared = request?.declared
  const tool = request?.toolName ?? result?.toolName
  return declared && tool ? toolRunHistory(declared, tool) : []
})

/** Effective baseline: the picked entry when it is still valid, else the newest *other* call. */
const baseline = computed<CachedToolRun | null>(() => {
  const runs = history.value
  const current = currentId.value
  const picked = baselineId.value
  if (picked) {
    const match = runs.find((run) => run.id === picked && run.id !== current)
    if (match) return match
  }
  return runs.find((run) => run.id !== current) ?? null
})

/** One value for the whole surface: `{ input, output }`, so Pretty/Diff/Raw cover both sides. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const exchangeValue = computed(() => ({
  input: shownInput.value,
  output: shownResult.value?.output,
}))
/** Empty object when there is nothing to compare: diff then shows the whole run as added. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const baselineValue = computed(() => {
  const base = baseline.value
  return base ? { input: base.request.input, output: base.result.output } : {}
})

function pretty(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value, null, 2) ?? 'null'
  } catch {
    return String(value)
  }
}

/** Human byte count for the metrics header; `\u2014` when the route did not report the metric. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function formatBytes(value: number | undefined): string {
  if (value === undefined) return '\u2014'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} kB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const inputText = computed(() => pretty(shownInput.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const outputText = computed(() => pretty(shownResult.value?.output))

/** Deterministic UTC clock for the history rows (full ISO in the title). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function formatTime(at: number): string {
  return `${new Date(at).toISOString().slice(11, 19)} UTC`
}

/** Keep the row narrow: the tail of the id is the unique part. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function shortId(id: string): string {
  return id.length > 14 ? `\u2026${id.slice(-12)}` : id
}

/** Pick a history row as the diff baseline; picking the same row again restores the default. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function selectBaseline(id: string): void {
  if (id === currentId.value) return
  baselineId.value = baselineId.value === id ? null : id
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copy(text: string): Promise<void> {
  const ok = await copyText(text)
  emit('toast', ok ? 'Copied to clipboard' : 'Clipboard unavailable')
}

/** Re-run the cached request so a tab restored after a reload becomes useful again. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
async function refresh(): Promise<void> {
  const request = resolvedRequest.value
  if (!request || refreshing.value) return
  refreshing.value = true
  refreshError.value = null
  try {
    const fresh = await runTool(request)
    rememberToolRun(request, fresh)
    // The open tab keeps its old `tool:<id>`; point that id at the fresh result so a reload of
    // this tab (or the next reopen) resolves instead of falling back to the empty state.
    if (props.toolRunId && props.toolRunId !== fresh.id) {
      rememberToolRunAlias(props.toolRunId, fresh.id)
    }
    localResult.value = fresh
    emit('toast', `Tool ${fresh.toolName} ran in ${fresh.durationMs}ms`)
  } catch (failure) {
    refreshError.value = failure instanceof Error ? failure.message : String(failure)
  } finally {
    refreshing.value = false
  }
}
</script>

<template>
  <section
    data-testid="tool-run-view"
    class="flex h-full min-h-0 flex-col text-[11px] text-gray-700"
    :class="compact ? 'gap-1.5' : 'gap-2 p-3'"
  >
    <template v-if="shownResult">
      <header
        v-if="!compact"
        class="flex shrink-0 flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-gray-200 pb-2"
      >
        <h2 class="text-xs font-semibold text-gray-900">{{ shownResult.toolName }}</h2>
        <span
          v-if="shownResult.toolVersion"
          data-testid="tool-run-version"
          class="rounded bg-gray-100 px-1 font-mono text-[10px] text-gray-600"
        >
          v{{ shownResult.toolVersion }}
        </span>
        <span class="font-mono text-[10px] text-gray-500">{{ shownResult.pipelineId }}</span>
        <span data-testid="tool-run-duration" class="tabular-nums text-[10px] text-gray-500">
          {{ shownResult.durationMs }}ms
        </span>
        <span data-testid="tool-run-bytes" class="tabular-nums text-[10px] text-gray-500">
          {{ formatBytes(shownResult.inputBytes) }} in
          <span class="text-gray-300">·</span>
          {{ formatBytes(shownResult.outputBytes) }} out
        </span>
        <span
          v-if="shownResult.logCount !== undefined"
          data-testid="tool-run-log-count"
          class="tabular-nums text-[10px] text-gray-500"
        >
          {{ shownResult.logCount }} logs
        </span>
        <span class="ml-auto truncate font-mono text-[10px] text-gray-400" :title="shownResult.id">
          {{ shownResult.id }}
        </span>
      </header>

      <details
        data-testid="tool-run-input-details"
        class="shrink-0 rounded border border-gray-200 bg-white"
      >
        <summary
          class="cursor-pointer px-2 py-1 text-[10px] uppercase tracking-wide text-gray-400"
        >
          Input exchange
        </summary>
        <div class="relative border-t border-gray-100">
          <button
            type="button"
            data-testid="tool-run-copy-input"
            class="absolute right-1 top-1 rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
            title="Copy input JSON"
            @click="copy(inputText)"
          >
            Copy
          </button>
          <pre
            data-testid="tool-run-input"
            data-mode="raw"
            class="max-h-40 overflow-auto p-2 pr-14 font-mono text-[10px] leading-relaxed text-gray-700"
          >{{ inputText }}</pre>
        </div>
      </details>

      <section
        data-testid="tool-run-history"
        class="shrink-0 rounded border border-gray-200 bg-white"
      >
        <button
          type="button"
          data-testid="tool-run-history-toggle"
          class="flex w-full items-center justify-between gap-2 px-2 py-1 text-[10px] uppercase tracking-wide text-gray-500 hover:text-gray-700"
          :aria-expanded="historyOpen"
          @click="historyOpen = !historyOpen"
        >
          <span>History</span>
          <span
            data-testid="tool-run-history-summary"
            class="normal-case tracking-normal text-gray-400"
          >
            {{ history.length }} {{ history.length === 1 ? 'call' : 'calls' }}
            <template v-if="baseline">
              <span class="text-gray-300">·</span>
              baseline {{ shortId(baseline.id) }}
            </template>
          </span>
        </button>
        <div
          v-if="historyOpen"
          data-testid="tool-run-history-list"
          class="max-h-40 overflow-auto border-t border-gray-100"
        >
          <p
            v-if="history.length === 0"
            data-testid="tool-run-history-empty"
            class="px-2 py-1 text-gray-400"
          >
            No previous calls.
          </p>
          <button
            v-for="run in history"
            :key="run.id"
            type="button"
            :data-testid="`tool-run-history-${run.id}`"
            :aria-pressed="baseline?.id === run.id"
            :disabled="run.id === currentId"
            class="flex w-full items-center gap-2 px-2 py-0.5 text-left font-mono text-[10px] disabled:cursor-default"
            :class="
              run.id === currentId
                ? 'bg-sky-50 text-sky-800'
                : baseline?.id === run.id
                  ? 'bg-amber-50 text-amber-800'
                  : 'text-gray-600 hover:bg-gray-50'
            "
            :title="`${run.id} \u00b7 ${new Date(run.at).toISOString()}`"
            @click="selectBaseline(run.id)"
          >
            <span class="truncate">{{ shortId(run.id) }}</span>
            <span class="tabular-nums text-gray-400">{{ formatTime(run.at) }}</span>
            <span class="tabular-nums text-gray-400">{{ run.result.durationMs }}ms</span>
            <span
              v-if="run.id === currentId"
              data-testid="tool-run-history-current"
              class="ml-auto rounded bg-sky-100 px-1 text-[9px] uppercase tracking-wide"
            >
              current
            </span>
            <span
              v-else-if="baseline?.id === run.id"
              data-testid="tool-run-history-base"
              class="ml-auto rounded bg-amber-100 px-1 text-[9px] uppercase tracking-wide"
            >
              baseline
            </span>
          </button>
        </div>
      </section>

      <section class="mt-1 flex min-h-0 flex-1 flex-col">
        <div class="flex shrink-0 items-center justify-between gap-2">
          <h3 class="text-[10px] uppercase tracking-wide text-gray-400">Output exchange</h3>
          <button
            type="button"
            data-testid="tool-run-copy"
            class="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
            title="Copy output JSON"
            @click="copy(outputText)"
          >
            Copy
          </button>
        </div>
        <div
          data-testid="tool-run-output"
          class="mt-1 min-h-0 flex-1 overflow-auto rounded border border-gray-200 bg-gray-50 p-2"
        >
          <ValueViewModes
            surface="tool-run"
            :value="exchangeValue"
            :compare-with="baselineValue"
            :modes="TOOL_MODES"
            default-mode="diff"
            mode-prefix="tool-run-mode"
            test-id="tool-run-value"
          />
        </div>
      </section>

      <section v-if="shownResult.logs.length > 0" class="mt-2 shrink-0">
        <h3 class="text-[10px] uppercase tracking-wide text-gray-400">Logs</h3>
        <pre
          data-testid="tool-run-logs"
          class="mt-1 max-h-24 overflow-auto rounded border border-gray-200 bg-gray-50 p-2 font-mono text-[10px] leading-relaxed text-gray-600"
        >{{ shownResult.logs.join('\n') }}</pre>
      </section>

      <div v-if="!compact" class="flex shrink-0 justify-end pt-1">
        <button
          type="button"
          data-testid="tool-run-again"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
          title="Reopen the run form with these inputs (does not run)"
          @click="emit('again')"
        >
          Again
        </button>
      </div>
    </template>

    <div v-else data-testid="tool-run-empty" class="space-y-2 text-gray-500">
      <p>This tool run is no longer in memory.</p>
      <template v-if="resolvedRequest">
        <button
          type="button"
          data-testid="tool-run-refresh"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100 disabled:cursor-wait disabled:opacity-60"
          :disabled="refreshing"
          title="Run the tool again with the saved input"
          @click="refresh"
        >
          {{ refreshing ? 'Refreshing\u2026' : 'Refresh run' }}
        </button>
        <p
          v-if="refreshError"
          data-testid="tool-run-refresh-error"
          role="alert"
          class="break-words text-red-600"
        >
          {{ refreshError }}
        </p>
      </template>
      <p v-else class="text-gray-400">
        Its request was not saved, so it cannot be refreshed. Run the tool again from the graph.
      </p>
    </div>
  </section>
</template>
