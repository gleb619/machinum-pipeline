<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  SCRIPT_LIST_TIMEOUT_MESSAGE,
  type ScriptRunRef,
  type ScriptSummary,
  isScriptListTimeout,
  listScripts,
} from '../lib/scripts-api'

/**
 * Scripts sidebar/panel: the served project's `package.json` scripts, filtered client-side.
 *
 * Navigation stays with the parent: a row's Run button only announces the name (`run-script`),
 * and the recent-runs strip announces the run id (`open-script-run`). This file never calls the
 * run API itself.
 */
const props = withDefaults(
  defineProps<{
    /** Recent runs handed down by the shell; empty means "no strip". */
    runs?: ScriptRunRef[]
  }>(),
  { runs: () => [] },
)

const emit = defineEmits<{
  'run-script': [payload: { name: string }]
  'open-script-run': [id: string]
}>()

const scripts = ref<ScriptSummary[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const filter = ref('')
let controller: AbortController | undefined

const visibleScripts = computed<ScriptSummary[]>(() => {
  const needle = filter.value.trim().toLowerCase()
  if (needle === '') return scripts.value
  return scripts.value.filter(
    (script) =>
      script.name.toLowerCase().includes(needle) || script.command.toLowerCase().includes(needle),
  )
})

const emptyMessage = computed(() =>
  filter.value.trim() === ''
    ? "This project's package.json declares no scripts."
    : 'No scripts match.',
)

async function load(): Promise<void> {
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  loading.value = true
  error.value = null
  try {
    scripts.value = await listScripts(signal)
  } catch (err) {
    if (signal.aborted) return
    error.value = isScriptListTimeout(err)
      ? SCRIPT_LIST_TIMEOUT_MESSAGE
      : err instanceof Error
        ? err.message
        : 'Failed to load scripts'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

onMounted(load)
onBeforeUnmount(() => controller?.abort())
</script>

<template>
  <div class="flex h-full flex-col gap-2" data-testid="scripts-view">
    <p class="text-[11px] leading-tight text-gray-500" data-testid="scripts-purpose">
      Run this project's package.json scripts from the sidebar.
    </p>
    <div class="flex items-center gap-1">
      <input
        v-model="filter"
        type="text"
        placeholder="Filter scripts…"
        aria-label="Filter scripts"
        data-testid="scripts-filter"
        class="h-6 min-w-0 flex-1 rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
      />
      <button
        type="button"
        data-testid="scripts-reload"
        class="h-6 shrink-0 rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 hover:bg-gray-100"
        @click="load"
      >
        Reload
      </button>
    </div>

    <div v-if="props.runs.length > 0" class="flex flex-wrap gap-1" data-testid="scripts-recent">
      <button
        v-for="run in props.runs"
        :key="run.id"
        type="button"
        :data-testid="`script-run-open-${run.id}`"
        class="h-6 rounded border border-gray-300 bg-white px-1.5 text-[10px] font-medium uppercase text-gray-700 hover:bg-gray-100"
        @click="emit('open-script-run', run.id)"
      >
        {{ run.name }} · {{ run.status }}
      </button>
    </div>

    <div v-if="loading" class="text-sm text-gray-500 animate-pulse" data-testid="scripts-loading">
      Loading scripts...
    </div>

    <div
      v-else-if="error"
      class="flex flex-col gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="scripts-error"
    >
      <span>{{ error }}</span>
      <button
        type="button"
        data-testid="scripts-retry"
        class="h-6 self-start rounded border border-red-300 bg-white px-2 text-xs text-red-500 hover:bg-red-100"
        @click="load"
      >
        Retry
      </button>
    </div>

    <div v-else-if="visibleScripts.length === 0" class="text-sm text-gray-600" data-testid="scripts-empty">
      {{ emptyMessage }}
    </div>

    <ul v-else class="space-y-1" data-testid="scripts-list">
      <li
        v-for="script in visibleScripts"
        :key="script.name"
        class="flex h-6 items-center justify-between gap-2 rounded-md border border-gray-300 bg-gray-100/70 px-2.5 hover:border-gray-400 transition-colors"
        :data-testid="`script-row-${script.name}`"
      >
        <div class="flex min-w-0 flex-1 items-center gap-1.5">
          <code class="shrink-0 truncate font-mono text-xs leading-[1.1] text-gray-800">{{
            script.name
          }}</code>
          <span class="min-w-0 truncate font-mono text-[10px] leading-none text-gray-500">{{
            script.command
          }}</span>
        </div>
        <button
          type="button"
          :data-testid="`script-run-${script.name}`"
          class="shrink-0 rounded-md bg-green-400 px-2 py-1 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
          @click="emit('run-script', { name: script.name })"
        >
          Run
        </button>
      </li>
    </ul>
  </div>
</template>
