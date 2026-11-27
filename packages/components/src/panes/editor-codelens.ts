/**
 * Monaco CodeLens bridge for the pipeline editor (layout.md §10.4).
 *
 * The pane renders one VS-Code-like lens row per step call line ("▶ Run pipe", "▶ Run step",
 * "⟲ Replay to here", "? Explain to here"). Monaco asks a *language* provider for lenses, so the
 * command handlers must be module singletons: several kept-alive panes share one editor model
 * URI, and a per-instance provider would duplicate every row.
 *
 * The bridge is intentionally dumb — it holds the rows the visible pane published and forwards a
 * click to that pane's handler. Building the rows stays in `editor-run-actions.ts`, and the pane
 * decides who owns the shared model (see `PipelineCodeEditor.vue`).
 */
import * as monaco from 'monaco-editor'
import type { EditorLens, EditorLensAction } from './editor-run-actions'
import { MT_EDITOR_MODEL_URI } from './editor-typings'

const COMMAND_PREFIX = 'mt.editor.lens'
const LENS_KINDS: readonly EditorLensAction['kind'][] = [
  'run-pipe',
  'run-step',
  'replay',
  'explain',
]

const changeEmitter = new monaco.Emitter<monaco.languages.CodeLensProvider>()
const commandDisposables: monaco.IDisposable[] = []
let registration: monaco.IDisposable | undefined
let activeLenses: readonly EditorLens[] = []
let dispatch: ((action: EditorLensAction) => void) | null = null

function lensesForModel(target: monaco.editor.ITextModel): monaco.languages.CodeLens[] {
  const maxLine = target.getLineCount()
  const lenses: monaco.languages.CodeLens[] = []
  for (const lens of activeLenses) {
    const line = Math.min(Math.max(1, Math.trunc(lens.line)), maxLine)
    const column = target.getLineMaxColumn(line)
    const range = {
      startLineNumber: line,
      startColumn: column,
      endLineNumber: line,
      endColumn: column,
    }
    for (const action of lens.actions) {
      lenses.push({
        range,
        id: `${COMMAND_PREFIX}.${action.kind}:${line}:${action.step?.stepIndex ?? 0}`,
        command: {
          id: `${COMMAND_PREFIX}.${action.kind}`,
          title: action.label,
          tooltip: action.title,
          arguments: [action],
        },
      })
    }
  }
  return lenses
}

const provider: monaco.languages.CodeLensProvider = {
  onDidChange: changeEmitter.event,
  provideCodeLenses(target) {
    if (target.uri.toString() !== MT_EDITOR_MODEL_URI) return { lenses: [] }
    return { lenses: lensesForModel(target) }
  },
}

/** Register the shared provider and the lens commands; safe to call from every pane. */
export function registerEditorCodeLens(): void {
  if (registration) return
  for (const kind of LENS_KINDS) {
    commandDisposables.push(
      monaco.editor.registerCommand(
        `${COMMAND_PREFIX}.${kind}`,
        (_accessor: unknown, action: EditorLensAction) => {
          dispatch?.(action)
        },
      ),
    )
  }
  registration = monaco.languages.registerCodeLensProvider('typescript', provider)
}

/** Publish the visible pane's rows (a `null` handler clears the rows: no pane owns the model). */
export function setEditorLenses(
  lenses: readonly EditorLens[],
  handler: ((action: EditorLensAction) => void) | null,
): void {
  activeLenses = lenses
  dispatch = handler
  changeEmitter.fire(provider)
}
