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
  <div>
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse">{{ TEXT.loadingPipelines }}</div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" @click="fetchPipelines">Retry</button>
    </div>

    <div v-else-if="pipelines.length === 0" class="text-gray-600 text-sm">{{ TEXT.noPipelines }}</div>

    <ul v-else class="space-y-2">
      <li
        v-for="pipe in pipelines"
        :key="pipe.declared"
        class="flex items-center justify-between rounded-lg border border-gray-300 bg-gray-100/70 px-4 py-3 hover:border-gray-400 transition-colors"
        @click="emit('open-pipeline', pipe.declared)"
      >
        <div class="min-w-0 flex-1">
          <code class="text-sm text-gray-800 font-mono truncate block">{{ pipe.declared }}</code>
          <span class="text-xs text-gray-500 mt-0.5 block truncate">{{ pipe.path }}</span>
        </div>
        <button
          class="ml-4 shrink-0 rounded-md bg-green-400 px-4 py-1.5 text-sm font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
          @click.stop="run(pipe.declared)"
        >
          {{ BUTTONS.run }}
        </button>
      </li>
    </ul>
  </div>
</template>
