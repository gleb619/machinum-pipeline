<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  defineComponent,
  h,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
} from 'vue'
import { fetchPipelineGraph } from '../graph/api'
import { savePipelineSource } from '../lib/api'
import {
  type EditorCursorStep,
  type EditorGraphNode,
  type EditorLens,
  type EditorLensAction,
  type EditorStepPayload,
  buildEditorLenses,
  cursorStepAt,
  replayAction,
  runAction,
} from './editor-run-actions'
import { EDITOR_TEXT } from './editor-text'
import { type EditorTheme, documentTheme, editorTheme, observeDocumentTheme } from './editor-theme'
import { fetchSource } from './source'
import type {
  EditorPaneFooterState,
  EditorPaneHandle,
  EditorPaneProps,
  PipelineCodeEditorHandle,
} from './types'

/**
 * Studio editor pane (layout.md §10.4).
 *
 * Monaco lives behind `defineAsyncComponent` + dynamic `import()`, so it never enters the entry
 * chunk. The source is fetched from `GET /api/pipelines/source` once per declared pipeline,
 * 500 ms after mount/activation (`reload`); a KeepAlive-cached pane keeps its buffer and never
 * refetches. Edits stay in memory until Save writes them through `PUT /api/pipelines/source`.
 *
 * `EditorLoading` fills the gap while the Monaco chunk and its stylesheet load: a blank pane for
 * the whole wait, then a flash of Monaco's raw edit-context `<textarea>` above unstyled code on a
 * slow first load, is not acceptable.
 *
 * The pane renders no chrome of its own: the save/format/find/problems/revert footer lives in the
 * workspace header and talks to this pane through {@link EditorPaneHandle} (`footer` snapshot +
 * action methods).
 *
 * Run/Replay from the editor use the same contract as the graph node menu: the cursor line maps
 * to a graph step (`editor-run-actions.ts`), and the pane emits `run-step`/`replay-step` — it never
 * calls the run API itself, so App owns save-before-run and `stopAfter`.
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
const PipelineCodeEditor = defineAsyncComponent({
  loader: () => import('./PipelineCodeEditor.vue'),
  loadingComponent: EditorLoading,
  delay: 0,
  timeout: 30_000,
})

const props = withDefaults(defineProps<EditorPaneProps>(), {
  autosave: 'manual',
  showHints: true,
})
const emit = defineEmits<{
  change: [text: string]
  'dirty-change': [dirty: boolean]
  toast: [message: string]
  /** CodeLens "Run pipe"/"Run process"/"Run": the whole declared runnable. */
  'run-pipeline': [payload: { declared: string; pipelineName?: string }]
  'run-step': [payload: EditorStepPayload]
  'replay-step': [payload: EditorStepPayload]
  /** CodeLens "Explain to here": App opens the explain view limited to this step. */
  'explain-target': [payload: { declared: string; stepIndex: number; pipelineName?: string }]
}>()

const SOURCE_DEBOUNCE_MS = 500

type Phase = 'loading' | 'ready' | 'error'

const phase = ref<Phase>('loading')
const text = ref('')
const savedText = ref('')
const error = ref('')
const saveError = ref('')
const saving = ref(false)
const problems = ref(0)
const cursorLine = ref<number | null>(null)
const theme = ref<EditorTheme>(editorTheme(documentTheme()))
const editor = ref<PipelineCodeEditorHandle | null>(null)
const dirty = computed(() => phase.value === 'ready' && text.value !== savedText.value)

/**
 * Snapshot handed to the workspace header. A computed keeps the identity story simple: the
 * header's `EditorFooter` re-renders only when one of the read fields actually changes.
 */
const footer = computed<EditorPaneFooterState>(() => ({
  dirty: dirty.value,
  saving: saving.value,
  disabled: phase.value !== 'ready',
  problems: problems.value,
  error: saveError.value,
  hasStep: phase.value === 'ready' && cursorStep.value !== null,
}))

/** Graph nodes for this file: supplied by the caller or fetched once per declared pipeline. */
const fetchedGraphNodes = ref<readonly EditorGraphNode[]>([])
const graphCache = new Map<string, readonly EditorGraphNode[]>()
let graphGeneration = 0

const graphNodes = computed<readonly EditorGraphNode[]>(
  () => props.graphNodes ?? fetchedGraphNodes.value,
)

/**
 * VS-Code-like inline actions for every step and `definePipeline(`/`defineProcess(` line. The
 * hints toggle publishes none of them; caret Run/Replay keep working either way.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const lenses = computed<readonly EditorLens[]>(() =>
  props.showHints ? buildEditorLenses(graphNodes.value, text.value) : [],
)

/** Step under the caret; `null` while the caret is off a step or the graph is unknown. */
const cursorStep = computed<EditorCursorStep | null>(() => {
  const line = cursorLine.value
  if (line === null) return null
  return cursorStepAt(graphNodes.value, line)
})

