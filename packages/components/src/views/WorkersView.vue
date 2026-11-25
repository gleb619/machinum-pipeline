<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { type WorkerInfo, listWorkers } from '../lib/api'
import { TEXT, clock, stateLabel, workerStatusColor } from '../lib/contract'

const workers = ref<WorkerInfo[]>([])
const loading = ref(true)
const error = ref<string | null>(null)

/** Test-id-safe fragment, same rule as the tab strip (`TabStrip.vue`). */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

async function fetchWorkers(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    workers.value = await listWorkers()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load workers'
  } finally {
    loading.value = false
  }
}

onMounted(fetchWorkers)
</script>

<template>
  <div data-testid="workers-view">
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="workers-loading">
      {{ TEXT.loadingWorkers }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="workers-error"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" data-testid="workers-retry" @click="fetchWorkers">
        Retry
      </button>
    </div>

    <div v-else-if="workers.length === 0" class="text-gray-600 text-sm" data-testid="workers-empty">
      {{ TEXT.noWorkers }}
    </div>

    <ul v-else class="space-y-2" data-testid="workers-list">
      <li
        v-for="worker in workers"
        :key="worker.id"
        class="flex items-center justify-between rounded-lg border border-gray-300 bg-gray-100/70 px-4 py-3 hover:border-gray-400 transition-colors"
        :data-testid="`worker-row-${slug(worker.id)}`"
      >
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <code class="text-sm text-gray-800 font-mono truncate">{{ worker.name }}</code>
            <span class="text-xs font-medium uppercase" :class="workerStatusColor(worker.status)">{{
              stateLabel(worker.status)
            }}</span>
          </div>
          <span v-if="worker.tags.length > 0" class="text-xs text-gray-500 mt-0.5 block truncate">{{
            worker.tags.join(', ')
          }}</span>
        </div>
        <div class="ml-4 shrink-0 text-right text-xs text-gray-500">
          <span class="block">{{ clock(worker.lastSeen) }}</span>
          <span class="block">{{ worker.runs.length }} runs</span>
        </div>
      </li>
    </ul>
  </div>
</template>
