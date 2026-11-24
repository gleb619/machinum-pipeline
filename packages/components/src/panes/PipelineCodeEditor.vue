<script setup lang="ts">
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { EditorTheme } from './editor-theme'
import { MT_CORE_TYPINGS, MT_CORE_TYPING_FILE } from './editor-typings'

/**
 * Heavy Monaco host (layout.md §10.4). Imported only by {@link EditorPane}'s dynamic import, so
 * every byte here lands in a separate chunk plus the two worker assets.
 */
const props = defineProps<{ value: string; theme: EditorTheme }>()
const emit = defineEmits<{ cursor: [payload: { line: number; col: number }] }>()

globalThis.MonacoEnvironment = {
  getWorker(_workerId: string, label: string): Worker {
    return label === 'typescript' || label === 'javascript' ? new TsWorker() : new EditorWorker()
  },
}

monaco.typescript.typescriptDefaults.setCompilerOptions({
  allowNonTsExtensions: true,
  noEmit: true,
  strict: true,
  target: monaco.typescript.ScriptTarget.ESNext,
  module: monaco.typescript.ModuleKind.ESNext,
  moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
})
monaco.typescript.typescriptDefaults.addExtraLib(MT_CORE_TYPINGS, MT_CORE_TYPING_FILE)

const host = ref<HTMLDivElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | undefined

onMounted(() => {
  if (!host.value) return
  editor = monaco.editor.create(host.value, {
    value: props.value,
    language: 'typescript',
    theme: props.theme,
    readOnly: true,
    domReadOnly: true,
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    renderLineHighlight: 'none',
    contextmenu: false,
    fontSize: 13,
    tabSize: 2,
  })
  editor.onDidChangeCursorPosition((event) => {
    emit('cursor', { line: event.position.lineNumber, col: event.position.column })
  })
})

watch(
  () => props.value,
  (next) => {
    if (editor && editor.getValue() !== next) editor.setValue(next)
  },
)

watch(
  () => props.theme,
  (next) => monaco.editor.setTheme(next),
)

function revealLine(line: number): void {
  if (!editor) return
  const target = Math.max(1, Math.trunc(line))
  editor.revealLineInCenter(target)
  editor.setPosition({ lineNumber: target, column: 1 })
}

defineExpose({ revealLine })

onBeforeUnmount(() => {
  editor?.dispose()
  editor = undefined
})
</script>

<template>
  <div ref="host" class="h-full w-full" />
</template>
