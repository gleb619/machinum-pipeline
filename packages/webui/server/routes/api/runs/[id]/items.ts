import { existsSync } from 'node:fs'
import { appendFile, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from '@mt/core'
import {
  createError,
  defineEventHandler,
  getMethod,
  getQuery,
  getRouterParam,
  readBody,
  setResponseHeader,
} from 'h3'
import { ITEMS_DEFAULT_LIMIT, ITEMS_MAX_LIMIT, ITEMS_SCAN_BYTES } from '../../../../constants.js'
import { projectRootFor, runDirOf } from '../../../../utils/run-dir.js'

interface Envelope<T = unknown> {
  item: T
  items?: T[]
  meta: {
    chapterId?: string
    paragraphId?: string
    lineId?: string
    [k: string]: unknown
  }
}

interface RunRow {
  id: string
  pipelineId: string
  state: string
  startedAt: string
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Build the `runs` row from `state.json`. A missing or malformed file still yields a row, so the
 * event is never dropped by the `run_events.run_id` foreign key (T176).
 */
async function readRunRow(runDir: string, id: string, fallbackStartedAt: string): Promise<RunRow> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(runDir, 'state.json'), 'utf-8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('state.json is not an object')
    }
    const record = parsed as Record<string, unknown>
    return {
      id,
      pipelineId: nonEmpty(record.pipelineId) ?? 'unknown',
      state: nonEmpty(record.state) ?? 'unknown',
      startedAt: nonEmpty(record.startedAt) ?? fallbackStartedAt,
    }
  } catch {
    return { id, pipelineId: 'unknown', state: 'unknown', startedAt: fallbackStartedAt }
  }
}

interface ItemRow {
  /** Position among the envelopes that match the filter. */
  index: number
  envelope: Record<string, unknown>
  stepId: string | null
  timestamp: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function isItemEnvelope(envelope: Record<string, unknown>): boolean {
  return 'item' in envelope || Array.isArray(envelope.items)
}

function timestampOf(envelope: Record<string, unknown>): string | null {
  if (typeof envelope.ts === 'string') return envelope.ts
  const meta = asRecord(envelope.meta)
  if (meta !== null && typeof meta.timestamp === 'string') return meta.timestamp
  return null
}

async function readEnvelopePrefix(path: string): Promise<{ lines: string[]; truncated: boolean }> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, 'r')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { lines: [], truncated: false }
    throw error
  }
  try {
    const info = await handle.stat()
    const length = Math.min(info.size, ITEMS_SCAN_BYTES)
    const buffer = Buffer.alloc(length)
    let filled = 0
    while (filled < length) {
      const { bytesRead } = await handle.read(buffer, filled, length - filled, filled)
      if (bytesRead === 0) break
      filled += bytesRead
    }
    return {
      lines: buffer.subarray(0, filled).toString('utf-8').split('\n'),
      truncated: info.size > ITEMS_SCAN_BYTES,
    }
  } finally {
    await handle.close()
  }
}

function envelopeRows(lines: readonly string[], step: string | null): ItemRow[] {
  const rows: ItemRow[] = []
  for (const line of lines) {
    if (line.trim() === '') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    const envelope = asRecord(parsed)
    if (envelope === null || !isItemEnvelope(envelope)) continue
    const stepId = typeof envelope.stepId === 'string' ? envelope.stepId : null
    if (step !== null && stepId !== step) continue
    rows.push({
      index: rows.length,
      envelope,
      stepId,
      timestamp: timestampOf(envelope),
    })
  }
  return rows
}

function boundedIntParam(value: unknown, fallback: number, min: number, max: number): number {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || raw.trim() === '') return fallback
  const parsed = Number(raw)
  if (!Number.isInteger(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

/**
 * `GET /api/runs/:id/items?step=&limit=&offset=` — the pushed `{ item, items?, meta }` envelopes
 * of one run, paginated (layout.md §10.10); `POST` appends a new envelope.
 *
 * The list reads `events.jsonl`, the stream `POST` appends to and the SSE route tails. A run with
 * no envelopes answers an empty page, not a 404. The scan is bounded by {@link ITEMS_SCAN_BYTES};
 * `truncated: true` means envelopes may exist beyond the scanned prefix.
 */
export default defineEventHandler(async (event) => {
  const method = getMethod(event)
  if (method !== 'GET' && method !== 'POST') {
    setResponseHeader(event, 'Allow', 'GET, POST')
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing run id' })
  }

  const query = getQuery(event)
  const projectId = typeof query.projectId === 'string' ? query.projectId : undefined
  const runDir = runDirOf(id, projectRootFor(event, projectId))

  if (!existsSync(runDir)) {
    throw createError({ statusCode: 404, statusMessage: 'Run not found' })
  }

  if (method === 'GET') {
    const step = typeof query.step === 'string' && query.step !== '' ? query.step : null
    const limit = boundedIntParam(query.limit, ITEMS_DEFAULT_LIMIT, 1, ITEMS_MAX_LIMIT)
    const offset = boundedIntParam(query.offset, 0, 0, Number.MAX_SAFE_INTEGER)
    const prefix = await readEnvelopePrefix(join(runDir, 'events.jsonl'))
    const rows = envelopeRows(prefix.lines, step)
    return {
      runId: id,
      step,
      items: rows.slice(offset, offset + limit),
      total: rows.length,
      offset,
      limit,
      truncated: prefix.truncated,
    }
  }

  let body: unknown
  try {
    body = await readBody(event)
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON body' })
  }

  const timestamp = new Date().toISOString()
  const envelope: Envelope = {
    item: body,
    meta: {
      source: 'http',
      timestamp,
    },
  }

  const eventsPath = join(runDir, 'events.jsonl')
  const line = `${JSON.stringify(envelope)}\n`

  await appendFile(eventsPath, line, 'utf-8')

  const { getDb } = await import('../../../../utils/sqlite.js')
  const db = getDb()
  if (db) {
    try {
      const run = await readRunRow(runDir, id, timestamp)
      db.prepare(
        'INSERT OR IGNORE INTO runs (id, pipeline_id, state, started_at) VALUES (?, ?, ?, ?)',
      ).run(run.id, run.pipelineId, run.state, run.startedAt)
      db.prepare('INSERT INTO run_events (run_id, type, data, timestamp) VALUES (?, ?, ?, ?)').run(
        id,
        'item',
        JSON.stringify(envelope),
        timestamp,
      )
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      log.warn(`[sqlite] mirror failed for run ${id}: ${reason}`)
    }
  }

  return { received: true, runId: id }
})
