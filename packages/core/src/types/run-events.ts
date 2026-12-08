import type { ExchangeMeta, SourceSpan, Variable } from './exchange.js'
import type { FilterStepStats } from './filter.js'
import type { LogFormat } from './logging.js'

/**
 * Run state enumeration.
 */
export type RunState =
  | 'pending'
  | 'running'
  | 'checkpoint'
  | 'paused'
  | 'done'
  | 'failed'
  | 'resumed'

/**
 * Checkpoint tree node.
 */
export interface CheckpointNode {
  stepId: string
  state: 'pending' | 'in-progress' | 'done' | 'failed'
  children?: CheckpointNode[]
  outputHash?: string
  cursor?: unknown
  /**
   * Source span of every output the level's target pulled in this attempt, in write order
   * (`null` for an untagged envelope). Aligns `cursor` (source items) with the target's
   * durably committed write count; trimmed as commits advance.
   */
  cursorSpans?: Array<SourceSpan | null>
  /**
   * Output writes the level's target durably committed before this attempt. A fan-out makes
   * this differ from `cursor` (source items), so incremental targets align their staging file
   * to this count, not to the cursor.
   */
  cursorWrites?: number
  error?: string
}

/**
 * Event kinds appended to `.mt/runs/<runId>/events.jsonl` (the SSE source, UC015/UC029).
 */
export type RunEventType = 'started' | 'step-done' | 'paused' | 'resumed' | 'done' | 'failed'

/**
 * One line of the append-only run event log.
 *
 * Written by the Runner, tailed by the backend and replayed over SSE. `stepId` is set on
 * `step-done` events only; `error` on `failed` ones; `stats` on a filter step's `step-done`.
 */
export interface RunEvent {
  type: RunEventType
  ts: string
  runId: string
  stepId?: string
  error?: string
  /** Per-attempt kept/dropped counters of a `filter` step (`step-done` only). */
  stats?: FilterStepStats
}

/**
 * Listener for run lifecycle events (in-process counterpart of the events.jsonl log).
 * May return a promise — the Runner never awaits it; rejections are logged, never thrown.
 */
export type RunEventListener = (event: RunEvent) => void | Promise<void>

/**
 * Read-only subscription surface for run lifecycle events, exposed to source/target
 * contexts. Implemented by the Runner; waypoints never see the Runner itself.
 */
export interface RunEvents {
  /** Subscribe to run lifecycle events. Returns an unsubscribe function. */
  subscribe(listener: RunEventListener): () => void
}

/**
 * Run metadata — persisted to state.json.
 */
export interface RunStateData {
  runId: string
  /**
   * Run family: CRC-32 of the pipeline source text. Every run started from the same
   * pipeline file shares it, so the UI can group reruns/replays. Optional for older runs.
   */
  family?: string
  pipelineId: string
  /** Pipeline source file relative to the project root, recorded so `mt resume <runId>` can find it. */
  pipelineFile?: string
  /** Named export of the pipeline in `pipelineFile`, when the run was started with `--pipeline`. */
  pipelineName?: string
  state: RunState
  startedAt: string
  updatedAt: string
  checkpoint: CheckpointNode
  contextRef: string
}

/**
 * Debug/replay options — pause the run right after one engine step.
 */
export interface RunnerDebugOptions {
  /**
   * 1-based index into the pipeline's `steps` array (the same index the graph UI uses for
   * a node id). After that step finishes, the Runner persists the exchange that left it to
   * `.mt/runs/<runId>/debug.json` and pauses the run (resumable, no failure).
   */
  stopAfterStep: number
}

/**
 * Exchange as captured in a replay snapshot. Deliberately narrower than {@link Exchange}:
 * `items` is runtime-only and never persisted.
 */
export interface DebugExchange {
  id: string
  item: unknown
  meta: ExchangeMeta
  variables: Variable[]
}

/** Metadata of the engine step a replay paused after. */
export interface DebugStepInfo {
  stepId: string
  name: string
  /** 1-based engine step index (same number the graph UI uses). */
  index: number
  type?: string
}

/**
 * Snapshot persisted to `.mt/runs/<runId>/debug.json` when `stopAfterStep` is reached.
 *
 * `stepIndex` is the 1-based engine step index that just finished; `exchange` is the
 * output of that step (the `next(ex)` result of its around interceptor) — kept as an
 * alias of `after` for back-compat with older snapshots and readers.
 */
