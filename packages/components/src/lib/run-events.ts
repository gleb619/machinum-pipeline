/**
 * Run event log model (layout.md §10.10 "Event log").
 *
 * The source is `.mt/runs/<id>/events.jsonl`, replayed and tailed over
 * `GET /api/runs/:id/events?stream=true` (one SSE frame per line, `id:` = byte offset). Records
 * are the engine's `RunEvent` union (`started`/`step-done`/`paused`/`resumed`/`done`/`failed`),
 * plus whatever a worker or an `POST /api/runs/:id/items` envelope appended — so every reader here
 * must tolerate an unknown shape instead of throwing.
 *
 * DOM-free on purpose: the filters and the severity mapping are asserted without a component.
 */

/** Severity buckets the §10.10 filter offers. */
export type EventLevel = 'debug' | 'info' | 'warn' | 'error'

/** Filter control values: `ALL` plus the four severities as a *minimum* threshold. */
export type LevelFilter = 'ALL' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR'

/** Filter chips in toolbar order (layout.md §10.10). */
export const LEVEL_FILTERS: readonly LevelFilter[] = ['ALL', 'DEBUG', 'INFO', 'WARN', 'ERROR']

const LEVEL_RANK: Readonly<Record<EventLevel, number>> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
}

/**
 * Lifecycle event → run state, mirroring `nextRunState` on the server
 * (`packages/webui/server/utils/worker-run-record.ts`). `step-done` never changes the run state.
 */
const EVENT_RUN_STATE: Readonly<Record<string, string>> = {
  started: 'running',
  resumed: 'running',
  paused: 'paused',
  done: 'done',
  failed: 'failed',
}

/** Lifecycle event → checkpoint state of the step it names. */
const EVENT_STEP_STATE: Readonly<Record<string, string>> = {
  'step-done': 'done',
  failed: 'failed',
  paused: 'paused',
}

/** One rendered line of the event log. */
export interface RunEventLine {
  /** Client-side monotonic position; the append-only key (never re-sorted). */
  seq: number
  /** Server byte offset (`id:`), the `Last-Event-ID` cursor. `null` when the frame carried none. */
  id: number | null
  /** Raw JSON line, kept verbatim for Copy (§10.10 "raw line available via copy"). */
  raw: string
  /** Parsed payload; `null` for a line that is not JSON. */
  payload: Record<string, unknown> | null
  type: string
  ts: string
  level: EventLevel
  stepId?: string
  error?: string
  /** One-line human summary, ANSI-stripped (`text` column of the log row). */
  text: string
}

/**
 * Terminal escape sequences: CSI (`ESC [ … final-byte`), OSC (`ESC ] … BEL`/ST) and the
 * two-character feeds. Run logs carry colour codes from the worker, so a row never shows them.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal escapes is the point
const ANSI_PATTERN = /\x1B\[[0-9;?]*[ -/]*[@-~]|\x1B\][^\x07]*(?:\x07|\x1B\\)|\x1B[@-Z\\-_]/g

/** Remove terminal escape sequences so a coloured payload renders as plain text. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '')
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

/** Explicit `level` wins; otherwise the lifecycle type decides (`failed` is the only error). */
export function eventLevel(type: string, payload: Record<string, unknown> | null): EventLevel {
  const explicit = asString(payload?.level).toLowerCase()
  if (explicit === 'debug' || explicit === 'info' || explicit === 'warn' || explicit === 'error') {
    return explicit as EventLevel
  }
  switch (type) {
    case 'failed':
      return 'error'
    case 'paused':
      return 'warn'
    case 'started':
    case 'resumed':
    case 'done':
    case 'step-done':
      return 'info'
    default:
      return 'debug'
  }
}

