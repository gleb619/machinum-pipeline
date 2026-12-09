import type {
  DebugExchange,
  InspectCheckpointNode,
  InspectDocument,
  InspectFilterStat,
  InspectLogFile,
  InspectStepTiming,
  RunStepTrace,
} from './chrome-api'
import type { ExplainedPipeline, ExplainedStep, PipelineExplanation } from './explain-api'

/**
 * Human-readable model behind the run `Inspect` drawer: the pipeline's explain model plus the
 * runtime facts of one execution.
 *
 * Kept in its own module so `run-detail.ts` stays inside the size gate; every helper is pure and
 * the markdown subset matches `MarkdownLog` (`#`-`###` headings, bullets, fenced code).
 */

/** One step of the executed chain: checkpoint hierarchy enriched with the runtime trace row. */
export interface InspectStepNode {
  stepId: string
  /** Nesting level; 0 for a top-level step, +1 per subflow/fork/batch child. */
  depth: number
  state: string
  name?: string
  type?: string
  error?: string
  startedAt?: string
  endedAt?: string
  durationMs?: number
  /** Checkpoint log file (`logs/<stepId>.log`). */
  logFile?: string
  /** Matching `inspect.trace[]` row, when the run was launched with tracing on. */
  trace?: RunStepTrace
  children: InspectStepNode[]
}

/**
 * Build the executed step chain.
 *
 * The checkpoint tree is the source of hierarchy (subflow/fork/batch children), but older runs
 * persist only a root node - there the flat `trace[]` order is the real chain. Trace rows win for
 * state/timing/exchanges because they are recorded as the step actually ran.
 */
export function buildStepTree(doc: InspectDocument | null | undefined): InspectStepNode[] {
  if (!doc) return []
  const traceRows = doc.trace ?? []
  const timings = doc.steps ?? []

  const fromCheckpoint = (raw: InspectCheckpointNode, depth: number): InspectStepNode => {
    const trace = traceFor(traceRows, raw.stepId)
    const timing = timings.find((row) => row.stepId === raw.stepId)
    const startedAt = trace?.startedAt ?? raw.startedAt ?? timing?.startedAt
    const endedAt = trace?.endedAt ?? raw.finishedAt ?? timing?.finishedAt
    const durationMs = trace?.durationMs ?? raw.durationMs ?? timing?.durationMs
    const error = trace?.error ?? raw.error
    const logFile = raw.logFile ?? timing?.logFile
    return {
      stepId: raw.stepId,
      depth,
      state: trace?.state ?? raw.state,
      ...(trace?.name === undefined ? {} : { name: trace.name }),
      ...(trace?.type === undefined ? {} : { type: trace.type }),
      ...(error === undefined ? {} : { error }),
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(endedAt === undefined ? {} : { endedAt }),
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(logFile === undefined ? {} : { logFile }),
      ...(trace === undefined ? {} : { trace }),
      children: (raw.children ?? []).map((child) => fromCheckpoint(child, depth + 1)),
    }
  }

  if (doc.checkpoint) {
    const root = fromCheckpoint(doc.checkpoint, 0)
    // A root-only checkpoint with a longer trace means the hierarchy was not persisted: the
    // trace rows are the executed chain.
    if (root.children.length > 0 || traceRows.length <= 1) return [root]
  }
  if (traceRows.length > 0) return traceRows.map(traceNode)
  if (timings.length > 0) return timings.map(timingNode)
  return []
}

function traceNode(row: RunStepTrace): InspectStepNode {
  return {
    stepId: row.stepId,
    depth: 0,
    state: row.state,
    name: row.name,
    type: row.type,
    ...(row.error === undefined ? {} : { error: row.error }),
    ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
    ...(row.endedAt === undefined ? {} : { endedAt: row.endedAt }),
    ...(row.durationMs === undefined ? {} : { durationMs: row.durationMs }),
    trace: row,
    children: [],
  }
}

function timingNode(row: InspectStepTiming): InspectStepNode {
  return {
    stepId: row.stepId,
    depth: 0,
    state: row.state,
    ...(row.logFile === undefined ? {} : { logFile: row.logFile }),
    ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
    ...(row.finishedAt === undefined ? {} : { endedAt: row.finishedAt }),
    ...(row.durationMs === undefined ? {} : { durationMs: row.durationMs }),
    children: [],
  }
}

/** Exact id, then the `::<id>` suffix aggregate lanes add to nested steps. */
function traceFor(rows: readonly RunStepTrace[], stepId: string): RunStepTrace | undefined {
  return (
    rows.find((row) => row.stepId === stepId) ??
    rows.find((row) => stepId.endsWith(`::${row.stepId}`))
  )
}

