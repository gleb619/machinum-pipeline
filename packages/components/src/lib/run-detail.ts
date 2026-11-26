import type {
  DebugExchange,
  DebugSnapshot,
  InspectCheckpointNode,
  InspectDocument,
  InspectStepTiming,
  RunStepTrace,
} from './chrome-api'
import type { PipelineExplanation } from './explain-api'
import { explanationToMarkdown, formatMillis, inspectStepsMarkdown } from './run-inspect'

export { formatMillis } from './run-inspect'

/**
 * Compact run summary served by `GET /api/runs/:id`.
 *
 * The route returns the persisted `state.json` fields plus the run directory listing. The
 * checkpoint and log fields are optional because the endpoint is also used for remote records
 * that may only carry the summary.
 */
export interface RunDetailInfo {
  id: string
  state: string
  pipelineId?: string
  startedAt?: string
  updatedAt?: string
  files?: string[]
  checkpoint?: InspectCheckpointNode | null
  logTail?: string[]
}

/** Back-compat alias for callers that only know the endpoint as a "run info" record. */
export type RunInfo = RunDetailInfo

export interface FlattenedCheckpointStep {
  depth: number
  stepId: string
  state: string
  error?: string
  startedAt?: string
  finishedAt?: string
  durationMs?: number
  logFile?: string
}

/** Run states the flow overlay understands; unknown engine states degrade to `pending`. */
export type RunNodeState = 'pending' | 'running' | 'done' | 'failed' | 'paused'

const RUN_STATES: ReadonlySet<string> = new Set<RunNodeState>([
  'pending',
  'running',
  'done',
  'failed',
  'paused',
])

/** One row of the Info pane's step timing list. */
export interface RunStepTiming extends FlattenedCheckpointStep {
  /** 1-based position in the checkpoint pre-order walk. */
  index: number
}

/** Aggregate counts for the checkpoint tree header. */
export interface CheckpointSummary {
  total: number
  done: number
  failed: number
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown }
    if (typeof body.error === 'string' && body.error.length > 0) return body.error
    if (typeof body.message === 'string' && body.message.length > 0) return body.message
  } catch {
    // Non-JSON body: keep the status fallback.
  }
  return `HTTP ${res.status}`
}

/** One run record from `GET /api/runs/:id`; HTTP failures carry the server message. */
export async function fetchRunInfo(runId: string): Promise<RunDetailInfo> {
  const res = await fetch(`/api/runs/${encodeURIComponent(runId)}`)
  if (!res.ok) throw new Error(await readError(res))
  return (await res.json()) as RunDetailInfo
}

/** Flatten the checkpoint tree in document order, preserving depth for indentation. */
export function flattenCheckpoint(
  node: InspectCheckpointNode | null | undefined,
  depth = 0,
  out: FlattenedCheckpointStep[] = [],
): FlattenedCheckpointStep[] {
  if (!node) return out
  out.push({
    depth,
    stepId: node.stepId,
    state: node.state,
    ...(node.error === undefined ? {} : { error: node.error }),
    ...(node.startedAt === undefined ? {} : { startedAt: node.startedAt }),
    ...(node.finishedAt === undefined ? {} : { finishedAt: node.finishedAt }),
    ...(node.durationMs === undefined ? {} : { durationMs: node.durationMs }),
    ...(node.logFile === undefined ? {} : { logFile: node.logFile }),
  })
  for (const child of node.children ?? []) flattenCheckpoint(child, depth + 1, out)
  return out
}

/** Count every checkpoint node once, plus how many finished or failed. */
export function checkpointSummary(
  node: InspectCheckpointNode | null | undefined,
): CheckpointSummary {
  const steps = flattenCheckpoint(node)
  return {
    total: steps.length,
    done: steps.filter((step) => step.state === 'done').length,
    failed: steps.filter((step) => step.state === 'failed').length,
  }
}

/** Clamp an arbitrary engine state onto the flow overlay vocabulary. */
export function normalizeRunState(state: string): RunNodeState {
  return RUN_STATES.has(state) ? (state as RunNodeState) : 'pending'
}

/**
 * Node-id → run-state map for the flow overlay.
 *
 * Engine checkpoint ids match graph node ids (`<pipeline>#<1-based step>`), so the map can be fed
 * straight into `GraphPane.runStates`. Explicit `doc.steps` rows win over the checkpoint tree.
 */
