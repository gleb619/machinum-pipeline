/**
 * Line → step mapping for running a pipeline from the editor cursor (layout.md §10.4).
 *
 * The Monaco pane, the workspace header and the VS Code extension all need the same answer to
 * "which step sits under the caret?". Keeping that mapping here — pure, without Monaco or the
 * run API — lets the extension reuse it and keeps the pane testable.
 *
 * The payloads mirror the graph node menu contract (`run-pipeline` / `replay-pipeline` in
 * `GraphPane`): a run/replay is addressed by the declared pipeline file plus the 1-based step
 * index, and a tool step additionally carries its tool name so the caller can use the standalone
 * tool endpoint. A replay stops after that step, so the caller adds
 * `stopAfter: { stepIndex }` when it starts the run.
 */

/** Kinds that never own a source line: aggregate lane labels and subflow group boxes. */
const NON_STEP_KINDS: ReadonlySet<string> = new Set(['lane', 'group'])

/** Kinds that can be addressed on their own ("Run step"), as opposed to the pipeline boundary. */
const RUN_STEP_KINDS: ReadonlySet<string> = new Set(['tool', 'flatMap', 'tap', 'subflow', 'fork'])

/** Declared argument of a tool step (`Tool.args`), used to prefill a standalone tool run. */
export interface EditorStepArg {
  readonly name: string
  readonly target?: 'item' | 'meta' | 'variable'
  readonly required?: boolean
  readonly default?: string
}

/** Structural subset of `PipelineGraphNode` needed for cursor mapping. */
export interface EditorGraphNode {
  readonly id: string
  readonly kind: string
  readonly name: string
  readonly loc?: { readonly line: number }
  /** Declared tool arguments; the CodeLens "Run step" prefills them. */
  readonly args?: readonly EditorStepArg[]
}

/** The step under the caret. */
export interface EditorCursorStep {
  /** 1-based step index (`#N` suffix of the graph node id). */
  readonly stepIndex: number
  /** 1-based source line of the step's call site. */
  readonly line: number
  /** Operator-facing step name (`node.name`). */
  readonly name: string
  /** Graph kind (`tool`, `flatMap`, `fork`, …). */
  readonly kind: string
  /** Tool name for `tool` steps; the caller uses it for the standalone `mt tool` run. */
  readonly toolName?: string
  /** Declared tool arguments, so a CodeLens run can prefill the standalone tool input. */
  readonly args?: readonly EditorStepArg[]
}

/** Everything the action builders need: the file, the step and the selected export. */
export interface EditorRunContext {
  /** `mt.json` declared pipeline file, e.g. `pipelines/pipe01.ts`. */
  readonly declared: string
  readonly step: EditorCursorStep
  /** Selected pipeline export; omitted when the file exports a single default pipeline. */
  readonly pipelineName?: string
}

/**
 * Payload emitted as `run-step` / `replay-step`.
 *
 * App forwards `stepIndex` (and `stopAfter` for a replay) to `POST /api/runs/start`; a tool step
 * runs through `POST /api/tools/run` with `toolName`.
 */
export interface EditorStepPayload {
  readonly declared: string
  readonly stepIndex: number
  readonly pipelineName?: string
  readonly toolName?: string
  /** Graph kind, so App can tell a tool step from a structural one. */
  readonly kind?: string
  /** Declared tool arguments for a tool step (prefill for the standalone run). */
  readonly args?: readonly EditorStepArg[]
}

/** 1-based step index from a node id suffix (`…#3`), including branch/container ids. */
export function stepIndexOf(nodeId: string): number | undefined {
  const match = /#(\d+)$/.exec(nodeId)
  const raw = match?.[1]
  if (!raw) return undefined
  const index = Number(raw)
  return Number.isInteger(index) && index > 0 ? index : undefined
}

/**
 * Deepest step whose call site starts at or above `line`.
 *
 * Lane labels and container group boxes are skipped, as are nodes without a `loc`. Ties keep the
 * first node (graph order puts the owner before its children).
 */
export function stepAtLine(
  nodes: readonly EditorGraphNode[],
  line: number,
): EditorGraphNode | undefined {
  if (!Number.isFinite(line)) return undefined
  let best: EditorGraphNode | undefined
  let bestLine = -1
  for (const node of nodes) {
    if (NON_STEP_KINDS.has(node.kind)) continue
    const nodeLine = node.loc?.line
    if (nodeLine === undefined || nodeLine > line) continue
    if (nodeLine > bestLine) {
      best = node
      bestLine = nodeLine
    }
  }
  return best
}