/** Filter counters for a step, matching the same id/suffix rule as {@link traceFor}. */
function filterStatFor(doc: InspectDocument | null, stepId: string): InspectFilterStat | undefined {
  const rows = doc?.filterStats ?? []
  return (
    rows.find((row) => row.stepId === stepId) ??
    rows.find((row) => stepId.endsWith(`::${row.stepId}`))
  )
}

/**
 * Per-step blocks: `## Step <n> - <name>` for top-level steps, indented bullets for children.
 *
 * Each block carries what the run actually recorded - state, timing, input/output size and meta
 * keys, log file with line count, error text - so an agent can reason about the chain without the
 * raw JSON.
 */
export function inspectStepsMarkdown(doc: InspectDocument | null | undefined): string {
  const roots = buildStepTree(doc)
  if (roots.length === 0) return 'No steps recorded yet.'
  const lines: string[] = []
  roots.forEach((node, index) => renderStep(lines, doc ?? null, node, String(index + 1), 0))
  return lines.join('\n').trimEnd()
}

function renderStep(
  lines: string[],
  doc: InspectDocument | null,
  node: InspectStepNode,
  number: string,
  depth: number,
): void {
  const name = oneLine(node.name ?? node.stepId)
  const type = node.type ?? 'step'
  if (depth === 0) {
    lines.push(`## Step ${number} — ${name}`, '')
    lines.push(
      `**id:** \`${node.stepId}\` · **type:** ${type} · **state:** ${node.state} ` +
        `· **duration:** ${durationLabel(node)}`,
    )
  } else {
    const indent = '  '.repeat(depth)
    lines.push(
      `${indent}- **${name}** (\`${node.stepId}\` · ${type}) — ${node.state} ` +
        `· ${durationLabel(node)}`,
    )
  }

  const detail = depth === 0 ? '' : '  '.repeat(depth + 1)
  if (node.startedAt) lines.push(`${detail}- start: ${oneLine(node.startedAt)}`)
  if (node.endedAt) lines.push(`${detail}- end: ${oneLine(node.endedAt)}`)
  const before = node.trace?.before
  const after = node.trace?.after
  if (before) lines.push(`${detail}${exchangeLine('input', before)}`)
  if (after) lines.push(`${detail}${exchangeLine('output', after)}`)
  if (!before && !after) lines.push(`${detail}- exchange: not captured`)
  if (node.error) lines.push(`${detail}- error: ${oneLine(node.error)}`)
  const filterStat = filterStatFor(doc, node.stepId)
  if (filterStat) {
    lines.push(`${detail}- filter: kept ${filterStat.kept} · dropped ${filterStat.dropped}`)
  }
  const log = logFileFor(doc, node)
  if (log) lines.push(`${detail}${logLine(log)}`)
  if (depth === 0) lines.push('')

  node.children.forEach((child, index) =>
    renderStep(lines, doc, child, `${number}.${index + 1}`, depth + 1),
  )
}

function exchangeLine(label: string, exchange: DebugExchange): string {
  const size = measureValue(exchange.item)
  const metaKeys = Object.keys(exchange.meta ?? {})
  const meta = metaKeys.length > 0 ? metaKeys.join(', ') : 'none'
  return (
    `- ${label}: \`${oneLine(exchange.id)}\` · ${size.items} item${size.items === 1 ? '' : 's'} ` +
    `· ${size.chars} chars / ${formatBytes(size.bytes)} · meta: ${meta}`
  )
}