export function runStateMap(doc: InspectDocument | null | undefined): Record<string, RunNodeState> {
  const out: Record<string, RunNodeState> = {}
  for (const step of flattenCheckpoint(doc?.checkpoint)) {
    out[step.stepId] = normalizeRunState(step.state)
  }
  for (const step of doc?.steps ?? []) {
    out[step.stepId] = normalizeRunState(step.state)
  }
  for (const row of doc?.trace ?? []) {
    out[row.stepId] = normalizeRunState(row.state)
  }
  return out
}

/**
 * Trace rows reshaped as step timings (depth 0), used when the checkpoint tree only carries the
 * root. Older backends also report `endedAt` instead of `finishedAt`.
 */
export function traceStepRows(doc: InspectDocument | null | undefined): RunStepTiming[] {
  return (doc?.trace ?? []).map((row, index) => ({
    index,
    depth: 0,
    stepId: row.stepId,
    state: row.state,
    ...(row.error === undefined ? {} : { error: row.error }),
    ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
    ...(row.endedAt === undefined ? {} : { finishedAt: row.endedAt }),
    ...(row.durationMs === undefined ? {} : { durationMs: row.durationMs }),
  }))
}

/**
 * Flattened step timings for the Info pane.
 *
 * Prefers the backend `steps` array and falls back to the checkpoint tree (which carries the same
 * fields when the engine recorded them).
 */
export function stepTimings(doc: InspectDocument | null | undefined): RunStepTiming[] {
  const checkpointSteps = flattenCheckpoint(doc?.checkpoint)
  const traceRows = traceStepRows(doc)
  const source: Array<InspectStepTiming | FlattenedCheckpointStep> =
    doc?.steps && doc.steps.length > 0
      ? doc.steps
      : traceRows.length > 0 && checkpointSteps.length <= 1
        ? traceRows
        : checkpointSteps
  return source.map((step, index) => {
    const depth = 'depth' in step ? step.depth : 0
    return {
      index,
      depth,
      stepId: step.stepId,
      state: step.state,
      ...('error' in step && step.error !== undefined ? { error: step.error } : {}),
      ...(step.startedAt === undefined ? {} : { startedAt: step.startedAt }),
      ...(step.finishedAt === undefined ? {} : { finishedAt: step.finishedAt }),
      ...(step.durationMs === undefined ? {} : { durationMs: step.durationMs }),
      ...(step.logFile === undefined ? {} : { logFile: step.logFile }),
    }
  })
}

/** File names to show as chips: explicit `logFiles` first, otherwise the timings' `logFile`s. */
export function logFileNames(doc: InspectDocument | null | undefined): string[] {
  const explicit = (doc?.logFiles ?? []).map((file) =>
    typeof file === 'string' ? file : file.name,
  )
  if (explicit.length > 0) return explicit
  const files = new Set<string>()
  for (const timing of stepTimings(doc)) if (timing.logFile) files.add(timing.logFile)
  return [...files]
}

/** Log files with an inlined body, in order; falls back to the aggregated `logTail`. */
export function logFileContents(
  doc: InspectDocument | null | undefined,
): Array<{ name: string; content: string }> {
  const out: Array<{ name: string; content: string }> = []
  for (const file of doc?.logFiles ?? []) {
    if (typeof file === 'string') continue
    if (typeof file.content === 'string') out.push({ name: file.name, content: file.content })
  }
  if (out.length > 0) return out
  return doc && doc.logTail.length > 0 ? [{ name: 'run.log', content: doc.logTail.join('\n') }] : []
}

/**
 * Every log file body concatenated with a `---` divider, optionally filtered line by line.
 *
 * The divider survives filtering so the merged view keeps the file boundaries visible.
 */
export function mergedLogText(doc: InspectDocument | null | undefined, query = ''): string {
  return logFileContents(doc)
    .map((file) =>
      filterLogLines(file.content.replace(/\r\n?/g, '\n').split('\n'), query).join('\n'),
    )
    .join('\n---\n')
}

/** Trace row for a graph step id (exact, then nested `::<id>` suffix for aggregate lanes). */
export function traceRowFor(
  doc: InspectDocument | null | undefined,
  stepId: string,
): RunStepTrace | undefined {
  const rows = doc?.trace ?? []
  const direct = rows.find((row) => row.stepId === stepId)
  if (direct) return direct
  return rows.find((row) => stepId.endsWith(`::${row.stepId}`))
}

