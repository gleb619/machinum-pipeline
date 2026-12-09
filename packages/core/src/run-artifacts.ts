import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DeadLetterEntry } from './types/engine/dead-letter.js'
import type { RunEvent } from './types/run-events.js'

/** One filter step's counters, recovered from the `step-done` events of a run. */
export interface RunFilterStat {
  /** Checkpoint step id the `step-done` carried. */
  readonly stepId: string
  /** Filter identity: the authored `filter://…` URI, or `inline:<pipelineId>#<ordinal>`. */
  readonly filter: string
  /** Envelopes (or batch members) the filter kept. */
  readonly kept: number
  /** Envelopes (or batch members) the filter dropped. */
  readonly dropped: number
}

/** Default number of `events.jsonl` lines `mt inspect` renders. */
export const RUN_EVENT_TAIL = 20

/** One log source of a run directory: the CLI `run.log` plus one file per engine step. */
export interface RunLogSource {
  /** File name shown to the reader (`run.log` or `<stepId>.log`). */
  name: string
  /** Absolute path to the file. */
  path: string
  /** True for per-step files, so callers can prefix their lines with {@link name}. */
  prefixed: boolean
}

/**
 * List the log files a run directory holds: `run.log` first (CLI/legacy), then the engine's
 * per-step `logs/<stepId>.log` files in name order. A run may have neither; callers treat a
 * failed read as an absent source.
 */
export async function listRunLogSources(runDir: string): Promise<RunLogSource[]> {
  const stepDir = join(runDir, 'logs')
  let stepNames: string[] = []
  try {
    stepNames = (await readdir(stepDir))
      .filter((name) => name.endsWith('.log'))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    stepNames = []
  }

  return [
    { name: 'run.log', path: join(runDir, 'run.log'), prefixed: false },
    ...stepNames.map((name) => ({ name, path: join(stepDir, name), prefixed: true })),
  ]
}

/**
 * Parse the append-only run event log (`events.jsonl`). A truncated or malformed line is
 * skipped: the log is written while the run is live, so a reader must survive a half line.
 */
export function parseRunEventLines(content: string): RunEvent[] {
  const events: RunEvent[] = []
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isRunEvent(parsed)) events.push(parsed)
    } catch {
      // Skip the truncated/malformed line.
    }
  }
  return events
}

/** Read the last {@link limit} events of a run; a missing file reads as no events. */
export async function readRunEventTail(
  runDir: string,
  limit: number = RUN_EVENT_TAIL,
): Promise<RunEvent[]> {
  if (limit <= 0) return []
  let content: string
  try {
    content = await readFile(join(runDir, 'events.jsonl'), 'utf-8')
  } catch {
    return []
  }
  return parseRunEventLines(content).slice(-limit)
}

/**
 * Filter step counters from a run's events: the latest `step-done` per step wins.
 *
 * A resumed run re-runs the filter step, so an earlier attempt's counters are superseded by
 * the later one. Non-filter steps and events without `stats` are ignored.
 */
export function collectFilterStats(events: readonly RunEvent[]): RunFilterStat[] {
  const byStep = new Map<string, RunFilterStat>()
  for (const event of events) {
    if (event.type !== 'step-done' || event.stats === undefined) continue
    if (event.stepId === undefined) continue
    byStep.set(event.stepId, {
      stepId: event.stepId,
      filter: event.stats.filter,
      kept: event.stats.kept,
      dropped: event.stats.dropped,
    })
  }
  return [...byStep.values()]
}

/** Read every filter step's counters from a run's `events.jsonl`; a missing file reads as none. */
export async function readRunFilterStats(runDir: string): Promise<RunFilterStat[]> {
  let content: string
  try {
    content = await readFile(join(runDir, 'events.jsonl'), 'utf-8')
  } catch {
    return []
  }
  return collectFilterStats(parseRunEventLines(content))
}

/**
 * Parse the append-only dead-letter queue. A malformed line (a crash can truncate the last
 * one) is skipped, not fatal. Missing fields get stable placeholders so every caller can
 * render an entry.
 */
export function parseDeadLetterLines(content: string): DeadLetterEntry[] {
  const entries: DeadLetterEntry[] = []
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (!isRecord(parsed)) continue
      const error = isRecord(parsed.error) ? parsed.error : {}
      const envelope = isRecord(parsed.envelope) ? parsed.envelope : {}
      entries.push({
        timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : 'unknown time',
        stepId: typeof parsed.stepId === 'string' ? parsed.stepId : 'unknown step',
        error: {
          name: typeof error.name === 'string' ? error.name : 'Error',
          message: typeof error.message === 'string' ? error.message : 'unknown error',
        },
        envelope: {
          id: typeof envelope.id === 'string' ? envelope.id : 'unknown',
          variables: Array.isArray(envelope.variables) ? envelope.variables : [],
        } as DeadLetterEntry['envelope'],
      })
    } catch {
      // Skip the malformed line.
    }
  }
  return entries
}

function isRunEvent(value: unknown): value is RunEvent {
  if (!isRecord(value)) return false
  return (
    typeof value.type === 'string' &&
    value.type.length > 0 &&
    typeof value.ts === 'string' &&
    typeof value.runId === 'string'
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