let timer: ReturnType<typeof setTimeout> | undefined
let autosaveTimer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let loadedFor: string | null = null
let pendingDeclared: string | null = null
let pendingLine: number | null = null
let emittedDirty = false
let disconnectTheme: (() => void) | undefined

function cancelTimer(): void {
  if (timer === undefined) return
  clearTimeout(timer)
  timer = undefined
}

function cancelAutosave(): void {
  if (autosaveTimer === undefined) return
  clearTimeout(autosaveTimer)
  autosaveTimer = undefined
}

/** Emit `dirty-change` exactly once per transition; called at every buffer mutation site. */
function syncDirty(): void {
  const next = dirty.value
  if (next === emittedDirty) return
  emittedDirty = next
  emit('dirty-change', next)
}

/** `delay-5s`/`delay-60s`: one save per quiet period; the mode is re-read when the timer fires. */
function scheduleAutosave(): void {
  cancelAutosave()
  if (!dirty.value) return
  if (props.autosave !== 'delay-5s' && props.autosave !== 'delay-60s') return
  const delay = props.autosave === 'delay-5s' ? 5_000 : 60_000
  autosaveTimer = setTimeout(() => {
    autosaveTimer = undefined
    if (props.autosave !== 'delay-5s' && props.autosave !== 'delay-60s') return
    void save()
  }, delay)
}

