<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { InspectDocument } from '../lib/chrome-api'
import { inspectToRunExplain } from '../lib/run-detail'
import MarkdownLog from '../panes/MarkdownLog.vue'

/**
 * Runtime "explain" drawer for one run.
 *
 * Same visual language as the pipeline Explain drawer, but the report is agent-readable runtime
 * detail: step chain with state/durations/log files, debug before/after exchanges, checkpoint
 * summary, dead letters and the aggregated log tail. The view owns fetching; this is presentational.
 */
const props = defineProps<{
  /** Inspect document of the active run (`null` while loading). */
  doc: InspectDocument | null
  /** Drawer visibility. */
  open: boolean
}>()

const emit = defineEmits<{ close: [] }>()

const copyMessage = ref('')
let copyTimer: ReturnType<typeof setTimeout> | undefined

const markdown = computed(() => (props.doc ? inspectToRunExplain(props.doc) : ''))

function close(): void {
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copy(): Promise<void> {
  if (!props.doc) return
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
  () => props.open,
  (open) => {
    if (!open) copyMessage.value = ''
  },
)

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (copyTimer !== undefined) clearTimeout(copyTimer)
})
</script>

<template>
  <div
    v-if="open"
    data-testid="run-inspect-drawer"
    role="dialog"
    aria-modal="true"
    aria-label="Run explanation"
    class="fixed inset-0 z-40 flex justify-end"
  >
    <div class="absolute inset-0 bg-gray-900/20" aria-hidden="true" @click="close" />

    <aside
      class="relative flex h-full w-[480px] max-w-[94vw] flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
    >
      <header class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3">
        <div class="flex min-w-0 items-center gap-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-gray-600">Explain</span>
          <code class="truncate font-mono text-[11px] text-gray-500">
            {{ doc ? `run ${doc.runId.slice(0, 8)}` : 'run' }}
          </code>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <span v-if="copyMessage" class="text-[11px] text-gray-500">{{ copyMessage }}</span>
          <button
            type="button"
            data-testid="run-inspect-copy"
            :disabled="!doc"
            class="rounded px-1.5 py-0.5 text-[11px] font-medium text-gray-600 hover:bg-gray-200 hover:text-gray-900 disabled:opacity-50"
            @click="copy"
          >
            Copy
          </button>
          <button
            type="button"
            data-testid="run-inspect-close"
            aria-label="Close run explanation"
            title="Close (Esc)"
            class="flex h-7 w-7 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
            @click="close"
          >
            <span aria-hidden="true">&times;</span>
          </button>
        </div>
      </header>

      <div class="min-h-0 flex-1 overflow-auto p-3">
        <MarkdownLog v-if="doc" :markdown="markdown" />
        <p v-else data-testid="run-inspect-empty" class="text-xs text-gray-500">
          Run details are not loaded yet.
        </p>
      </div>
    </aside>
  </div>
</template>
