import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  CheckpointNode,
  DeadLetterEntry,
  RunEvent,
  RunFilterStat,
  RunLogSource,
  RunStateData,
} from '@mt/core'
import {
  RUN_EVENT_TAIL,
  annotate,
  listRunLogSources,
  parseDeadLetterLines,
  readRunEventTail,
  readRunFilterStats,
  useCase,
} from '@mt/core'
import { INSPECT_LEGACY_LINES, INSPECT_STEP_LINES } from '../constants.js'

interface InspectOptions {
  runId: string
  events: number
  steps: number
}

interface StepLog {
  /** `logs/<stepId>.log` basename, used to match a failed checkpoint node. */
  name: string
  /** Display tail, capped by `--steps`. */
  lines: string[]
  /** Last error line of the full file, so `--steps` never hides a failure. */
  lastError?: string
}

// constants-allow: per-command help block stays in its command file
const USAGE = 'Usage: mt inspect <runId> [--events <n>] [--steps <n>]'

/**
 * `mt inspect <runId>` — show detailed information about a run.
 *
 * Reads the run's `state.json`, then the engine's `events.jsonl` tail and the tail of each
 * `logs/<stepId>.log`. A CLI/legacy run has neither engine file, so its `run.log` tail is
 * printed instead. Failed steps are listed before everything else.
 */
export async function inspectCommand(args: string[]): Promise<void> {
  let options: InspectOptions
  try {
    options = parseArgs(args)
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
    return
  }

  const runDir = join(process.cwd(), '.mt', 'runs', options.runId)
  const statePath = join(runDir, 'state.json')

  try {
    const content = await readFile(statePath, 'utf-8')
    const stateData = JSON.parse(content) as RunStateData

    console.log(`\n🔍 Inspecting Run: ${stateData.runId}`)
    console.log('--------------------------------------------------')
    console.log(`Pipeline:  ${stateData.pipelineId}`)
    console.log(`State:     ${stateData.state.toUpperCase()}`)
    console.log(`Started:   ${new Date(stateData.startedAt).toLocaleString()}`)
    console.log(`Updated:   ${new Date(stateData.updatedAt).toLocaleString()}`)
    console.log('--------------------------------------------------\n')

    const events = await readRunEventTail(runDir, options.events)
    const logSources = await listRunLogSources(runDir)
    const stepLogs = await readStepLogs(
      logSources.filter((source) => source.prefixed),
      options.steps,
    )
    const failed = collectFailedNodes(stateData.checkpoint)
    if (failed.length > 0) printFailures(failed, stepLogs)

    console.log('Checkpoint Tree:')
    printCheckpointTree(stateData.checkpoint)

    const filterStats = await readRunFilterStats(runDir)
    if (filterStats.length > 0) printFilterStats(filterStats)

    if (events.length > 0) printEvents(events)
    if (stepLogs.length > 0) printStepLogs(stepLogs)
    if (events.length === 0 && stepLogs.length === 0) {
      await printLegacyRunLog(logSources.find((source) => source.name === 'run.log'))
    }

    // Dead letters: the envelopes the `dead-letter` error policy dropped. A run can
    // end DONE after dropping items, so this queue is the only trace of them.
    await printDeadLetters(join(runDir, 'dead-letter.jsonl'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      console.error(`Error: Run "${options.runId}" not found.`)
    } else {
      console.error(`Error inspecting run ${options.runId}:`, err)
    }
    process.exit(1)
    return
  }
}

annotate(
  inspectCommand,
  useCase('UC009', {
    name: 'Inspect a Run',
    description: 'View state, checkpoint tree, events, step logs and dead letters for a Run.',
  }),
)

function parseArgs(args: string[]): InspectOptions {
  let runId: string | undefined
  let events = RUN_EVENT_TAIL
  let steps = INSPECT_STEP_LINES

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    switch (arg) {
      case '--events':
        events = parseCount(arg, args[++i])
        break
      case '--steps':
        steps = parseCount(arg, args[++i])
        break
      default:
        if (arg.startsWith('-')) throw new Error(`Unknown inspect option: ${arg}`)
        if (runId !== undefined) throw new Error(`Unexpected argument: ${arg}`)
        runId = arg
    }
  }

  if (runId === undefined) throw new Error(USAGE)
  return { runId, events, steps }
}

function parseCount(flag: string, value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) {
    throw new Error(`${flag} requires a non-negative integer`)
  }
  return Number(value)
}

/** Read the last {@link limit} lines of every step log; a missing file is skipped. */
async function readStepLogs(sources: RunLogSource[], limit: number): Promise<StepLog[]> {
  const stepLogs: StepLog[] = []
  for (const source of sources) {
    let content: string
    try {
      content = await readFile(source.path, 'utf-8')
    } catch {
      continue
    }
    const lines = content.split(/\r?\n/).filter((line) => line.trim() !== '')
    if (lines.length === 0) continue
    const lastError = findLastErrorLine(lines)
    stepLogs.push({
      name: source.name,
      lines: limit > 0 ? lines.slice(-limit) : [],
      ...(lastError ? { lastError } : {}),
    })
  }
  return stepLogs
}

