import type { RunNodeState } from '../lib/run-detail'

/**
 * Bridge between the engine's step ids and the graph's node ids.
 *
 * A checkpoint/trace row carries the engine id (`source-source-1`) while the graph names nodes
 * `<pipelineId>#<index>` (`practical-extract-en#1`). Both sides know the same 1-based step index,
 * so the run overlay resolves one through the other instead of relying on id equality.
 */
export interface RunStepRef {
  /** Engine step id as recorded in `checkpoint`, `steps.jsonl` or `events.jsonl`. */
  readonly id: string
  /** 1-based step index within its pipeline level — the graph node id suffix. */
  readonly index: number
}

/** Trailing `-<n>` of an engine step id (`tool-echo-3` → `3`; nested ids → `undefined`). */
export function stepIdIndex(stepId: string): number | undefined {
  const match = /-(\d+)$/.exec(stepId)
  const raw = match?.[1]
  if (!raw) return undefined
  const index = Number(raw)
  return Number.isInteger(index) && index > 0 ? index : undefined
}

/** Trailing `#<n>` of a graph node id (`pipe#3`, `fork#2::branch#1` → `3`, `1`). */
export function nodeStepIndex(nodeId: string): number | undefined {
  const match = /#(\d+)$/.exec(nodeId)
  const raw = match?.[1]
  if (!raw) return undefined
  const index = Number(raw)
  return Number.isInteger(index) && index > 0 ? index : undefined
}

/**
 * Graph node id → engine step id for the run inspector.
 *
 * Direct and nested (`<owner>::<id>`) matches win. Otherwise the node's 1-based index resolves
 * the step; an index shared by two trace rows (fork branches, nested pipelines restart at 1) is
 * ambiguous, so the caller keeps the node id instead of opening the wrong step.
 */
export function stepIdForNode(
  nodeId: string,
  steps: readonly RunStepRef[] | undefined,
): string | undefined {
  if (!steps || steps.length === 0) return undefined
  const direct = steps.find((step) => nodeId === step.id || nodeId.endsWith(`::${step.id}`))
  if (direct) return direct.id
  const index = nodeStepIndex(nodeId)
  if (index === undefined) return undefined
  const matches = steps.filter((step) => step.index === index)
  return matches.length === 1 ? matches[0]?.id : undefined
}

export interface RunOverlayInput {
  /** Engine step id → checkpoint/trace state. */
  readonly runStates?: Record<string, RunNodeState> | undefined
  /** Engine step id selected in the run Info/timing pane. */
  readonly focusStepId?: string | null | undefined
  /** Engine step id → graph index; when absent the id's trailing `-<n>` is used. */
  readonly steps?: readonly RunStepRef[] | undefined
}

/** Immutable lookups the graph pane applies to every rendered node. */
export interface RunOverlay {
  /** Engine step id → graph step index. */
  readonly indexOf: (stepId: string) => number | undefined
  /** Node id → state (direct id match first, then the node's step index). */
  readonly stateFor: (nodeId: string) => RunNodeState | undefined
  /** Node id → belongs to the focused step. */
  readonly focused: (nodeId: string) => boolean
  /** Graph node id selected by an engine step id, for scroll-to-node. */
  readonly nodeIdForStep: (stepId: string, nodeIds: readonly string[]) => string | undefined
}

/** First id that is either the node itself or a nested `<owner>::<id>` child. */
function matchNodeId(id: string, nodeIds: readonly string[]): string | undefined {
  return nodeIds.find((nodeId) => nodeId === id || nodeId.endsWith(`::${id}`))
}

/**
 * Resolve the runtime overlay once per graph render.
 *
 * `steps` is authoritative. Without it (older runs) the trailing `-<n>` of the engine id is the
 * index. An index shared by contradictory states is ambiguous — fork branches and nested
 * pipelines restart at 1 — so it paints nothing rather than colouring the wrong node.
 */
export function buildRunOverlay(input: RunOverlayInput): RunOverlay {
  const states = input.runStates ?? {}
  const indexById = new Map<string, number>()
  for (const step of input.steps ?? []) {
    if (Number.isInteger(step.index) && step.index > 0) indexById.set(step.id, step.index)
  }
  for (const id of Object.keys(states)) {
    if (indexById.has(id)) continue
    const index = stepIdIndex(id)
    if (index !== undefined) indexById.set(id, index)
  }

  const stateByIndex = new Map<number, RunNodeState | null>()
  for (const [id, state] of Object.entries(states)) {
    const index = indexById.get(id)
    if (index === undefined) continue
    const seen = stateByIndex.get(index)
    stateByIndex.set(index, seen === undefined || seen === state ? state : null)
  }

  const focus = input.focusStepId ?? null
  const focusIndex = focus ? indexById.get(focus) : undefined

  const indexOf = (stepId: string): number | undefined =>
    indexById.get(stepId) ?? stepIdIndex(stepId)

  const directState = (nodeId: string): RunNodeState | undefined => {
    const direct = states[nodeId]
    if (direct) return direct
    for (const [id, state] of Object.entries(states)) {
      if (nodeId.endsWith(`::${id}`)) return state
    }
    return undefined
  }

  const stateFor = (nodeId: string): RunNodeState | undefined => {
    const direct = directState(nodeId)
    if (direct) return direct
    const index = nodeStepIndex(nodeId)
    if (index === undefined) return undefined
    return stateByIndex.get(index) ?? undefined
  }

  const focused = (nodeId: string): boolean => {
    if (!focus) return false
    if (nodeId === focus || nodeId.endsWith(`::${focus}`)) return true
    return focusIndex !== undefined && nodeStepIndex(nodeId) === focusIndex
  }

  const nodeIdForStep = (stepId: string, nodeIds: readonly string[]): string | undefined => {
    const direct = matchNodeId(stepId, nodeIds)
    if (direct) return direct
    const index = indexOf(stepId)
    if (index === undefined) return undefined
    return nodeIds.find((nodeId) => nodeStepIndex(nodeId) === index)
  }

  return { indexOf, stateFor, focused, nodeIdForStep }
}
