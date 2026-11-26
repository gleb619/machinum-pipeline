<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ToolRunResult } from '../lib/api'
import { copyText } from '../lib/notifications'
import JsonTreeView from './JsonTreeView.vue'

/**
 * Standalone tool-run document (`tool:<id>` tab) and the graph drawer's phase-2 result body.
 *
 * The graph drawer invokes one tool through `POST /api/tools/run` (the `mt tool` code path) and
 * shows the result in place, then hands the same result to this view in a `tool:<id>` tab.
 * Everything here is read-only: the input exchange, the persisted output projection and the
 * tool's captured log lines, each copyable and each viewable as raw text, highlighted JSON or a
 * collapsible tree. `compact` drops the page header for the drawer.
 */
type ViewMode = 'raw' | 'rendered' | 'tree'

// biome-ignore lint/correctness/noUnusedVariables: used in template
const MODES: ReadonlyArray<{ id: ViewMode; label: string }> = [
  { id: 'raw', label: 'Raw' },
  { id: 'rendered', label: 'JSON' },
  { id: 'tree', label: 'Tree' },
]

const props = defineProps<{
  result?: ToolRunResult | null
  /** Exchange the tool consumed; kept alongside the result because the API returns output only. */
  input?: unknown
  /** Drawer variant: no page header/padding, panes plus the mode switch only. */
  compact?: boolean
}>()

const emit = defineEmits<{ toast: [message: string] }>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const mode = ref<ViewMode>('raw')

function pretty(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value, null, 2) ?? 'null'
  } catch {
    return String(value)
  }
}

/** Human byte count for the metrics header; `—` when the route did not report the metric. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function formatBytes(value: number | undefined): string {
  if (value === undefined) return '\u2014'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} kB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

interface Token {
  readonly text: string
  readonly cls: string | null
}

/** Keys, strings, numbers, booleans and null; whitespace and punctuation stay plain text. */
const TOKEN_PATTERN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b/g

function highlight(text: string): Token[] {
  const tokens: Token[] = []
  let last = 0
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const index = match.index ?? 0
    if (index > last) tokens.push({ text: text.slice(last, index), cls: null })
    const whole = match[0]
    const [, str, colon, num, bool] = match
    if (str !== undefined) {
      tokens.push({ text: str, cls: colon === undefined ? 'text-emerald-700' : 'text-sky-700' })
      if (colon !== undefined) tokens.push({ text: colon, cls: null })
    } else if (num !== undefined) {
      tokens.push({ text: whole, cls: 'text-amber-700' })
    } else {
      tokens.push({ text: whole, cls: bool === undefined ? 'text-gray-400' : 'text-purple-700' })
    }
    last = index + whole.length
  }
  if (last < text.length) tokens.push({ text: text.slice(last), cls: null })
  return tokens
}

const inputText = computed(() => pretty(props.input))
const outputText = computed(() => pretty(props.result?.output))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const inputTokens = computed(() => highlight(inputText.value))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const outputTokens = computed(() => highlight(outputText.value))

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copy(text: string): Promise<void> {
  const ok = await copyText(text)
  emit('toast', ok ? 'Copied to clipboard' : 'Clipboard unavailable')
}
</script>

