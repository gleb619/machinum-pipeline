<script setup lang="ts">
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { EditorTypingsPayload } from '../lib/editor-typings-api'
import {
  editorTypingUri,
  fetchEditorTypings,
  readCachedEditorTypings,
} from '../lib/editor-typings-api'
import type { EditorTheme } from './editor-theme'
import {
  MT_CORE_TYPINGS_FALLBACK,
  MT_CORE_TYPING_FILE,
  MT_EDITOR_COMPILER_OPTIONS,
  MT_EDITOR_MODEL_URI,
} from './editor-typings'
import type { PipelineCodeEditorHandle } from './types'

/**
 * Heavy Monaco host (layout.md §10.4). Imported only by {@link EditorPane}'s dynamic import, so
 * every byte here lands in a separate chunk plus the two worker assets.
 *
 * The editor is editable: user input is emitted as `update:value`/`change`, while programmatic
 * value changes (load/revert) are applied only when the pane is not dirty.
 *
 * Typings (plan T447): the real `@mt/*` declaration files come from `GET /api/editor/typings` and
 * are registered as `file:///node_modules/...` extra libs; the curated string is only the
 * fallback for a cold offline start. See `./editor-typings.ts` for the model URI / `paths` bridge.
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

const typescript = monaco.typescript

function enumValue<T>(table: unknown, name: string | undefined, fallback: T): T {
  if (name === undefined) return fallback
  const value = (table as Record<string, unknown>)[name]
  return typeof value === 'number' ? (value as T) : fallback
}

typescript.typescriptDefaults.setCompilerOptions({
  allowNonTsExtensions: true,
  noEmit: MT_EDITOR_COMPILER_OPTIONS.noEmit,
  strict: MT_EDITOR_COMPILER_OPTIONS.strict,
  noImplicitAny: MT_EDITOR_COMPILER_OPTIONS.noImplicitAny,
  skipLibCheck: MT_EDITOR_COMPILER_OPTIONS.skipLibCheck,
  esModuleInterop: MT_EDITOR_COMPILER_OPTIONS.esModuleInterop,
  allowJs: MT_EDITOR_COMPILER_OPTIONS.allowJs,
  types: MT_EDITOR_COMPILER_OPTIONS.types,
  baseUrl: MT_EDITOR_COMPILER_OPTIONS.baseUrl,
  paths: MT_EDITOR_COMPILER_OPTIONS.paths,
  target: enumValue<monaco.typescript.ScriptTarget>(
    typescript.ScriptTarget,
    MT_EDITOR_COMPILER_OPTIONS.target,
    typescript.ScriptTarget.ESNext,
  ),
  module: enumValue<monaco.typescript.ModuleKind>(
    typescript.ModuleKind,
    MT_EDITOR_COMPILER_OPTIONS.module,
    typescript.ModuleKind.ESNext,
  ),
  moduleResolution: enumValue<monaco.typescript.ModuleResolutionKind>(
    typescript.ModuleResolutionKind,
    MT_EDITOR_COMPILER_OPTIONS.moduleResolution,
    typescript.ModuleResolutionKind.NodeJs,
  ),
})

let fallbackLib: monaco.IDisposable | undefined = typescript.typescriptDefaults.addExtraLib(
  MT_CORE_TYPINGS_FALLBACK,
  MT_CORE_TYPING_FILE,
)
let realLibs: monaco.IDisposable[] = []
let appliedVersion: string | null = null
let typingsRequested = false

/**
 * Swap the fallback for the real declaration bundle. Re-applying the same `version` is a no-op,
 * so the cached copy and a later fetch of the same bundle do not register duplicate libs.
 */
function applyEditorTypings(payload: EditorTypingsPayload): void {
  if (payload.version === appliedVersion) return
  for (const lib of realLibs) lib.dispose()
  realLibs = payload.files.map((file) =>
    typescript.typescriptDefaults.addExtraLib(file.content, editorTypingUri(file.path)),
  )
  appliedVersion = payload.version
  fallbackLib?.dispose()
  fallbackLib = undefined
}

/** Cached bundle synchronously, then a background refresh — the editor never waits on the API. */
function loadEditorTypings(): void {
  const cached = readCachedEditorTypings()
  if (cached) applyEditorTypings(cached)
  if (typingsRequested) return
  typingsRequested = true
  void fetchEditorTypings().then((payload) => {
    if (payload) applyEditorTypings(payload)
  })
}

const host = ref<HTMLDivElement | null>(null)
const styled = ref(false)
let editor: monaco.editor.IStandaloneCodeEditor | undefined
let model: monaco.editor.ITextModel | undefined
let markerSubscription: { dispose(): void } | undefined
let frame: number | undefined
let applyingExternal = false

function editorModel(value: string): monaco.editor.ITextModel {
  const uri = monaco.Uri.parse(MT_EDITOR_MODEL_URI)
  const existing = monaco.editor.getModel(uri)
  if (existing) {
    if (existing.getValue() !== value) existing.setValue(value)
    return existing
  }
  return monaco.editor.createModel(value, 'typescript', uri)
}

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
  const current = editor?.getModel()
  if (!current) return 0
  return monaco.editor.getModelMarkers({ resource: current.uri }).length
}

function updateMarkers(): void {
  emit('markers', markerCount())
}

function createEditor(): void {
  if (!host.value) return
  model = editorModel(props.value)
  const instance = monaco.editor.create(host.value, {
    model,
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
  loadEditorTypings()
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
  model?.dispose()
  model = undefined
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