function findLastErrorLine(lines: string[]): string | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string
    if (line.includes('[ERROR]') || line.includes('"level":"error"')) return line
  }
  return undefined
}

/** Every failed checkpoint node, root first. */
function collectFailedNodes(node: CheckpointNode): CheckpointNode[] {
  const failed: CheckpointNode[] = []
  if (node.state === 'failed') failed.push(node)
  for (const child of node.children ?? []) failed.push(...collectFailedNodes(child))
  return failed
}

/** The last error line of a step log, or the checkpoint node's own error. */
function lastErrorLine(node: CheckpointNode, stepLogs: StepLog[]): string {
  const fileName = `${node.stepId.replace(/[^a-zA-Z0-9._-]/g, '_')}.log`
  const stepLog = stepLogs.find((entry) => entry.name === fileName)
  return stepLog?.lastError ?? node.error ?? 'failed'
}

function printFailures(failed: CheckpointNode[], stepLogs: StepLog[]): void {
  console.log('Failed steps:')
  for (const node of failed) {
    console.log(`  ❌ ${node.stepId}: ${lastErrorLine(node, stepLogs)}`)
  }
  console.log('')
}

function printFilterStats(stats: RunFilterStat[]): void {
  console.log(`Filter stats (${stats.length}):`)
  for (const stat of stats) {
    console.log(`  ${stat.filter} (${stat.stepId}): kept ${stat.kept}, dropped ${stat.dropped}`)
  }
  console.log('')
}

function printEvents(events: RunEvent[]): void {
  console.log(`Events (last ${events.length}):`)
  for (const event of events) {
    console.log(`  ${formatEvent(event)}`)
  }
  console.log('')
}

function formatEvent(event: RunEvent): string {
  const parts = [`[${event.ts}]`, event.type]
  if (event.stepId) parts.push(event.stepId)
  if (event.error) parts.push(`- ${event.error}`)
  if (event.stats) parts.push(`kept ${event.stats.kept} dropped ${event.stats.dropped}`)
  return parts.join(' ')
}

function printStepLogs(stepLogs: StepLog[]): void {
  console.log('Step logs:')
  for (const stepLog of stepLogs) {
    console.log(`  ${stepLog.name}:`)
    for (const line of stepLog.lines) console.log(`    ${line}`)
  }
  console.log('')
}

/** Legacy/CLI run: the previous summary, the last few `run.log` lines. */
async function printLegacyRunLog(source: RunLogSource | undefined): Promise<void> {
  if (!source) return
  let content: string
  try {
    content = await readFile(source.path, 'utf-8')
  } catch {
    return
  }
  const lines = content.trim().split('\n')
  console.log('\nLast Log Entries:')
  for (const line of lines.slice(-INSPECT_LEGACY_LINES)) {
    console.log(`  ${line}`)
  }
}

/** Compact description of the dropped envelope: its id and the persisted variables. */
function describeEnvelope(entry: DeadLetterEntry): string {
  const variables = (entry.envelope?.variables ?? []).filter((variable) => !variable.ephemeral)
  const parts = [`exchange ${entry.envelope?.id ?? 'unknown'}`]
  for (const variable of variables.slice(0, 3)) {
    const value =
      typeof variable.value === 'string' ? variable.value : JSON.stringify(variable.value)
    parts.push(`${variable.name}=${value}`)
  }
  return ` (${parts.join(', ')})`
}

/**
 * Print the dead-letter queue of a run: how many envelopes were dropped and the
 * last few entries (step, error, envelope). Nothing is printed when the run has
 * no dead letters.
 */
async function printDeadLetters(path: string): Promise<void> {
  let content: string
  try {
    content = await readFile(path, 'utf-8')
  } catch {
    // No dead-letter queue for this run.
    return
  }

  const entries = parseDeadLetterLines(content)
  if (entries.length === 0) return

  console.log(`\nDead letters: ${entries.length}`)
  for (const entry of entries.slice(-3)) {
    console.log(
      `  [${entry.timestamp}] ${entry.stepId}: ${entry.error.message}${describeEnvelope(entry)}`,
    )
  }
}

function printCheckpointTree(node: CheckpointNode, depth = 0): void {
  const indent = '  '.repeat(depth)
  const statusIcon = getStatusIcon(node.state)
  const errorSuffix = node.error ? ` (Error: ${node.error})` : ''

  console.log(`${indent}${statusIcon} ${node.stepId}${errorSuffix}`)

  if (node.children) {
    for (const child of node.children) {
      printCheckpointTree(child, depth + 1)
    }
  }
}

function getStatusIcon(state: string): string {
  switch (state) {
    case 'done':
      return '✅'
    case 'in-progress':
      return '⏳'
    case 'failed':
      return '❌'
    case 'pending':
      return '◻️'
    default:
      return '❓'
  }
}
