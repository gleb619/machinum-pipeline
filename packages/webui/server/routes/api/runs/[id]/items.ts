import { existsSync } from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from '@mt/core'
import { createError, defineEventHandler, getQuery, getRouterParam, readBody } from 'h3'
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

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing run id' })
  }

  let body: unknown
  try {
    body = await readBody(event)
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON body' })
  }

  const query = getQuery(event)
  const projectId = typeof query.projectId === 'string' ? query.projectId : undefined
  const runDir = runDirOf(id, projectRootFor(event, projectId))

  if (!existsSync(runDir)) {
    throw createError({ statusCode: 404, statusMessage: 'Run not found' })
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
