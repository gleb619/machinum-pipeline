<script setup lang="ts">
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { EditorTheme } from './editor-theme'
import { MT_CORE_TYPINGS, MT_CORE_TYPING_FILE } from './editor-typings'
import type { PipelineCodeEditorHandle } from './types'

/**
 * Heavy Monaco host (layout.md §10.4). Imported only by {@link EditorPane}'s dynamic import, so
 * every byte here lands in a separate chunk plus the two worker assets.
 *
 * The editor is editable: user input is emitted as `update:value`/`change`, while programmatic
 * value changes (load/revert) are applied only when the pane is not dirty.
 */
const props = withDefaults(defineProps<{ value: string; theme: EditorTheme; dirty?: boolean }>(), {
  dirty: false,
})
const emit = defineEmits<{
  cursor: [payload: { line: number; col: number }]
  'update:value': [text: string]
  change: [text: string]
  save: []
  markers: [count: number]
}>()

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
const styled = ref(false)
let editor: monaco.editor.IStandaloneCodeEditor | undefined
let markerSubscription: { dispose(): void } | undefined
let frame: number | undefined
let applyingExternal = false

/**
 * Monaco splits its stylesheet from its JS chunk. If the editor is created before that CSS is
 * applied, the native edit-context `<textarea>` is laid out as a normal control and the code
 * lines flow below it. `.monaco-aria-container` is a stable Monaco-only rule (`left: -999em`),
 * so a detached probe tells us whether the stylesheet is live yet.
 */
const MAX_STYLE_FRAMES = 120

function monacoCssReady(): boolean {
  const probe = document.createElement('div')
  probe.className = 'monaco-aria-container'
  probe.style.cssText = 'position:absolute;visibility:hidden'
  document.body.appendChild(probe)
  const left = getComputedStyle(probe).left
  probe.remove()
  return left.startsWith('-')
}

function markerCount(): number {
  const model = editor?.getModel()
  if (!model) return 0
  return monaco.editor.getModelMarkers({ resource: model.uri }).length
}

function updateMarkers(): void {
  emit('markers', markerCount())
}

function createEditor(): void {
  if (!host.value) return
  const instance = monaco.editor.create(host.value, {
    value: props.value,
    language: 'typescript',
    theme: props.theme,
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    renderLineHighlight: 'none',
    contextmenu: false,
    lineNumbers: 'on',
    lineNumbersMinChars: 3,
    fontSize: 13,
    tabSize: 2,
  })
  editor = instance

  instance.onDidChangeCursorPosition((event) => {
    emit('cursor', { line: event.position.lineNumber, col: event.position.column })
  })
  instance.onDidChangeModelContent(() => {
    if (applyingExternal) return
    const next = instance.getValue()
    emit('update:value', next)
    emit('change', next)
    updateMarkers()
  })
  instance.addAction({
    id: 'mt.pipelineSource.save',
    label: 'Save pipeline source',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
    run: () => {
      emit('save')
    },
  })
  markerSubscription = monaco.editor.onDidChangeMarkers(() => updateMarkers())

  // `automaticLayout` catches later resizes; one explicit layout settles the initial splitpanes
  // geometry, which can still be 0×0 during the first frame after the async chunk mounts.
  frame = requestAnimationFrame(() => {
    frame = undefined
    instance.layout()
    styled.value = true
    updateMarkers()
  })
}

function mountWhenStyled(attempt = 0): void {
  if (!host.value) return
  if (!monacoCssReady() && attempt < MAX_STYLE_FRAMES) {
    frame = requestAnimationFrame(() => mountWhenStyled(attempt + 1))
    return
  }
  createEditor()
}

onMounted(() => {
  mountWhenStyled()
})

watch(
  () => [props.value, props.dirty] as const,
  ([next, dirty]) => {
    if (!editor || dirty || editor.getValue() === next) return
    applyingExternal = true
    try {
      editor.setValue(next)
    } finally {
      applyingExternal = false
    }
    updateMarkers()
  },
)

watch(
  () => props.theme,
  (next) => monaco.editor.setTheme(next),
)

function focus(): void {
  editor?.focus()
}

function revealLine(line: number): void {
  if (!editor) return
  const target = Math.max(1, Math.trunc(line))
  editor.revealLineInCenter(target)
  editor.setPosition({ lineNumber: target, column: 1 })
}

function format(): void {
  focus()
  void editor?.getAction('editor.action.formatDocument')?.run()
}

function find(): void {
  focus()
  void editor?.getAction('actions.find')?.run()
}

function nextMarker(): void {
  if (markerCount() === 0) return
  focus()
  void editor?.getAction('editor.action.marker.next')?.run()
}

defineExpose<PipelineCodeEditorHandle>({ revealLine, focus, format, find, nextMarker })

onBeforeUnmount(() => {
  if (frame !== undefined) cancelAnimationFrame(frame)
  frame = undefined
  markerSubscription?.dispose()
  markerSubscription = undefined
  editor?.dispose()
  editor = undefined
})
</script>

<template>
  <div class="code-editor-shell h-full w-full min-h-0 min-w-0">
    <div
      ref="host"
      data-testid="editor-code"
      class="code-editor-host h-full w-full transition-opacity duration-150"
      :class="styled ? 'opacity-100' : 'opacity-0'"
    />
  </div>
</template>

<style scoped>
/*
 * Monaco needs a host with a definite (non-zero) box before `create()`. The shell fills the
 * editor pane; the host fills the shell absolutely, so the editor cannot collapse to the height
 * of its own content while splitpanes is still measuring.
 */
.code-editor-shell {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.code-editor-host {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.code-editor-host :deep(.monaco-editor) {
  width: 100%;
  height: 100%;
}
</style>