/** Turn a graph node into the cursor step, or `null` when it cannot be addressed by index. */
export function toCursorStep(node: EditorGraphNode): EditorCursorStep | null {
  const stepIndex = stepIndexOf(node.id)
  const line = node.loc?.line
  if (stepIndex === undefined || line === undefined) return null
  return {
    stepIndex,
    line,
    name: node.name,
    kind: node.kind,
    ...(node.kind === 'tool' ? { toolName: node.name } : {}),
    ...(node.args && node.args.length > 0 ? { args: node.args } : {}),
  }
}

/** Cursor line → cursor step (one call site, no Monaco). */
export function cursorStepAt(
  nodes: readonly EditorGraphNode[],
  line: number,
): EditorCursorStep | null {
  const node = stepAtLine(nodes, line)
  return node ? toCursorStep(node) : null
}

function payloadFor(context: EditorRunContext): EditorStepPayload {
  const { declared, step, pipelineName } = context
  return {
    declared,
    stepIndex: step.stepIndex,
    ...(pipelineName ? { pipelineName } : {}),
    ...(step.toolName ? { toolName: step.toolName } : {}),
    kind: step.kind,
    ...(step.args && step.args.length > 0 ? { args: step.args } : {}),
  }
}

/** `run-step` payload: run the step's pipeline (or tool) from its source. */
export function runAction(context: EditorRunContext): EditorStepPayload {
  return payloadFor(context)
}

/** `replay-step` payload: same fields; the caller adds `stopAfter: { stepIndex }`. */
export function replayAction(context: EditorRunContext): EditorStepPayload {
  return payloadFor(context)
}

/**
 * What a whole-runnable lens starts: a `definePipeline()` pipeline or a `defineProcess()`
 * process. Both run through the same `run-pipeline` payload (the declared runnable).
 */
export type EditorRunnableKind = 'pipeline' | 'process'

/** One `definePipeline(` / `defineProcess(` call site found in the source text. */
export interface EditorDefinition {
  readonly kind: EditorRunnableKind
  /** 1-based source line of the definition call. */
  readonly line: number
}

/** CodeLens actions placed at the end of a step's call line (layout.md section 10.4). */
export type EditorLensKind = 'run-pipe' | 'run-step' | 'replay' | 'explain'

/** One clickable lens; `step` is absent only for a whole-runnable run. */
export interface EditorLensAction {
  readonly kind: EditorLensKind
  readonly label: string
  readonly title: string
  readonly step?: EditorCursorStep
  /** Set on a definition-line lens so the caller can tell a process from a pipeline. */
  readonly runnableKind?: EditorRunnableKind
}

/** Lens set for one source line; Monaco renders them on one row after the code. */
export interface EditorLens {
  readonly line: number
  readonly actions: readonly EditorLensAction[]
}

/** VS-Code-like labels; kept here so the pane, the tests and the extension share them. */
export const EDITOR_LENS_LABELS = {
  runPipe: '\u25b6 Run pipe',
  runProcess: '\u25b6 Run process',
  run: '\u25b6 Run',
  runStep: '\u25b6 Run step',
  replay: '\u27f2 Replay to here',
  explain: '? Explain to here',
} as const

export const EDITOR_LENS_TITLES = {
  runPipe: 'Run the whole pipeline',
  runProcess: 'Run the whole process',
  run: 'Run the whole pipeline',
  runStep: 'Run this step (tool steps run standalone with their declared defaults)',
  replay: 'Run until this step, then pause and show the exchange',
  explain: 'Explain the pipeline only up to this step',
} as const

/**
 * Runnable definition call sites, scanned from the source text.
 *
 * Graph nodes carry no location for the `definePipeline()` / `defineProcess()` calls themselves,
 * so the editor finds them client-side. Line comments and doc-comment continuation lines are
 * skipped; a definition mentioned inside a string still matches (the scan errs towards showing a
 * run lens over hiding a real one).
 */