export interface DebugSnapshot {
  runId: string
  pipelineId: string
  stepIndex: number
  /** Alias of {@link DebugSnapshot.after}. */
  exchange: DebugExchange
  /** The step that just ran. */
  step: DebugStepInfo
  /** Exchange that entered the step (`ex` passed to `next()`), or the step's input envelope. */
  before: DebugExchange
  /** Exchange that left the step (`next(ex)` result); equals `exchange`. */
  after: DebugExchange
  /** Wall-clock time the step took, in milliseconds (0 for untimed generic steps). */
  durationMs: number
  at: string
}

/**
 * One executed engine step, appended as a JSON line to `.mt/runs/<runId>/steps.jsonl`
 * when {@link RunnerOptions.traceSteps} is enabled (the webui/TUI run routes enable it).
 *
 * One line per step (not per envelope): `before`/`after` are the representative exchange
 * pair — the tool input/output for tool steps (as captured by the replay seam), the first
 * yielded envelope for stream-shaped steps, the last written envelope for a target. A step
 * that produced no envelope (empty source) has neither.
 */
export interface RunStepTrace {
  stepId: string
  name: string
  /** 1-based engine step index within its pipeline level (the same number the graph UI uses). */
  index: number
  type: string
  state: 'done' | 'failed'
  startedAt: string
  endedAt: string
  durationMs: number
  /** Exchange that entered the step. */
  before?: DebugExchange
  /** Exchange that left the step. */
  after?: DebugExchange
  error?: string
}

/**
 * Caller-supplied data for the graph "Run" sheet.
 *
 * Applies to the **first exchange yielded by the root source** of a fresh run (never on
 * resume, never in fork/subflow children): `args` and `input.variables` become
 * non-ephemeral exchange variables, `input.meta` merges into `meta`, and `input.item`
 * replaces the payload. A non-object `input` (or an object with no known keys) is treated
 * as `{ item: input }`.
 */
export interface RunnerSeed {
  /** Tool input values keyed by declared arg name. */
  args?: Record<string, string>
  /** `{ item?, meta?, variables? }` or any JSON value (then shorthand for `{ item }`). */
  input?: unknown
}

/**
 * Runner constructor options — provenance recorded into state.json so a run can be
 * resumed (`mt resume <runId>`) without the operator remembering the pipeline file.
 */

/**
 * Minimum severity kept by one run's logger (console copy + `logs/<step>.log`).
 *
 * `silent` drops every line. Unset keeps the legacy behaviour: every info/warn/error line is
 * written, debug lines reach the log file and (only with `MT_DEBUG`) the console.
 */
export type RunLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent'

export interface RunnerOptions {
  pipelineFile?: string
  pipelineName?: string
  /** Explicit run id (worker children replay the id minted by the main backend). */
  runId?: string
  /** Run family id (CRC-32 of the pipeline source); persisted to state.json when set. */
  family?: string
  /** Initial run event listeners, seeded before `start()` (same as `subscribeEvents`). */
  events?: RunEventListener[]
  /** Console and per-step log format; `json` emits one JSON object per line. */
  logFormat?: LogFormat
  /**
   * Minimum severity kept by this run's logger. Unset keeps the process-wide behaviour
   * (`MT_DEBUG` for console debug, every line in the per-step file). Run-scoped: it never
   * changes the level of another run in the same process.
   */
  logLevel?: RunLogLevel
  /** Stop after a selected step and persist the exchange that left it (replay-to-step). */
  debug?: RunnerDebugOptions
  /** Seed the first exchange of the root source (graph "Run" sheet args/JSON input). */
  seed?: RunnerSeed
  /**
   * Append one JSON line per executed step to `.mt/runs/<runId>/steps.jsonl`
   * ({@link RunStepTrace}). Off by default in core; the webui/TUI launch route turns it on.
   * Writes are best-effort and never fail the run.
   */
  traceSteps?: boolean
}

/**
 * A write *intent* from a tool to an `md://` directory target.
 *
 * Tools describe what to write, never where: the target resolves `subdir` and
 * `filename` against its own root (URI path, `waypoint.md.defaultFolder`, or
 * `project.root`) and validates both. Tools must not include the target root here.
 */
export interface MdOutputEntry {
  /** Logical slot name (e.g. 'schema-doc'); used in diagnostics. */
  name: string
  /** Path relative to the target root. `''` (default) = the root itself. No absolute paths, no `..`. */
  subdir?: string
  /** @deprecated Use `subdir`. Treated as `subdir` by the `md://` target; removed next release. */
  dir?: string
  /** Basename only — no path separators. */
  filename: string
  content: string
}