<template>
  <section
    data-testid="tool-run-view"
    class="flex min-h-0 flex-col text-[11px] text-gray-700"
    :class="compact ? 'gap-1.5' : 'h-full overflow-auto p-3'"
  >
    <template v-if="result">
      <header
        v-if="!compact"
        class="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-gray-200 pb-2"
      >
        <h2 class="text-xs font-semibold text-gray-900">{{ result.toolName }}</h2>
        <span
          v-if="result.toolVersion"
          data-testid="tool-run-version"
          class="rounded bg-gray-100 px-1 font-mono text-[10px] text-gray-600"
        >
          v{{ result.toolVersion }}
        </span>
        <span class="font-mono text-[10px] text-gray-500">{{ result.pipelineId }}</span>
        <span data-testid="tool-run-duration" class="tabular-nums text-[10px] text-gray-500">
          {{ result.durationMs }}ms
        </span>
        <span data-testid="tool-run-bytes" class="tabular-nums text-[10px] text-gray-500">
          {{ formatBytes(result.inputBytes) }} in
          <span class="text-gray-300">·</span>
          {{ formatBytes(result.outputBytes) }} out
        </span>
        <span
          v-if="result.logCount !== undefined"
          data-testid="tool-run-log-count"
          class="tabular-nums text-[10px] text-gray-500"
        >
          {{ result.logCount }} logs
        </span>
        <span class="ml-auto truncate font-mono text-[10px] text-gray-400" :title="result.id">
          {{ result.id }}
        </span>
      </header>

      <div class="flex items-center justify-between gap-2">
        <span class="text-[10px] uppercase tracking-wide text-gray-400">Exchange</span>
        <div
          data-testid="tool-run-modes"
          role="group"
          aria-label="Result view mode"
          class="flex items-center gap-0.5 rounded border border-gray-200 bg-gray-50 p-0.5"
        >
          <button
            v-for="entry in MODES"
            :key="entry.id"
            type="button"
            :data-testid="`tool-run-mode-${entry.id}`"
            :aria-pressed="mode === entry.id"
            class="rounded px-1.5 py-0.5 text-[10px]"
            :class="
              mode === entry.id
                ? 'bg-white font-medium text-gray-800 shadow-sm'
                : 'text-gray-500 hover:text-gray-700'
            "
            @click="mode = entry.id"
          >
            {{ entry.label }}
          </button>
        </div>
      </div>

      <section class="mt-1">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[10px] uppercase tracking-wide text-gray-400">Input exchange</h3>
          <button
            type="button"
            data-testid="tool-run-copy-input"
            class="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
            title="Copy input JSON"
            @click="copy(inputText)"
          >
            Copy
          </button>
        </div>
        <div
          data-testid="tool-run-input"
          :data-mode="mode"
          class="mt-1 max-h-64 overflow-auto rounded border border-gray-200 bg-gray-50 p-2"
        >
          <pre
            v-if="mode === 'raw'"
            class="font-mono text-[10px] leading-relaxed text-gray-700"
          >{{ inputText }}</pre>
          <pre
            v-else-if="mode === 'rendered'"
            class="font-mono text-[10px] leading-relaxed text-gray-700"
          ><span
              v-for="(token, index) in inputTokens"
              :key="index"
              :class="token.cls ?? undefined"
            >{{ token.text }}</span></pre>
          <JsonTreeView v-else :value="input" />
        </div>
      </section>

      <section class="mt-2">
        <div class="flex items-center justify-between gap-2">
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
          :data-mode="mode"
          class="mt-1 max-h-64 overflow-auto rounded border border-gray-200 bg-gray-50 p-2"
        >
          <pre
            v-if="mode === 'raw'"
            class="font-mono text-[10px] leading-relaxed text-gray-700"
          >{{ outputText }}</pre>
          <pre
            v-else-if="mode === 'rendered'"
            class="font-mono text-[10px] leading-relaxed text-gray-700"
          ><span
              v-for="(token, index) in outputTokens"
              :key="index"
              :class="token.cls ?? undefined"
            >{{ token.text }}</span></pre>
          <JsonTreeView v-else :value="result.output" />
        </div>
      </section>

      <section v-if="result.logs.length > 0" class="mt-3">
        <h3 class="text-[10px] uppercase tracking-wide text-gray-400">Logs</h3>
        <pre
          data-testid="tool-run-logs"
          class="mt-1 max-h-48 overflow-auto rounded border border-gray-200 bg-gray-50 p-2 font-mono text-[10px] leading-relaxed text-gray-600"
        >{{ result.logs.join('\n') }}</pre>
      </section>
    </template>

    <p v-else data-testid="tool-run-empty" class="text-gray-500">
      This tool run is no longer in memory. Run the tool again from the graph.
    </p>
  </section>
</template>
