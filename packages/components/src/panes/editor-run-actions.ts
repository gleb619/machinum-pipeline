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

/** Structural subset of `PipelineGraphNode` needed for cursor mapping. */
export interface EditorGraphNode {
  readonly id: string
  readonly kind: string
  readonly name: string
  readonly loc?: { readonly line: number }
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
