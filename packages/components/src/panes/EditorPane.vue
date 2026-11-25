<script setup lang="ts">
import {
  defineAsyncComponent,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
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
 *
 * `EditorLoading` fills the gap while the Monaco chunk and its stylesheet load: a blank pane for
 * the whole wait, then a flash of Monaco's raw edit-context `<textarea>` above unstyled code on a
 * slow first load, is not acceptable.
 */
const EditorLoading = defineComponent({
  name: 'EditorLoading',
  setup() {
    const widths = [92, 64, 78, 54, 86, 70, 60, 44]
    return () =>
      h(
        'div',
        {
          class: 'flex h-full w-full flex-col gap-2 overflow-hidden bg-white p-3',
          role: 'status',
          'aria-live': 'polite',
          'data-testid': 'editor-loading-skeleton',
        },
        [
          h('span', { class: 'text-sm text-gray-500' }, EDITOR_TEXT.loadingEditor),
          h(
            'div',
            { class: 'flex flex-col gap-1.5', 'aria-hidden': 'true' },
            widths.map((width, index) =>
              h('span', {
                class: 'block h-2 animate-pulse rounded bg-gray-200',
                style: { width: `${width}%`, animationDelay: `${index * 80}ms` },
              }),
            ),
          ),
        ],
      )
  },
})

const PipelineCodeEditor = defineAsyncComponent({
  loader: () => import('./PipelineCodeEditor.vue'),
  loadingComponent: EditorLoading,
  delay: 0,
  timeout: 30_000,
})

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
  // With a `loadingComponent` the template ref is briefly bound to the placeholder, which has no
  // imperative handle; keep the line queued until the real Monaco host exposes `revealLine`.
  if (!instance || typeof instance.revealLine !== 'function' || pendingLine === null) return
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
  <section
    data-testid="editor-pane"
    class="editor-pane relative h-full w-full overflow-hidden"
    :aria-label="EDITOR_TEXT.ariaLabel"
  >
    <div
      v-if="phase === 'loading'"
      data-testid="editor-loading-skeleton"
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

<style scoped>
/*
 * Layout + hard fallback for Monaco's hidden edit controls.
 *
 * This stylesheet belongs to the eagerly imported App shell (entry CSS), so it is applied long
 * before the lazy Monaco chunk. If the Monaco stylesheet has not arrived yet — or fails to load —
 * Monaco's edit-context `<textarea>` must still never be visible above the code, and the pane
 * must still have a definite flex box. Both rules mirror Monaco's own editor.css/reset.
 */
.editor-pane {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.editor-pane :deep(textarea.inputarea),
.editor-pane :deep(textarea.ime-text-area) {
  position: absolute !important;
  width: 1px !important;
  height: 1px !important;
  min-width: 0 !important;
  min-height: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  resize: none !important;
  overflow: hidden !important;
  color: transparent !important;
  background: transparent !important;
  opacity: 0 !important;
  pointer-events: none !important;
  z-index: -10 !important;
}
</style>
