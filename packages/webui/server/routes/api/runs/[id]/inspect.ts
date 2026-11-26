import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckpointNode } from '@mt/core'
import type { DebugSnapshot } from '@mt/core/types.js'
import { createError, defineEventHandler, getQuery, getRouterParam } from 'h3'
import { projectRootFor, runDirOf } from '../../../../utils/run-dir.js'
import { readRunTrace } from '../../../../utils/run-trace.js'

/**
 * `GET /api/runs/:id/inspect` — the JSON form of `mt inspect <runId>`.
 *
 * `runDirOf` rejects path-like ids with a 400; a missing `state.json` is a 404. The log tail and
 * the dead-letter queue are best-effort: neither exists for every run. Engine runs write one
 * `logs/<stepId>.log` per step and usually no `run.log`, so the tail is merged across both.
 */

const LOG_TAIL = 20
/** Total body budget the `logFiles[].content` fields may consume (1 MB). */
const LOG_CONTENT_LIMIT = 1024 * 1024

interface DeadLetterSummary {
  timestamp: string
  stepId: string
  error: { name: string; message: string }
}

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing run id' })

  const query = getQuery(event)
  const projectId = typeof query.projectId === 'string' ? query.projectId : undefined
  const runDir = runDirOf(id, projectRootFor(event, projectId))

  let raw: string
  try {
    raw = await readFile(join(runDir, 'state.json'), 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw createError({ statusCode: 404, statusMessage: 'Run not found' })
    }
    throw createError({ statusCode: 500, statusMessage: 'Cannot read run state' })
  }

  let state: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('state.json is not an object')
    }
    state = parsed as Record<string, unknown>
  } catch {
    throw createError({ statusCode: 500, statusMessage: 'Invalid run state' })
  }

  const runId = typeof state.runId === 'string' ? state.runId : id
  const pipelineId = typeof state.pipelineId === 'string' ? state.pipelineId : 'unknown'
  const stateName = typeof state.state === 'string' ? state.state : 'pending'
  const startedAt =
    typeof state.startedAt === 'string' ? state.startedAt : new Date(0).toISOString()
  const updatedAt = typeof state.updatedAt === 'string' ? state.updatedAt : startedAt
  const checkpoint = isCheckpoint(state.checkpoint) ? state.checkpoint : null
  const pipelineFile = typeof state.pipelineFile === 'string' ? state.pipelineFile : undefined
  const pipelineName = typeof state.pipelineName === 'string' ? state.pipelineName : undefined
  const logs = await readLogs(runDir)

  return {
    runId,
    pipelineId,
    ...(pipelineFile ? { pipelineFile } : {}),
    ...(pipelineName ? { pipelineName } : {}),
    state: stateName,
    startedAt,
    updatedAt,
    checkpoint,
    debug: await readDebugSnapshot(join(runDir, 'debug.json')),
    trace: await readRunTrace(runDir),
    logTail: logs.logTail,
    logFiles: logs.logFiles,
    deadLetters: await readDeadLetters(join(runDir, 'dead-letter.jsonl')),
    files: await listFiles(runDir),
  }
})

function isCheckpoint(value: unknown): value is CheckpointNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Replay-to-step snapshot (`.mt/runs/<id>/debug.json`). Missing (a normal run) and malformed
 * files both read as `null` — the field's presence is the UI's signal, not an error.
 */
async function readDebugSnapshot(path: string): Promise<DebugSnapshot | null> {
  let content: string
  try {
    content = await readFile(path, 'utf-8')
  } catch {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(content)
    if (!isRecord(parsed)) return null
    const exchange = parsed.exchange
    if (!isRecord(exchange)) return null
    if (typeof parsed.runId !== 'string' || typeof parsed.pipelineId !== 'string') return null
    if (typeof parsed.stepIndex !== 'number') return null
    if (typeof exchange.id !== 'string' || !Array.isArray(exchange.variables)) return null
    return parsed as unknown as DebugSnapshot
  } catch {
    return null
  }
}

interface LogFileSummary {
  name: string
  lines: number
  bytes: number
  /** Full body (capped across all files); `truncated` marks a file that did not fit. */
  content: string
  truncated?: boolean
}

/**
 * Merge `run.log` (CLI/legacy) with the engine's per-step `logs/<stepId>.log` files.
 *
 * Step lines are prefixed with the file basename so the run page can say which step produced
 * them; the combined tail is capped at {@link LOG_TAIL} lines. Missing files/directories are
 * simply absent (a run may have neither).
 */
async function readLogs(
  runDir: string,
): Promise<{ logTail: string[]; logFiles: LogFileSummary[] }> {
  const stepDir = join(runDir, 'logs')
  let stepNames: string[] = []
  try {
    stepNames = (await readdir(stepDir))
      .filter((name) => name.endsWith('.log'))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    stepNames = []
  }

  const sources = [
    { name: 'run.log', path: join(runDir, 'run.log'), prefixed: false },
    ...stepNames.map((name) => ({ name, path: join(stepDir, name), prefixed: true })),
  ]

  const logFiles: LogFileSummary[] = []
  const tail: string[] = []
  let remaining = LOG_CONTENT_LIMIT
  for (const source of sources) {
    let content: string
    try {
      content = await readFile(source.path, 'utf-8')
    } catch {
      continue
    }
    const lines = content.split(/\r?\n/).filter((line) => line.trim() !== '')
    const bytes = Buffer.byteLength(content)
    const entry: LogFileSummary = { name: source.name, lines: lines.length, bytes, content: '' }
    if (remaining > 0) {
      if (bytes <= remaining) {
        entry.content = content
        remaining -= bytes
      } else {
        // Cut on a byte boundary that fits the shared budget, then announce the cut.
        entry.content = `${Buffer.from(content).subarray(0, remaining).toString('utf-8')}\n[truncated: showing ${remaining} of ${bytes} bytes]`
        entry.truncated = true
        remaining = 0
      }
    } else {
      entry.content = `[truncated: showing 0 of ${bytes} bytes]`
      entry.truncated = true
    }
    logFiles.push(entry)
    for (const line of lines.slice(-LOG_TAIL)) {
      tail.push(source.prefixed ? `${source.name}: ${line}` : line)
    }
  }

  return { logTail: tail.slice(-LOG_TAIL), logFiles }
}

/**
 * Parse the append-only dead-letter queue. A malformed line (a crash can truncate the last one)
 * is skipped, not fatal. Summary only: the envelope stays out of the API response.
 */
async function readDeadLetters(path: string): Promise<DeadLetterSummary[]> {
  let content: string
  try {
    content = await readFile(path, 'utf-8')
  } catch {
    return []
  }

  const entries: DeadLetterSummary[] = []
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue
      const entry = parsed as Record<string, unknown>
      const error = isRecord(entry.error) ? entry.error : {}
      entries.push({
        timestamp: typeof entry.timestamp === 'string' ? entry.timestamp : 'unknown time',
        stepId: typeof entry.stepId === 'string' ? entry.stepId : 'unknown step',
        error: {
          name: typeof error.name === 'string' ? error.name : 'Error',
          message: typeof error.message === 'string' ? error.message : 'unknown error',
        },
      })
    } catch {
      // Skip the malformed line.
    }
  }
  return entries
}

async function listFiles(runDir: string): Promise<string[]> {
  try {
    return (await readdir(runDir)).sort()
  } catch {
    return []
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