function measureValue(value: unknown): { items: number; chars: number; bytes: number } {
  const items = Array.isArray(value) ? value.length : value === undefined || value === null ? 0 : 1
  const text = typeof value === 'string' ? value : safeJson(value)
  return { items, chars: text.length, bytes: byteLength(text) }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

function byteLength(text: string): number {
  if (typeof TextEncoder === 'function') return new TextEncoder().encode(text).length
  return text.length
}

function logFileFor(
  doc: InspectDocument | null,
  node: InspectStepNode,
): InspectLogFile | { name: string } | undefined {
  for (const file of doc?.logFiles ?? []) {
    const name = typeof file === 'string' ? file : file.name
    const matches =
      (node.logFile !== undefined && name === node.logFile) ||
      name === `${node.stepId}.log` ||
      name.endsWith(`/${node.stepId}.log`)
    if (!matches) continue
    return typeof file === 'string' ? { name } : file
  }
  return node.logFile === undefined ? undefined : { name: node.logFile }
}

function logLine(log: InspectLogFile | { name: string }): string {
  if (!('lines' in log) || log.lines === undefined) return `- log: ${oneLine(log.name)}`
  const bytes = 'bytes' in log && log.bytes !== undefined ? `, ${formatBytes(log.bytes)}` : ''
  return `- log: ${oneLine(log.name)} (${log.lines} lines${bytes})`
}

function durationLabel(node: InspectStepNode): string {
  if (node.durationMs !== undefined && Number.isFinite(node.durationMs)) {
    return formatMillis(Math.max(0, node.durationMs))
  }
  if (node.startedAt && node.endedAt) {
    const start = Date.parse(node.startedAt)
    const end = Date.parse(node.endedAt)
    if (Number.isFinite(start) && Number.isFinite(end)) return formatMillis(end - start)
  }
  return '—'
}

/**
 * Markdown form of `GET /api/pipelines/explain` for the run's pipeline file.
 *
 * Mirrors the Explain drawer: runnable kind/id, defaults, warnings, every pipeline with its steps,
 * cardinality, description, retry/onError/concurrency policies and nested subflows indented under
 * the owning step.
 */
export function explanationToMarkdown(explanation: PipelineExplanation): string {
  const { runnable } = explanation
  const totalSteps = runnable.pipelines.reduce((total, pipeline) => total + pipeline.stepCount, 0)
  const mode = runnable.kind === 'process' ? ` · **Mode:** ${oneLine(runnable.mode ?? 'sync')}` : ''
  const lines: string[] = [
    `### ${oneLine(runnable.kind)} \`${oneLine(runnable.id)}\``,
    '',
    `- **File:** \`${oneLine(explanation.file)}\``,
    `- **Pipelines:** ${runnable.pipelineCount} · **Steps:** ${totalSteps}${mode}`,
    `- **Defaults:** ${policyLine(explanation.defaults)}`,
  ]
  if (explanation.defaultsNote) lines.push(`- **Note:** ${oneLine(explanation.defaultsNote)}`)
  if (explanation.warnings.length > 0) {
    lines.push('', '**Warnings:**')
    for (const warning of explanation.warnings) lines.push(`- ${oneLine(warning)}`)
  }
  lines.push('')
  for (const pipeline of runnable.pipelines) renderPipeline(lines, pipeline, 0)
  return lines.join('\n').trimEnd()
}

function renderPipeline(lines: string[], pipeline: ExplainedPipeline, depth: number): void {
  const indent = '  '.repeat(depth)
  lines.push(
    `${indent}- **${oneLine(pipeline.id)}** — ${pipeline.stepCount} steps · ${policyLine(pipeline)}`,
  )
  const stepIndent = '  '.repeat(depth + 1)
  const detailIndent = '  '.repeat(depth + 2)
  for (const step of pipeline.steps) {
    const parallel = step.parallel
      ? ` · parallel (${oneLine(step.parallelNote ?? 'branches run concurrently')})`
      : ''
    lines.push(
      `${stepIndent}- \`${step.index}\` \`${oneLine(step.type)}\` **${oneLine(stepName(step))}** ` +
        `· ${oneLine(step.cardinality)}${parallel}`,
    )
    if (step.description) lines.push(`${detailIndent}- ${oneLine(step.description)}`)
    const policies = stepPolicies(step)
    if (policies) lines.push(`${detailIndent}- ${policies}`)
    if (step.uri) lines.push(`${detailIndent}- uri: \`${oneLine(step.uri)}\``)
    for (const nested of step.nested ?? []) renderPipeline(lines, nested, depth + 2)
  }
}

function stepName(step: ExplainedStep): string {
  return step.name ?? step.stepIdName
}

function stepPolicies(step: ExplainedStep): string {
  const parts: string[] = []
  if (step.retry) parts.push(`retry ${step.retry.max}× ${step.retry.strategy}`)
  if (step.onError) parts.push(`onError ${step.onError}`)
  if (step.concurrency !== undefined) parts.push(`concurrency ${step.concurrency}`)
  return parts.join(' · ')
}

function policyLine(policy: {
  retry: { max: number; strategy: string }
  onError: string
  concurrency?: number
}): string {
  const concurrency = policy.concurrency === undefined ? '' : ` · concurrency ${policy.concurrency}`
  return `retry ${policy.retry.max}× ${policy.retry.strategy} · onError ${policy.onError}${concurrency}`
}

/** Human byte size (`512 B`, `1.2 kB`, `3.4 MB`). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Human duration for a millisecond count; `0` reads as `0ms`. */
export function formatMillis(value: number): string {
  const elapsedMs = Math.max(0, Math.floor(value))
  if (elapsedMs < 1000) return `${elapsedMs}ms`

  const totalSeconds = Math.floor(elapsedMs / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`

  const seconds = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) {
    return seconds === 0 ? `${totalMinutes}m` : `${totalMinutes}m ${pad(seconds)}s`
  }

  const minutes = totalMinutes % 60
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) {
    return minutes === 0 ? `${totalHours}h` : `${totalHours}h ${pad(minutes)}m`
  }

  const days = Math.floor(totalHours / 24)
  const hours = totalHours % 24
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function oneLine(value: string): string {
  return value.replace(/\r\n?|\n/g, ' ').trim()
}