const PIPELINE_DEFINITION = /\bdefinePipeline\s*(?:<[^\n(]*>)?\s*\(/
const PROCESS_DEFINITION = /\bdefineProcess\s*(?:<[^\n(]*>)?\s*\(/

export function findRunnableDefinitions(sourceText: string): EditorDefinition[] {
  const definitions: EditorDefinition[] = []
  for (const [index, raw] of sourceText.split('\n').entries()) {
    const trimmed = raw.trimStart()
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue
    const code = raw.split('//')[0] ?? ''
    if (PROCESS_DEFINITION.test(code)) definitions.push({ kind: 'process', line: index + 1 })
    else if (PIPELINE_DEFINITION.test(code)) definitions.push({ kind: 'pipeline', line: index + 1 })
  }
  return definitions
}

/**
 * One lens row per step call line.
 *
 * `.from()`, `.use()`, `.flatMap()`, `.tap()`, `.subflow()`, `.fork()` and `.to()` each carry a
 * replay action; the source line additionally runs the pipeline, the target line runs it too
 * (`.to` is the end, so "Run" is the same whole-pipeline call), and a runnable step adds
 * "Run step". Nodes that share a line (a chain on one line, nested pipeline start) collapse into
 * one lens row.
 */
export function buildEditorLenses(
  nodes: readonly EditorGraphNode[],
  sourceText?: string,
): EditorLens[] {
  const byLine = new Map<number, EditorLensAction[]>()

  for (const node of nodes) {
    if (NON_STEP_KINDS.has(node.kind)) continue
    const line = node.loc?.line
    if (line === undefined || !Number.isFinite(line)) continue
    const step = toCursorStep(node)
    if (!step) continue

    const actions = byLine.get(line) ?? []
    if (node.kind === 'source') {
      pushOnce(actions, {
        kind: 'run-pipe',
        label: EDITOR_LENS_LABELS.runPipe,
        title: EDITOR_LENS_TITLES.runPipe,
        step,
      })
    }
    if (node.kind === 'target') {
      pushOnce(actions, {
        kind: 'run-pipe',
        label: EDITOR_LENS_LABELS.run,
        title: EDITOR_LENS_TITLES.run,
        step,
      })
    }
    if (RUN_STEP_KINDS.has(node.kind)) {
      pushOnce(actions, {
        kind: 'run-step',
        label: EDITOR_LENS_LABELS.runStep,
        title: EDITOR_LENS_TITLES.runStep,
        step,
      })
    }
    pushOnce(actions, {
      kind: 'replay',
      label: EDITOR_LENS_LABELS.replay,
      title: EDITOR_LENS_TITLES.replay,
      step,
    })
    pushOnce(actions, {
      kind: 'explain',
      label: EDITOR_LENS_LABELS.explain,
      title: EDITOR_LENS_TITLES.explain,
      step,
    })
    byLine.set(line, actions)
  }

  // Whole-runnable lenses sit on the `definePipeline(` / `defineProcess(` line. A graph node on
  // that same line already offers "Run", so `pushOnce` collapses the duplicate.
  for (const definition of findRunnableDefinitions(sourceText ?? '')) {
    const actions = byLine.get(definition.line) ?? []
    const process = definition.kind === 'process'
    pushOnce(actions, {
      kind: 'run-pipe',
      label: process ? EDITOR_LENS_LABELS.runProcess : EDITOR_LENS_LABELS.runPipe,
      title: process ? EDITOR_LENS_TITLES.runProcess : EDITOR_LENS_TITLES.runPipe,
      runnableKind: definition.kind,
    })
    byLine.set(definition.line, actions)
  }

  return [...byLine.entries()]
    .sort(([left], [right]) => left - right)
    .map(([line, actions]) => ({ line, actions: sortLensActions(actions) }))
}

/** VS-Code-like order: run the pipeline, run this step, replay, then explain to here. */
const LENS_ORDER: Record<EditorLensKind, number> = {
  'run-pipe': 0,
  'run-step': 1,
  replay: 2,
  explain: 3,
}

function sortLensActions(actions: readonly EditorLensAction[]): EditorLensAction[] {
  return [...actions].sort((left, right) => LENS_ORDER[left.kind] - LENS_ORDER[right.kind])
}

function pushOnce(actions: EditorLensAction[], action: EditorLensAction): void {
  if (actions.some((existing) => existing.kind === action.kind)) return
  actions.push(action)
}

/** Line-range edit as reported by Monaco's `onDidChangeModelContent`. */
export interface EditorLensEdit {
  readonly startLine: number
  /** Inclusive last line of the replaced range (== `startLine` for an insertion). */
  readonly endLine: number
  /** Line breaks introduced by the inserted text (`0` for a pure deletion). */
  readonly insertedLines: number
}

/**
 * Keep cached lens lines anchored while the user types.
 *
 * Monaco owns the lens rendering; the pane only knows the saved call sites. Lines after the edit
 * shift by the line delta, lines inside the replaced range are dropped (the graph refresh brings
 * them back), and the edit's start line keeps its lens. The model is never touched, so undo/redo
 * and the dirty tracking stay exactly as they were.
 */
export function applyLensEdit(lenses: readonly EditorLens[], edit: EditorLensEdit): EditorLens[] {
  const delta = edit.insertedLines - (edit.endLine - edit.startLine)
  const next: EditorLens[] = []
  for (const lens of lenses) {
    if (lens.line > edit.endLine) next.push({ ...lens, line: lens.line + delta })
    else if (lens.line <= edit.startLine) next.push(lens)
  }
  return next.filter((lens) => lens.line >= 1)
}
