import type { Dirent } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckpointNode } from '@mt/core'
import { measurePath } from './size.js'
import {
  type CheckpointCounts,
  MAX_SLOWEST_STEPS,
  type RunEventsInfo,
  type RunInfo,
  type RunStateSummary,
  type SlowStep,
} from './types.js'
import { errorMessage, isNotFound, isPlainObject, timestampOf, toMb } from './util.js'

export async function scanRuns(runsRoot: string, warnings: string[]): Promise<RunStateSummary[]> {
  let entries: Dirent[]
  try {
    entries = await readdir(runsRoot, { withFileTypes: true })
  } catch (error) {
    if (isNotFound(error)) return []
    warnings.push(`Could not read ${runsRoot}: ${errorMessage(error)}`)
    return []
  }

  const runs: RunStateSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const runDir = join(runsRoot, entry.name)
    try {
      const raw = await readFile(join(runDir, 'state.json'), 'utf-8')
      const parsed: unknown = JSON.parse(raw)
      if (!isPlainObject(parsed)) throw new Error('state.json is not a JSON object')
      runs.push(runStateOf(entry.name, runDir, parsed))
    } catch (error) {
      if (!isNotFound(error)) {
        warnings.push(`Skipping run ${entry.name}: invalid or unreadable state.json`)
      }
    }
  }

  runs.sort((a, b) => sortTime(b) - sortTime(a) || a.runId.localeCompare(b.runId))
  return runs
}

function runStateOf(
  runId: string,
  runDir: string,
  state: Record<string, unknown>,
): RunStateSummary {
  const effectiveRunId = typeof state.runId === 'string' ? state.runId : runId
  const pipelineId = typeof state.pipelineId === 'string' ? state.pipelineId : 'unknown'
  const runState = typeof state.state === 'string' ? state.state : 'pending'
  const startedAt =
    typeof state.startedAt === 'string' ? state.startedAt : new Date(0).toISOString()
  const updatedAt = typeof state.updatedAt === 'string' ? state.updatedAt : startedAt
  const checkpoint = isPlainObject(state.checkpoint)
    ? (state.checkpoint as unknown as CheckpointNode)
    : undefined
  return {
    runId: effectiveRunId,
    pipelineId,
    state: runState,
    startedAt,
    updatedAt,
    runDir,
    checkpoint,
  }
}

/** Newest usable timestamp, falling back to `updatedAt` when `startedAt` is missing/invalid. */
function sortTime(run: RunStateSummary): number {
  const started = timestampOf(run.startedAt)
  if (Number.isFinite(started)) return started
  const updated = timestampOf(run.updatedAt)
  return Number.isFinite(updated) ? updated : 0
}

export async function enrichRun(run: RunStateSummary): Promise<RunInfo> {
  const size = await measurePath(run.runDir)
  const events = await readRunEvents(join(run.runDir, 'events.jsonl'), run.startedAt)
  const checkpoint = countCheckpoint(run.checkpoint)
  const now = Date.now()
  const startCandidates = [timestampOf(run.startedAt), events.firstTs].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value),
  )
  const start = startCandidates.length > 0 ? Math.min(...startCandidates) : sortTime(run)
  const updated = timestampOf(run.updatedAt)
  const end = run.state === 'running' ? now : Number.isFinite(updated) ? updated : start

  return {
    runId: run.runId,
    pipelineId: run.pipelineId,
    state: run.state,
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    durationMs: Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0,
    sizeBytes: size.bytes,
    sizeMb: toMb(size.bytes),
    steps: {
      done: Math.max(events.uniqueSteps, checkpoint.done),
      events: events.stepDoneEvents,
      checkpoint,
    },
    deadLetters: await countDeadLetters(join(run.runDir, 'dead-letter.jsonl')),
    slowestSteps: events.slowestSteps,
  }
}

function countCheckpoint(node: CheckpointNode | undefined): CheckpointCounts {
  const counts: CheckpointCounts = { total: 0, done: 0, failed: 0, inProgress: 0, pending: 0 }
  // The synthetic `root` node stays `pending` even for finished runs; count real scopes only.
  for (const child of node?.children ?? []) visitCheckpoint(child, counts)
  return counts
}

function visitCheckpoint(node: CheckpointNode, counts: CheckpointCounts): void {
  counts.total++
  switch (node.state) {
    case 'done':
      counts.done++
      break
    case 'failed':
      counts.failed++
      break
    case 'in-progress':
      counts.inProgress++
      break
    case 'pending':
      counts.pending++
      break
  }
  for (const child of node.children ?? []) visitCheckpoint(child, counts)
}

async function countDeadLetters(path: string): Promise<number> {
  try {
    const content = await readFile(path, 'utf-8')
    // Appends are not atomic: ignore a trailing line the writer did not finish.
    const complete = content.endsWith('\n')
      ? content
      : content.slice(0, content.lastIndexOf('\n') + 1)
    return complete.split(/\r?\n/).filter((line) => line.trim().length > 0).length
  } catch {
    return 0
  }
}

async function readRunEvents(eventsPath: string, startedAt: string): Promise<RunEventsInfo> {
  let content: string
  try {
    content = await readFile(eventsPath, 'utf-8')
  } catch {
    return { stepDoneEvents: 0, uniqueSteps: 0, slowestSteps: [] }
  }

  const durations: SlowStep[] = []
  const steps = new Set<string>()
  let stepDoneEvents = 0
  let firstTs: number | undefined
  let previous = timestampOf(startedAt)
  for (const line of content.split(/\r?\n/)) {
    if (line.trim() === '') continue
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (!isPlainObject(event)) continue
    const ts = typeof event.ts === 'string' ? timestampOf(event.ts) : Number.NaN
    if (!Number.isFinite(ts)) continue
    if (firstTs === undefined) firstTs = ts
    if (event.type === 'step-done' && typeof event.stepId === 'string') {
      stepDoneEvents++
      steps.add(event.stepId)
      if (Number.isFinite(previous)) {
        // No `step-start` event exists: this is the gap since the previous event,
        // accurate for linear runs and approximate when fork branches interleave.
        durations.push({ stepId: event.stepId, durationMs: Math.max(0, ts - previous) })
      }
    }
    previous = ts
  }

  return {
    firstTs,
    stepDoneEvents,
    uniqueSteps: steps.size,
    slowestSteps: durations.sort((a, b) => b.durationMs - a.durationMs).slice(0, MAX_SLOWEST_STEPS),
  }
}