/** `on-blur`: leaving the window (Monaco included) writes a dirty buffer once. */
function onWindowBlur(): void {
  if (props.autosave === 'on-blur') void save()
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

async function run(declared: string, token: number): Promise<void> {
  try {
    const source = await fetchSource(declared)
    if (token !== generation) return
    text.value = source.text
    savedText.value = source.text
    loadedFor = declared
    saveError.value = ''
    phase.value = 'ready'
  } catch (failure) {
    if (token !== generation) return
    error.value = messageOf(failure)
    loadedFor = null
    phase.value = 'error'
  }
  syncDirty()
}

async function loadGraph(declared: string): Promise<void> {
  const cached = graphCache.get(declared)
  if (cached) {
    fetchedGraphNodes.value = cached
    return
  }
  const token = ++graphGeneration
  try {
    const response = await fetchPipelineGraph(declared)
    // Cursor mapping needs every export of the file: the caret sits in one source, not one export.
    const nodes: readonly EditorGraphNode[] = response.pipelines.flatMap(
      (pipeline) => pipeline.nodes,
    )
    graphCache.set(declared, nodes)
    if (token === graphGeneration && props.declared === declared) fetchedGraphNodes.value = nodes
  } catch {
    // A missing graph only disables Run/Replay; the editor itself keeps working.
    if (token === graphGeneration && props.declared === declared) fetchedGraphNodes.value = []
  }
}

function schedule(declared: string): void {
  cancelTimer()
  const token = ++generation
  pendingDeclared = declared
  phase.value = 'loading'
  error.value = ''
  saveError.value = ''
  problems.value = 0
  timer = setTimeout(() => {
    timer = undefined
    void run(declared, token)
  }, SOURCE_DEBOUNCE_MS)
}

/** Retry runs immediately; the 500 ms wait is only for the first activation of a tab. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function retry(): void {
  if (props.declared.length === 0) return
  cancelTimer()
  const token = ++generation
  pendingDeclared = props.declared
  phase.value = 'loading'
  error.value = ''
  saveError.value = ''
  void run(props.declared, token)
}

/**
 * Load the source and graph for `declared`, resetting save errors, cursor and the graph snapshot.
 * Called from `onMounted`/`onActivated`; idempotent for a buffer that is already loaded or already
 * on its way, so a KeepAlive re-activation never refetches or drops the buffer.
 */
function reload(declared: string): void {
  if (declared.length === 0) return
  if (loadedFor === declared && phase.value === 'ready') return
  if (timer !== undefined && pendingDeclared === declared) return
  saveError.value = ''
  problems.value = 0
  cursorLine.value = null
  fetchedGraphNodes.value = graphCache.get(declared) ?? []
  if (props.graphNodes === undefined) void loadGraph(declared)
  schedule(declared)
}

// vue-watch-allow: the async Monaco handle arrives late; the queued reveal must fire on binding.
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

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onEditorChange(next: string): void {
  text.value = next
  saveError.value = ''
  emit('change', next)
  syncDirty()
  scheduleAutosave()
}

async function save(): Promise<void> {
  if (phase.value !== 'ready' || saving.value) return
  cancelAutosave()
  const declared = props.declared
  const current = text.value
  if (loadedFor !== declared || current === savedText.value) return

  saving.value = true
  saveError.value = ''
  try {
    const result = await savePipelineSource(declared, current)
    if (props.declared !== declared) return
    text.value = result.text
    savedText.value = result.text
    syncDirty()
  } catch (failure) {
    if (props.declared !== declared) return
    const message = messageOf(failure)
    saveError.value = message
    emit('toast', `Error: ${EDITOR_TEXT.saveFailed}: ${message}`)
  } finally {
    saving.value = false
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onCursor(position: { line: number; col: number }): void {
  cursorLine.value = position.line
}

/** Payload for the step under the caret, or `null` when the pane cannot address one. */
function stepPayload(): EditorStepPayload | null {
  const step = cursorStep.value
  if (!step || phase.value !== 'ready' || saving.value) return null
  return runAction({ declared: props.declared, step, pipelineName: props.pipelineName })
}

function runAtCursor(): void {
  const payload = stepPayload()
  if (payload) emit('run-step', payload)
}

function replayAtCursor(): void {
  const step = cursorStep.value
  if (!step || phase.value !== 'ready' || saving.value) return
  emit(
    'replay-step',
    replayAction({ declared: props.declared, step, pipelineName: props.pipelineName }),
  )
}

/**
 * CodeLens click: the editor never calls the run API. "Run pipe"/"Run process" starts the whole
 * declared runnable, "Run step" reuses the cursor contract (`run-step`, tool name included),
 * "Replay to here" adds the step index so App can send `stopAfter`, and "Explain to here" emits
 * the target explain payload.
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onLensAction(action: EditorLensAction): void {
  if (phase.value !== 'ready' || saving.value) return
  const step = action.step
  if (action.kind === 'run-pipe') {
    emit('run-pipeline', {
      declared: props.declared,
      ...(props.pipelineName ? { pipelineName: props.pipelineName } : {}),
    })
    return
  }
  if (!step) return
  const context = { declared: props.declared, step, pipelineName: props.pipelineName }
  if (action.kind === 'run-step') {
    emit('run-step', runAction(context))
    return
  }
  if (action.kind === 'explain') {
    emit('explain-target', {
      declared: props.declared,
      stepIndex: step.stepIndex,
      ...(props.pipelineName ? { pipelineName: props.pipelineName } : {}),
    })
    return
  }
  emit('replay-step', replayAction(context))
}

/**
 * Ctrl/Cmd+Enter runs the step under the caret; Ctrl/Cmd+Shift+Enter replays to it.
 *
 * Monaco owns `Ctrl+S` inside its own action registry; these two live on the pane so the same
 * mapping works with any focused child (the VS Code webview calls the exposed handle instead).
 */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onKeydown(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.key !== 'Enter') return
  const step = cursorStep.value
  if (!step || phase.value !== 'ready' || saving.value) return
  event.preventDefault()
  event.stopPropagation()
  if (event.shiftKey) replayAtCursor()
  else runAtCursor()
}

function revert(): void {
  if (phase.value !== 'ready' || !dirty.value) return
  text.value = savedText.value
  saveError.value = ''
  cancelAutosave()
  syncDirty()
  editor.value?.focus()
}

function runEditorAction(action: 'format' | 'find' | 'problems'): void {
  if (phase.value !== 'ready' || saving.value) return
  const method = action === 'problems' ? 'nextMarker' : action
  editor.value?.[method]()
}

onMounted(() => {
  window.addEventListener('blur', onWindowBlur)
  theme.value = editorTheme(documentTheme())
  disconnectTheme = observeDocumentTheme((next) => {
    theme.value = next
  })
  reload(props.declared)
})

onActivated(() => reload(props.declared))

onDeactivated(() => cancelTimer())

onBeforeUnmount(() => {
  window.removeEventListener('blur', onWindowBlur)
  cancelTimer()
  cancelAutosave()
  generation++
  disconnectTheme?.()
  disconnectTheme = undefined
})

defineExpose<EditorPaneHandle>({
  revealLine,
  save,
  revert,
  format: () => runEditorAction('format'),
  find: () => runEditorAction('find'),
  problems: () => runEditorAction('problems'),
  runAtCursor,
  replayAtCursor,
  get cursorStep() {
    return cursorStep.value
  },
  get footer() {
    return footer.value
  },
})
</script>

<template>
  <section
    data-testid="editor-pane"
    class="editor-pane relative h-full w-full overflow-hidden"
    :aria-label="EDITOR_TEXT.ariaLabel"
    @keydown.capture="onKeydown"
  >
    <div class="relative min-h-0 flex-1 overflow-hidden">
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

      <PipelineCodeEditor
        v-else
        ref="editor"
        :value="text"
        :theme="theme"
        :dirty="dirty"
        :lenses="lenses"
        @update:value="onEditorChange"
        @save="save"
        @cursor="onCursor"
        @markers="problems = $event"
        @lens-action="onLensAction"
      />
    </div>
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
