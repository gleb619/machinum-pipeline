<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import DrawerSizeToggle from '../components/DrawerSizeToggle.vue'
import type { InspectDocument } from '../lib/chrome-api'
import { useDrawerSize } from '../lib/drawer-size'
import { type PipelineExplanation, fetchExplanation } from '../lib/explain-api'
import { inspectToRunExplain } from '../lib/run-detail'
import MarkdownLog from '../panes/MarkdownLog.vue'

/**
 * `Inspect` drawer for one run: the pipeline explanation (same model as the Explain drawer) plus
 * the runtime facts of this execution.
 *
 * The explanation is fetched lazily when the drawer opens, keyed on the run's `pipelineFile`. A
 * failed fetch never blocks the drawer: the report degrades to runtime-only with a one-line
 * notice. Everything the run recorded (steps, timings, exchanges, logs, checkpoint) is local.
 */
const props = defineProps<{
  /** Inspect document of the active run (`null` while loading). */
  doc: InspectDocument | null
  /** Drawer visibility. */
  open: boolean
}>()

const emit = defineEmits<{ close: [] }>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('run-inspect')

const explanation = ref<PipelineExplanation | null>(null)
const explanationError = ref<string | null>(null)
let explainSeq = 0

const copyMessage = ref('')
let copyTimer: ReturnType<typeof setTimeout> | undefined

const markdown = computed(() =>
  props.doc
    ? inspectToRunExplain(props.doc, {
        explanation: explanation.value,
        explanationError: explanationError.value,
      })
    : '',
)

async function loadExplanation(): Promise<void> {
  const declared = props.doc?.pipelineFile?.trim()
  if (!declared) {
    explanation.value = null
    explanationError.value = null
    return
  }
  const seq = ++explainSeq
  explanationError.value = null
  try {
    const response = await fetchExplanation(declared)
    if (seq !== explainSeq) return
    explanation.value = response.explanation
  } catch (err) {
    if (seq !== explainSeq) return
    explanation.value = null
    explanationError.value = err instanceof Error ? err.message : 'Failed to explain pipeline'
  }
}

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
  () => [props.open, props.doc?.pipelineFile] as const,
  ([open]) => {
    if (!open) {
      explainSeq += 1
      explanation.value = null
      explanationError.value = null
      copyMessage.value = ''
      return
    }
    void loadExplanation()
  },
  { immediate: true },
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
    aria-label="Run inspect"
    class="fixed inset-0 z-40 flex justify-end"
  >
    <div class="absolute inset-0 bg-gray-900/20" aria-hidden="true" @click="close" />

    <aside
      class="relative flex h-full flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
      :class="widthClass"
    >
      <header class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3">
        <div class="flex min-w-0 items-center gap-2">
          <span
            data-testid="run-inspect-title"
            class="text-xs font-semibold uppercase tracking-wide text-gray-600"
            >Inspect</span
          >
          <code class="truncate font-mono text-[11px] text-gray-500">
            {{ doc ? `run ${doc.runId.slice(0, 8)}` : 'run' }}
          </code>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <DrawerSizeToggle :size="size" @update:size="setSize" />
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
            aria-label="Close run inspect"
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