/** Duration of a finished step (or `—` when the backend did not record one). */
export function formatStepDuration(timing: RunStepTiming, now = Date.now()): string {
  if (timing.durationMs !== undefined && Number.isFinite(timing.durationMs)) {
    return formatMillis(Math.max(0, timing.durationMs))
  }
  if (timing.startedAt) {
    const start = Date.parse(timing.startedAt)
    const end = timing.finishedAt ? Date.parse(timing.finishedAt) : now
    if (Number.isFinite(start) && Number.isFinite(end)) return formatMillis(end - start)
  }
  return '—'
}

/** A step counts as reached once the engine recorded a non-pending state for it. */
export function isReachedState(state: string): boolean {
  return state !== 'pending'
}

/** Keep log lines containing `query` (case-insensitive); an empty query returns every line. */
export function filterLogLines(lines: readonly string[], query: string): string[] {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return [...lines]
  return lines.filter((line) => line.toLowerCase().includes(needle))
}

/**
 * Render the inspect document as a small, self-contained Markdown report.
 *
 * Used by the run page's Copy action, not by the Inspect drawer: dead letters and the aggregated
 * log tail stay in the JSON payload for agents, but are no longer serialised into the human
 * report.
 */
export function inspectToMarkdown(doc: InspectDocument): string {
  const shortId = doc.runId.slice(0, 8)
  const steps = flattenCheckpoint(doc.checkpoint)
  const checkpoint =
    steps.length === 0
      ? 'No checkpoint yet.'
      : steps
          .map((step) => {
            const prefix = '  '.repeat(step.depth)
            const error = step.error === undefined ? '' : ` — ${oneLine(step.error)}`
            return `${prefix}- ${oneLine(step.state)} ${oneLine(step.stepId)}${error}`
          })
          .join('\n')

  return [
    `# Run ${oneLine(shortId)}`,
    '',
    `**Pipeline:** ${oneLine(doc.pipelineId)}`,
    `**State:** ${oneLine(doc.state)}`,
    `**Started/Updated:** ${oneLine(doc.startedAt)} → ${oneLine(doc.updatedAt)}`,
    '',
    '## Checkpoint',
    '',
    checkpoint,
    '',
  ].join('\n')
}

/**
 * Split a replay snapshot into the exchange entering the step and the one leaving it.
 *
 * Legacy snapshots only persist the post-step exchange; the `after` side then falls back to it and
 * the `before` side stays undefined so the drawer can say so explicitly.
 */
export function debugSides(snapshot: DebugSnapshot): {
  before?: DebugExchange
  after?: DebugExchange
} {
  const after = snapshot.after ?? snapshot.exchange
  return {
    ...(snapshot.before === undefined ? {} : { before: snapshot.before }),
    ...(after === undefined ? {} : { after }),
  }
}

/** Lazy pipeline-explanation payload for {@link inspectToRunExplain}. */
export interface RunInspectOptions {
  /** `GET /api/pipelines/explain` model for the run's `pipelineFile` (absent when skipped). */
  explanation?: PipelineExplanation | null
  /** One-line reason the explanation could not be fetched; the drawer degrades to runtime only. */
  explanationError?: string | null
  /** Clock used for the elapsed duration (tests pin it). */
  now?: number
}

/**
 * Agent-readable `Inspect` report: the pipeline explanation (same model as `mt explain`) plus the
 * runtime facts of this execution.
 *
 * Shape: summary -> `## Pipeline explanation` -> `## Steps` (one block per executed step with
 * timing/sizes/logs and nested children indented) -> `## Checkpoint tree` -> optional replay
 * snapshot. Dead letters and the log tail stay in the JSON payload only.
 */
