<script setup lang="ts">
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { EditorTheme } from './editor-theme'

/**
 * Read-only Monaco host for the explorer `file:<path>` tab (T419). Imported only through
 * `FileView`'s dynamic import, so it lands in the same lazy chunk family as the pipeline editor.
 * No typings, no lenses, no save path: the viewer never writes.
 */
const props = defineProps<{
  value: string
  /** Monaco language id (`typescript`, `json`, `markdown`, …); `plaintext` when unknown. */
  language: string
  theme: EditorTheme
}>()

if (!globalThis.MonacoEnvironment) {
  globalThis.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      return label === 'typescript' || label === 'javascript' ? new TsWorker() : new EditorWorker()
    },
  }
}

const host = ref<HTMLElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | null = null

onMounted(() => {
  if (!host.value) return
  editor = monaco.editor.create(host.value, {
    value: props.value,
    language: props.language,
    theme: props.theme,
    readOnly: true,
    minimap: { enabled: false },
    automaticLayout: true,
    scrollBeyondLastLine: false,
    fontSize: 12,
  })
})

watch(
  () => [props.value, props.language] as const,
  ([value, language]) => {
    if (!editor) return
    const model = editor.getModel()
    if (model && model.getLanguageId() !== language) {
      monaco.editor.setModelLanguage(model, language)
    }
    if (editor.getValue() !== value) editor.setValue(value)
  },
)

watch(
  () => props.theme,
  (theme) => {
    monaco.editor.setTheme(theme)
  },
)

onBeforeUnmount(() => {
  editor?.dispose()
  editor = null
})
</script>

<template>
  <div ref="host" data-testid="file-code-viewer" class="h-full w-full" />
</template>
