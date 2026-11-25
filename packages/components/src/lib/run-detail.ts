import type { InspectCheckpointNode, InspectDocument } from './chrome-api'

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
  })
  for (const child of node.children ?? []) flattenCheckpoint(child, depth + 1, out)
  return out
}

/**
 * Render the inspect document as a small, self-contained Markdown report.
 *
 * Dynamic fields are forced onto one line so they cannot break the document structure. The log
 * fence grows when the tail itself contains a backtick run, so pasted logs cannot close the block
 * early.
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
  const deadLetters =
    doc.deadLetters.length === 0
      ? 'None.'
      : doc.deadLetters
          .map(
            (entry) =>
              `- ${oneLine(entry.stepId)} (${oneLine(entry.timestamp)}): ` +
              `${oneLine(entry.error.name)}: ${oneLine(entry.error.message)}`,
          )
          .join('\n')
  const fence = logFence(doc.logTail)
  const log = doc.logTail.join('\n')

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
    '## Dead letters',
    '',
    deadLetters,
    '',
    '## Log',
    '',
    `${fence}text`,
    log,
    fence,
    '',
  ].join('\n')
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

/** Human elapsed time: `12s`, `1m 04s`, `1h 02m 03s`; unparsable input is an em dash. */
export function formatElapsed(startIso: string, now = Date.now()): string {
  const start = new Date(startIso).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(now)) return '—'

  const totalSeconds = Math.max(0, Math.floor((now - start) / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`

  const seconds = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) return `${totalMinutes}m ${pad(seconds)}s`

  const minutes = totalMinutes % 60
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) return `${totalHours}h ${pad(minutes)}m ${pad(seconds)}s`

  const hours = totalHours % 24
  return `${Math.floor(totalHours / 24)}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
}

function oneLine(value: string): string {
  return value.replace(/\r\n?|\n/g, ' ').trim()
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function logFence(lines: readonly string[]): string {
  const longestRun = lines.reduce((longest, line) => {
    const runs = line.match(/`+/g) ?? []
    return runs.reduce((max, run) => Math.max(max, run.length), longest)
  }, 0)
  return '`'.repeat(Math.max(3, longestRun + 1))
}