export function inspectToRunExplain(doc: InspectDocument, options: RunInspectOptions = {}): string {
  const shortId = doc.runId.slice(0, 8)
  const summary = checkpointSummary(doc.checkpoint)
  const now = options.now ?? Date.now()
  const end = Number.isFinite(Date.parse(doc.updatedAt)) ? Date.parse(doc.updatedAt) : now
  const checkpoint = flattenCheckpoint(doc.checkpoint)
  const lines: string[] = [
    `# Run explain & inspect — ${oneLine(shortId)}`,
    '',
    `**Run id:** ${oneLine(doc.runId)}`,
    `**Pipeline:** ${oneLine(doc.pipelineId)}`,
    `**Pipeline file:** ${oneLine(doc.pipelineFile ?? 'unknown')}`,
    ...(doc.pipelineName === undefined ? [] : [`**Pipeline name:** ${oneLine(doc.pipelineName)}`]),
    `**State:** ${oneLine(doc.state)}`,
    `**Started:** ${oneLine(doc.startedAt)}`,
    `**Updated:** ${oneLine(doc.updatedAt)}`,
    `**Duration:** ${formatElapsed(doc.startedAt, end)}`,
    `**Checkpoint:** ${summary.done}/${summary.total} steps done${
      summary.failed > 0 ? ` · ${summary.failed} failed` : ''
    }`,
    `**Log files:** ${logFileLabel(doc)}`,
    '',
    '## Pipeline explanation',
    '',
    ...explanationLines(doc, options),
    '',
    '## Steps',
    '',
    inspectStepsMarkdown(doc),
    '',
    '## Checkpoint tree',
    '',
    checkpoint.length === 0
      ? 'No checkpoint yet.'
      : checkpoint
          .map((step) => {
            const prefix = '  '.repeat(step.depth)
            const error = step.error === undefined ? '' : ` — ${oneLine(step.error)}`
            return `${prefix}- ${oneLine(step.state)} ${oneLine(step.stepId)}${error}`
          })
          .join('\n'),
    '',
    ...replayLines(doc),
  ]
  return lines.join('\n')
}

function explanationLines(doc: InspectDocument, options: RunInspectOptions): string[] {
  if (options.explanation) return explanationToMarkdown(options.explanation).split('\n')
  if (options.explanationError) {
    return [`Pipeline explanation unavailable: ${oneLine(options.explanationError)}`]
  }
  if (!doc.pipelineFile) {
    return ['Pipeline file not recorded for this run; runtime data only.']
  }
  return ['Pipeline explanation is loading…']
}

function logFileLabel(doc: InspectDocument): string {
  const files = doc.logFiles ?? []
  if (files.length === 0) return 'none'
  const shown = files
    .slice(0, 12)
    .map((file) =>
      typeof file === 'string'
        ? oneLine(file)
        : `${oneLine(file.name)} (${file.lines} lines, ${file.bytes} B)`,
    )
    .join(', ')
  return files.length > 12 ? `${shown} … ${files.length - 12} more` : shown
}

/** Paused-step exchanges, unless the trace already shows them in the step block above. */
function replayLines(doc: InspectDocument): string[] {
  const debug = doc.debug
  if (!debug) return []
  const covered = (doc.trace ?? []).some(
    (row) => row.index === debug.stepIndex && row.before !== undefined && row.after !== undefined,
  )
  if (covered) return []
  const sides = debugSides(debug)
  return [
    '## Replay snapshot',
    '',
    `Paused after step ${debug.stepIndex}${debug.step ? ` (${oneLine(debug.step)})` : ''}.`,
    '',
    '**Input (before)**',
    '',
    textFence(prettyJson(sides.before)),
    '',
    '**Output (after)**',
    '',
    textFence(prettyJson(sides.after)),
    '',
  ]
}

/**
 * Pretty-print an arbitrary JSON value for a `<pre>` block.
 *
 * Snapshot payloads come from a paused run, so anything is possible: `undefined`, bigints,
 * functions, cyclic graphs. Those fall back to a single-line `String(value)` instead of throwing.
 */
export function prettyJson(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (typeof value === 'bigint') return value.toString()
  try {
    const text = JSON.stringify(
      value,
      (_key, inner: unknown) => (typeof inner === 'bigint' ? inner.toString() : inner),
      2,
    )
    return text === undefined ? String(value) : text
  } catch {
    return String(value)
  }
}

/**
 * Human elapsed time: `50ms`, `12s`, `2m 05s`, `2h 40m`, `3d 4h`.
 *
 * Trailing zero units are dropped (`2h` instead of `2h 00m`) and sub-second runs keep
 * millisecond precision. Unparsable input is an em dash.
 */
export function formatElapsed(startIso: string, now = Date.now()): string {
  const start = new Date(startIso).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(now)) return '—'
  return formatMillis(now - start)
}

function oneLine(value: string): string {
  return value.replace(/\r\n?|\n/g, ' ').trim()
}

function textFence(text: string): string {
  const fence = fenceFor(text)
  return `${fence}text\n${text}\n${fence}`
}

function fenceFor(text: string): string {
  const longestRun = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0)
  return '`'.repeat(Math.max(3, longestRun + 1))
}
