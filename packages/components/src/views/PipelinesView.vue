<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { type PipelineInfo, listPipelines, startRun } from '../lib/api'
import { BUTTONS, TEXT } from '../lib/contract'

const emit = defineEmits<{
  toast: [message: string]
  'open-pipeline': [declared: string]
}>()

const pipelines = ref<PipelineInfo[]>([])
const loading = ref(true)
const error = ref<string | null>(null)

/**
 * Row contract shared with `RunsView` (`runs-list`): both lists are one family, so the token
 * string must stay byte-identical across the two files (36 px row, same padding/border/hover).
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const ROW_CLASS =
  'flex h-9 items-center justify-between gap-2 rounded-md border border-gray-300 bg-gray-100/70 px-2.5 py-1.5 hover:border-gray-400 transition-colors'

/** Test-id-safe fragment, same rule as the tab strip (`TabStrip.vue`). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

async function fetchPipelines(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    pipelines.value = await listPipelines()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load pipelines'
  } finally {
    loading.value = false
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function run(declared: string): Promise<void> {
  try {
    const data = await startRun(declared)
    emit('toast', `Run started: ${data.runId}`)
  } catch (err) {
    emit('toast', `Error: ${err instanceof Error ? err.message : 'Unknown'}`)
  }
}

onMounted(fetchPipelines)
</script>

<template>
  <div data-testid="pipelines-view">
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="pipelines-loading">
      {{ TEXT.loadingPipelines }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="pipelines-error"
    >
      {{ error }}
      <button
        class="ml-4 underline hover:opacity-80"
        data-testid="pipelines-retry"
        @click="fetchPipelines"
      >
        Retry
      </button>
    </div>

    <div v-else-if="pipelines.length === 0" class="text-gray-600 text-sm" data-testid="pipelines-empty">
      {{ TEXT.noPipelines }}
    </div>

    <ul v-else class="space-y-1" data-testid="pipelines-list">
      <li
        v-for="pipe in pipelines"
        :key="pipe.declared"
        :class="ROW_CLASS"
        :data-testid="`pipeline-row-${slug(pipe.declared)}`"
        @click="emit('open-pipeline', pipe.declared)"
      >
        <div class="flex min-w-0 flex-1 flex-col justify-center">
          <code class="block truncate font-mono text-xs leading-[1.1] text-gray-800">{{ pipe.declared }}</code>
          <span class="block truncate text-[10px] leading-none text-gray-500">{{ pipe.path }}</span>
        </div>
        <button
          class="shrink-0 rounded-md bg-green-400 px-2 py-1 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
          :data-testid="`pipeline-run-${slug(pipe.declared)}`"
          @click.stop="run(pipe.declared)"
        >
          {{ BUTTONS.run }}
        </button>
      </li>
    </ul>
  </div>
</template>
