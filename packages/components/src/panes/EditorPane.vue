<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EDITOR_TEXT } from './editor-text'
import { type EditorTheme, documentTheme, editorTheme, observeDocumentTheme } from './editor-theme'
import { fetchSource } from './source'
import type { EditorPaneHandle, EditorPaneProps } from './types'

/**
 * Studio editor pane (layout.md §10.4).
 *
 * Monaco lives behind `defineAsyncComponent` + dynamic `import()`, so it never enters the entry
 * chunk. The source is fetched from `GET /api/pipelines/source` once per declared pipeline,
 * 500 ms after the tab becomes active. Read-only in v1.
 */
const PipelineCodeEditor = defineAsyncComponent(() => import('./PipelineCodeEditor.vue'))

const props = withDefaults(defineProps<EditorPaneProps>(), { active: true })

const SOURCE_DEBOUNCE_MS = 500

type Phase = 'loading' | 'ready' | 'error'

const phase = ref<Phase>('loading')
const text = ref('')
const error = ref('')
const theme = ref<EditorTheme>(editorTheme(documentTheme()))
const editor = ref<EditorPaneHandle | null>(null)

let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let loadedFor: string | null = null
let pendingLine: number | null = null
let disconnectTheme: (() => void) | undefined

function cancelTimer(): void {
  if (timer === undefined) return
  clearTimeout(timer)
  timer = undefined
}

async function run(declared: string, token: number): Promise<void> {
  try {
    const source = await fetchSource(declared)
    if (token !== generation) return
    text.value = source.text
    loadedFor = declared
    phase.value = 'ready'
  } catch (failure) {
    if (token !== generation) return
    error.value = failure instanceof Error ? failure.message : String(failure)
    loadedFor = null
    phase.value = 'error'
  }
}

function schedule(declared: string): void {
  cancelTimer()
  const token = ++generation
  phase.value = 'loading'
  error.value = ''
  timer = setTimeout(() => {
    timer = undefined
    void run(declared, token)
  }, SOURCE_DEBOUNCE_MS)
}

/** Retry runs immediately; the 500 ms wait is only for the first activation of a tab. */
function retry(): void {
  if (props.declared.length === 0) return
  cancelTimer()
  const token = ++generation
  phase.value = 'loading'
  error.value = ''
  void run(props.declared, token)
}

watch(
  () => [props.declared, props.active] as const,
  ([declared, active]) => {
    if (!active) {
      cancelTimer()
      return
    }
    if (declared.length === 0) return
    if (loadedFor === declared && phase.value === 'ready') return
    schedule(declared)
  },
  { immediate: true },
)

watch(editor, (instance) => {
  if (!instance || pendingLine === null) return
  instance.revealLine(pendingLine)
  pendingLine = null
})

function revealLine(line: number): void {
  if (editor.value) {
    editor.value.revealLine(line)
    return
  }
  pendingLine = line
}

onMounted(() => {
  theme.value = editorTheme(documentTheme())
  disconnectTheme = observeDocumentTheme((next) => {
    theme.value = next
  })
})

onBeforeUnmount(() => {
  cancelTimer()
  generation++
  disconnectTheme?.()
  disconnectTheme = undefined
})

defineExpose({ revealLine })
</script>

<template>
  <section class="relative h-full w-full overflow-hidden" :aria-label="EDITOR_TEXT.ariaLabel">
    <div
      v-if="phase === 'loading'"
      class="flex h-full w-full items-center justify-center text-sm text-gray-500"
      role="status"
    >
      {{ EDITOR_TEXT.loading }}
    </div>

    <div
      v-else-if="phase === 'error'"
      class="flex h-full w-full flex-col items-start justify-center gap-1 px-3 text-sm text-red-400"
      role="alert"
    >
      <span class="break-words">{{ error }}</span>
      <button type="button" class="text-blue-400 underline" @click="retry">
        {{ EDITOR_TEXT.retry }}
      </button>
    </div>

    <PipelineCodeEditor v-else ref="editor" :value="text" :theme="theme" />
  </section>
</template>
