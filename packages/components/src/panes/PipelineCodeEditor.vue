<script setup lang="ts">
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import type { EditorTypingsPayload } from '../lib/editor-typings-api'
import {
  editorTypingUri,
  fetchEditorTypings,
  readCachedEditorTypings,
} from '../lib/editor-typings-api'
import { registerEditorCodeLens, setEditorLenses } from './editor-codelens'
import { type EditorLens, type EditorLensAction, applyLensEdit } from './editor-run-actions'
import type { EditorTheme } from './editor-theme'
import {
  MT_CORE_TYPINGS_FALLBACK,
  MT_CORE_TYPING_FILE,
  MT_EDITOR_COMPILER_OPTIONS,
  MT_EDITOR_MODEL_URI,
} from './editor-typings'
import * as monaco from './monaco'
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
const props = withDefaults(
  defineProps<{
    value: string
    theme: EditorTheme
    dirty?: boolean
    /** VS-Code-like inline actions, one row per pipeline step line (see `buildEditorLenses`). */
    lenses?: readonly EditorLens[]
  }>(),
  { dirty: false, lenses: () => [] },
)
const emit = defineEmits<{
  cursor: [payload: { line: number; col: number }]
  'update:value': [text: string]
  change: [text: string]
  save: []
  markers: [count: number]
  'lens-action': [action: EditorLensAction]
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
/**
 * `KeepAlive` keeps this pane mounted after a tab switch, but the Monaco widget is the single
 * biggest per-tab allocation (DOM subtree, view state, decoration cache, layout observers). The
 * *model* must stay alive: every pane shares one `MT_EDITOR_MODEL_URI` text model, so disposing it
 * here would blank the other kept-alive panes and lose the dirty buffer. We therefore dispose only
 * the editor widget on deactivate and recreate it on activate from the surviving model + a saved
 * view state (cursor, scroll, folding).
 *
 * The TypeScript worker is shared for the same reason: Monaco keeps one worker per language for
 * the whole page and exposes no terminate hook, so it cannot be released per tab. Worker memory is
 * therefore part of the fixed Monaco floor, not a per-tab cost; the widget is the per-tab win.
 */
let deactivated = false
let savedViewState: monaco.editor.ICodeEditorViewState | null = null
/**
 * Dirty text snapshot taken on deactivate. A string per kept tab is orders of magnitude cheaper
 * than an editor widget, and it keeps the buffer safe even if another pane disposes the shared
 * model while this one is hidden (the model is shared via `MT_EDITOR_MODEL_URI`).
 */
let preservedText: string | null = null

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

function countLineBreaks(value: string): number {
  let count = 0
  for (const char of value) {
    if (char === '\n') count += 1
  }
  return count
}

function updateMarkers(): void {
  emit('markers', markerCount())
}

/**
 * CodeLens rows live in a module singleton (`editor-codelens.ts`): Monaco registers them per
 * language, and every kept-alive pane shares one model URI. The pane only decides which instance
 * owns the shared model and publishes its rows. Lenses are pure decorations — no model edits, so
 * undo/redo and the dirty flow are untouched.
 */

/**
 * Lens lines this instance owns; shifted by edits, replaced when the graph re-registers.
 *
 * Every pane renders its own Monaco instance but they share one model URI, so only the pane that
 * is currently on screen may publish lens rows and receive clicks (`KeepAlive` re-activation
 * claims ownership).
 */
const ownerToken = {}
let lensOwner: object | null = null
let liveLenses: readonly EditorLens[] = []
let lensRefreshTimer: ReturnType<typeof setTimeout> | undefined

function ownsLenses(): boolean {
  return lensOwner === ownerToken
}

function refreshLenses(): void {
  if (!ownsLenses()) return
  if (lensRefreshTimer !== undefined) clearTimeout(lensRefreshTimer)
  lensRefreshTimer = setTimeout(() => {
    lensRefreshTimer = undefined
    if (!ownsLenses()) return
    setEditorLenses(liveLenses, (action) => emit('lens-action', action))
  }, 250)
}

/** This pane is the visible one: publish its rows and route lens clicks to its events. */
function claimLenses(): void {
  lensOwner = ownerToken
  if (lensRefreshTimer !== undefined) clearTimeout(lensRefreshTimer)
  lensRefreshTimer = undefined
  setEditorLenses(liveLenses, (action) => emit('lens-action', action))
}

function releaseLenses(): void {
  if (!ownsLenses()) return
  lensOwner = null
  setEditorLenses([], null)
}

function createEditor(): void {
  if (deactivated || !host.value || editor) return
  registerEditorCodeLens()
  // A dirty buffer must survive the deactivate/activate cycle: the shared model already holds
  // the user's text, so never overwrite it with a (possibly stale) parent `value`.
  const current = monaco.editor.getModel(monaco.Uri.parse(MT_EDITOR_MODEL_URI))
  const dirtyText = current?.getValue() ?? preservedText
  model = editorModel(props.dirty && dirtyText !== null ? dirtyText : props.value)
  preservedText = null
  const instance = monaco.editor.create(host.value, {
    model,
    theme: props.theme,
    automaticLayout: true,
    codeLens: true,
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
  if (savedViewState) {
    instance.restoreViewState(savedViewState)
    savedViewState = null
  }
  liveLenses = props.lenses
  claimLenses()

  instance.onDidChangeCursorPosition((event) => {
    emit('cursor', { line: event.position.lineNumber, col: event.position.column })
  })
  instance.onDidChangeModelContent((event) => {
    if (applyingExternal) return
    const next = instance.getValue()
    for (const change of event.changes) {
      liveLenses = applyLensEdit(liveLenses, {
        startLine: change.range.startLineNumber,
        endLine: change.range.endLineNumber,
        insertedLines: countLineBreaks(change.text),
      })
    }
    if (event.changes.length > 0) refreshLenses()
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
  if (deactivated || !host.value) return
  if (!monacoCssReady() && attempt < MAX_STYLE_FRAMES) {
    frame = requestAnimationFrame(() => mountWhenStyled(attempt + 1))
    return
  }
  createEditor()
}

/** Drop the Monaco widget but keep the shared model, so text/undo/dirty state survive. */
function disposeEditor(): void {
  if (frame !== undefined) {
    cancelAnimationFrame(frame)
    frame = undefined
  }
  if (!editor) return
  savedViewState = editor.saveViewState()
  preservedText = editor.getValue()
  markerSubscription?.dispose()
  markerSubscription = undefined
  releaseLenses()
  editor.dispose()
  editor = undefined
  styled.value = false
}

onMounted(() => {
  loadEditorTypings()
  mountWhenStyled()
})

// Tab switch back to a kept-alive pane: that pane owns the shared model and its lens rows.
onActivated(() => {
  const wasDeactivated = deactivated
  deactivated = false
  if (wasDeactivated) mountWhenStyled()
  if (editor) claimLenses()
})

// Tab switched away: release the widget (largest win) but not the shared text model.
onDeactivated(() => {
  deactivated = true
  disposeEditor()
})

// vue-watch-allow: Monaco is an async side effect; the editor handle may not exist at prop time.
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

// vue-watch-allow: CodeLens rows live in Monaco and depend on the async editor handle.
watch(
  () => props.lenses,
  (next) => {
    liveLenses = next ?? []
    if (!ownsLenses()) return
    claimLenses()
  },
)

// vue-watch-allow: the Monaco theme is a global editor side effect, not render state.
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
  if (lensRefreshTimer !== undefined) clearTimeout(lensRefreshTimer)
  lensRefreshTimer = undefined
  releaseLenses()
  liveLenses = []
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

/*
 * Low-contrast CodeLens row: always visible (VS Code shows lenses permanently) but quiet, so it
 * never competes with the code. Hover lifts it to the editor's normal link colour.
 */
.code-editor-host :deep(.codelens-decoration) {
  font-size: 11px;
  line-height: 16px;
  opacity: 0.75;
}

.code-editor-host :deep(.codelens-decoration > a) {
  color: rgb(110, 118, 129);
}

.code-editor-host :deep(.codelens-decoration > a:hover) {
  color: rgb(37, 99, 235);
  opacity: 1;
}
</style>
