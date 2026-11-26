<script setup lang="ts">
import { computed } from 'vue'
import type { ToolRunResult } from '../lib/api'
import { copyText } from '../lib/notifications'

/**
 * Standalone tool-run document (`tool:<id>` tab).
 *
 * The graph drawer invokes one tool through `POST /api/tools/run` (the `mt tool` code path) and
 * opens this tab with the result. Everything here is read-only: the input exchange, the persisted
 * output projection and the tool's captured log lines, each copyable.
 */
const props = defineProps<{
  result?: ToolRunResult | null
  /** Exchange the tool consumed; kept alongside the result because the API returns output only. */
  input?: unknown
}>()

const emit = defineEmits<{ toast: [message: string] }>()

function pretty(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value, null, 2) ?? 'null'
  } catch {
    return String(value)
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
const inputText = computed(() => pretty(props.input))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const outputText = computed(() => pretty(props.result?.output))

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copy(text: string): Promise<void> {
  const ok = await copyText(text)
  emit('toast', ok ? 'Copied to clipboard' : 'Clipboard unavailable')
}
</script>

<template>
  <section
    data-testid="tool-run-view"
    class="flex h-full min-h-0 flex-col overflow-auto p-3 text-[11px] text-gray-700"
  >
    <template v-if="result">
      <header class="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-gray-200 pb-2">
        <h2 class="text-xs font-semibold text-gray-900">{{ result.toolName }}</h2>
        <span class="font-mono text-[10px] text-gray-500">{{ result.pipelineId }}</span>
        <span data-testid="tool-run-duration" class="tabular-nums text-[10px] text-gray-500">
          {{ result.durationMs }}ms
        </span>
        <span class="ml-auto truncate font-mono text-[10px] text-gray-400" :title="result.id">
          {{ result.id }}
        </span>
      </header>

      <section class="mt-2">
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
        <pre
          data-testid="tool-run-input"
          class="mt-1 max-h-64 overflow-auto rounded border border-gray-200 bg-gray-50 p-2 font-mono text-[10px] leading-relaxed text-gray-700"
        >{{ inputText }}</pre>
      </section>

      <section class="mt-3">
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
        <pre
          data-testid="tool-run-output"
          class="mt-1 max-h-64 overflow-auto rounded border border-gray-200 bg-gray-50 p-2 font-mono text-[10px] leading-relaxed text-gray-700"
        >{{ outputText }}</pre>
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