/** Compact human summary of one event: `step-done validate`, or the error text for a failure. */
function summarize(type: string, payload: Record<string, unknown> | null): string {
  const record = payload ?? {}
  const stepId = asString(record.stepId)
  const error = asString(record.error)
  const stats = asRecord(record.stats)
  const parts = [type]
  if (stepId.length > 0) parts.push(stepId)
  if (error.length > 0) parts.push(`— ${error}`)
  if (stats) {
    const kept = typeof stats.kept === 'number' ? stats.kept : null
    const dropped = typeof stats.dropped === 'number' ? stats.dropped : null
    if (kept !== null || dropped !== null) {
      parts.push(`kept ${kept ?? '?'} · dropped ${dropped ?? '?'}`)
    }
  }
  // A non-lifecycle payload (an `items` envelope, a worker record) still needs to say something.
  if (parts.length === 1) {
    const detail = asString(record.message) || asString(record.name) || asString(record.source)
    if (detail.length > 0) parts.push(detail)
    else parts.push(compact(record))
  }
  return parts.join(' ')
}

/** Short JSON preview of an unrecognised payload, so the row is never empty. */
function compact(record: Record<string, unknown>): string {
  let json = ''
  try {
    json = JSON.stringify(record)
  } catch {
    return Object.keys(record).join(',')
  }
  if (json === undefined) return Object.keys(record).join(',')
  return json.length > 160 ? `${json.slice(0, 157)}…` : json
}

/**
 * Turn one `events.jsonl` line into a log row.
 *
 * Never throws: a truncated or non-JSON line still renders (as `debug`, raw preserved) because the
 * log is append-only and must survive a half-written tail.
 */
export function parseRunEventLine(raw: string, seq: number, id: number | null): RunEventLine {
  const text = stripAnsi(raw.endsWith('\n') ? raw.slice(0, -1) : raw)
  let payload: Record<string, unknown> | null = null
  try {
    payload = asRecord(JSON.parse(text) as unknown)
  } catch {
    payload = null
  }
  const type = payload ? asString(payload.type) || 'message' : 'raw'
  const level = eventLevel(type, payload)
  const stepId = payload ? asString(payload.stepId) : ''
  const error = payload ? asString(payload.error) : ''
  return {
    seq,
    id,
    raw: text,
    payload,
    type,
    ts: payload ? asString(payload.ts) : '',
    level,
    ...(stepId.length > 0 ? { stepId } : {}),
    ...(error.length > 0 ? { error } : {}),
    text: summarize(type, payload),
  }
}

/** `WARN` keeps warn+error, `DEBUG` keeps everything: the filter is a severity threshold. */
export function levelPasses(level: EventLevel, filter: LevelFilter): boolean {
  if (filter === 'ALL') return true
  return LEVEL_RANK[level] >= LEVEL_RANK[filter.toLowerCase() as EventLevel]
}

/** Case-insensitive substring match on the rendered text and the raw line. */
export function matchesQuery(line: RunEventLine, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return true
  return line.text.toLowerCase().includes(needle) || line.raw.toLowerCase().includes(needle)
}

/** Visible rows for the current filter + search, in arrival order. */
export function filterEventLines(
  lines: readonly RunEventLine[],
  filter: LevelFilter,
  query: string,
): RunEventLine[] {
  return lines.filter((line) => levelPasses(line.level, filter) && matchesQuery(line, query))
}

/** Run state implied by an event type; `null` when the event says nothing about the run. */
export function runStateFromEvent(type: string): string | null {
  return EVENT_RUN_STATE[type] ?? null
}

/**
 * In-place patch for a step-timeline row: a `step-done` marks its step `done`.
 *
 * Returns `null` for events that do not name a step, so the timeline never reorders or invents rows.
 */
export function stepPatchFromEvent(line: RunEventLine): { stepId: string; state: string } | null {
  const state = EVENT_STEP_STATE[line.type]
  if (!state || !line.stepId) return null
  return { stepId: line.stepId, state }
}

/**
 * Drop the oldest rows once the log exceeds the cap.
 *
 * The log is append-only and unbounded on disk; the browser copy is bounded so a long run cannot
 * grow the DOM forever. Rows are never dropped from the middle, so the cursor stays contiguous.
 */
export const MAX_EVENT_LINES = 2000

export function trimEventLines<T>(lines: readonly T[], max = MAX_EVENT_LINES): T[] {
  return lines.length > max ? lines.slice(lines.length - max) : [...lines]
}
