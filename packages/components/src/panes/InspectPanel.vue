<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { type InspectCheckpointNode, type InspectDocument, fetchInspect } from '../lib/chrome-api'

/**
 * Inspect drawer for the active `run:` tab — the browser view of `mt inspect <runId>`.
 *
 * Read-only: run state, checkpoint tree, the tail of `run.log` and dead letters. The server
 * parses the files; this component only renders the document.
 */
const props = defineProps<{
  /** Active run id; empty when the workspace has no `run:` tab. */
  runId: string
  /** Drawer visibility; use `v-model:open`. */
  open: boolean
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
}>()

const document = ref<InspectDocument | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
let loadSeq = 0

// biome-ignore lint/correctness/noUnusedVariables: used in template
const heading = computed(() => {
  const value = document.value
  if (!value) return props.runId
  return `${value.pipelineId} · ${value.state.toUpperCase()}`
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

/** Flatten the checkpoint tree into indented rows; the drawer has no tree control. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function flatten(
  node: InspectCheckpointNode | null,
  depth = 0,
  out: Array<{ key: string; depth: number; node: InspectCheckpointNode }> = [],
) {
  if (!node) return out
  out.push({ key: `${depth}:${node.stepId}`, depth, node })
  for (const child of node.children ?? []) flatten(child, depth + 1, out)
  return out
}

async function load(): Promise<void> {
  if (props.runId.trim() === '') return
  const seq = ++loadSeq
  loading.value = true
  error.value = null
  try {
    const response = await fetchInspect(props.runId)
    if (seq !== loadSeq) return
    document.value = response
  } catch (err) {
    if (seq !== loadSeq) return
    document.value = null
    error.value = err instanceof Error ? err.message : 'Failed to inspect run'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function close(): void {
  emit('update:open', false)
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
  }
}

watch(
  () => [props.open, props.runId] as const,
  ([open]) => {
    if (open) void load()
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    v-if="open"
    data-testid="inspect-panel"
    role="dialog"
    aria-modal="true"
    aria-label="Run inspection"
    class="fixed inset-0 z-40 flex justify-end"
  >
    <div class="absolute inset-0 bg-gray-900/20" aria-hidden="true" @click="close" />

    <aside
      class="relative flex h-full w-[440px] max-w-[92vw] flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
    >
      <header class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3">
        <div class="flex min-w-0 items-center gap-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-gray-600">Inspect</span>
          <code class="truncate font-mono text-[11px] text-gray-500">{{ heading }}</code>
        </div>
        <button
          type="button"
          data-testid="inspect-close"
          aria-label="Close inspect panel"
          title="Close (Esc)"
          class="flex h-7 w-7 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
          @click="close"
        >
          <span aria-hidden="true">&times;</span>
        </button>
      </header>

      <div v-if="loading" class="space-y-3 p-3" data-testid="inspect-loading" aria-busy="true">
        <div class="h-4 w-2/3 animate-pulse rounded bg-gray-200" />
        <div class="h-3 w-full animate-pulse rounded bg-gray-200" />
        <div class="h-16 w-full animate-pulse rounded bg-gray-200" />
        <div class="h-3 w-4/5 animate-pulse rounded bg-gray-200" />
      </div>

      <div
        v-else-if="error"
        class="m-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-600"
        data-testid="inspect-error"
      >
        {{ error }}
        <button
          type="button"
          data-testid="inspect-retry"
          class="ml-3 underline hover:opacity-80"
          @click="load"
        >
          Retry
        </button>
      </div>

      <div
        v-else-if="document"
        data-testid="inspect-content"
        class="min-h-0 flex-1 overflow-y-auto"
      >
        <section class="border-b border-gray-300 px-3 py-2" data-testid="inspect-summary">
          <dl class="grid grid-cols-[72px_1fr] gap-x-2 gap-y-0.5 text-[11px]">
            <dt class="text-gray-500">Run</dt>
            <dd class="truncate font-mono text-gray-800">{{ document.runId }}</dd>
            <dt class="text-gray-500">Pipeline</dt>
            <dd class="truncate font-mono text-gray-800">{{ document.pipelineId }}</dd>
            <dt class="text-gray-500">State</dt>
            <dd class="font-mono uppercase text-gray-800">{{ document.state }}</dd>
            <dt class="text-gray-500">Started</dt>
            <dd class="truncate font-mono text-gray-600">{{ document.startedAt }}</dd>
            <dt class="text-gray-500">Updated</dt>
            <dd class="truncate font-mono text-gray-600">{{ document.updatedAt }}</dd>
          </dl>
        </section>

        <section class="border-b border-gray-200 px-3 py-2">
          <h3 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Checkpoint tree
          </h3>
          <ul v-if="document.checkpoint" class="mt-1 space-y-0.5 font-mono text-[11px]">
            <li
              v-for="row in flatten(document.checkpoint)"
              :key="row.key"
              :data-testid="`inspect-step-${slug(row.node.stepId)}`"
              class="truncate"
              :style="{ paddingLeft: `${row.depth * 12}px` }"
            >
              <span class="text-gray-400">{{ row.node.state }}</span>
              <span class="ml-1 text-gray-700">{{ row.node.stepId }}</span>
              <span v-if="row.node.error" class="ml-1 text-red-500">{{ row.node.error }}</span>
            </li>
          </ul>
          <p v-else class="mt-1 text-[11px] text-gray-500">No checkpoint yet.</p>
        </section>

        <section class="border-b border-gray-200 px-3 py-2">
          <h3 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Dead letters
          </h3>
          <ul v-if="document.deadLetters.length > 0" class="mt-1 space-y-1 text-[11px]">
            <li v-for="(entry, index) in document.deadLetters" :key="index" class="truncate">
              <span class="font-mono text-gray-500">{{ entry.stepId }}</span>
              <span class="ml-1 text-red-600">{{ entry.error.message }}</span>
            </li>
          </ul>
          <p v-else class="mt-1 text-[11px] text-gray-500">None.</p>
        </section>

        <section class="px-3 py-2">
          <h3 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Log tail
          </h3>
          <pre
            v-if="document.logTail.length > 0"
            class="mt-1 max-h-64 overflow-auto rounded border border-gray-200 bg-white p-2 font-mono text-[10px] leading-snug text-gray-700"
            >{{ document.logTail.join('\n') }}</pre
          >
          <p v-else class="mt-1 text-[11px] text-gray-500">No log lines.</p>
        </section>
      </div>
    </aside>
  </div>
</template>
