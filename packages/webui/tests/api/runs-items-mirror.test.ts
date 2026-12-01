import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface RunRow {
  pipeline_id: string
  state: string
  started_at: string
}

function readMirror(dbPath: string, runId: string): { run?: RunRow; events: number } {
  const db = new Database(dbPath)
  try {
    const run = db
      .prepare('SELECT pipeline_id, state, started_at FROM runs WHERE id = ?')
      .get(runId) as RunRow | undefined
    const events = db
      .prepare('SELECT count(*) AS n FROM run_events WHERE run_id = ?')
      .get(runId) as { n: number }
    return { ...(run === undefined ? {} : { run }), events: events.n }
  } finally {
    db.close()
  }
}

async function postItem(handle: BackendHandle, runId: string, body: unknown): Promise<number> {
  const response = await fetch(`${handle.url}/api/runs/${runId}/items`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return response.status
}

describe('POST /api/runs/:id/items SQLite mirror (UC054)', () => {
  let root: string
  let dbPath: string
  let handle: BackendHandle
  const runId = 'run-items-mirror'

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-webui-items-mirror-'))
    dbPath = join(root, '.mt', 'mt.sqlite')
    const runDir = join(root, '.mt', 'runs', runId)
    await mkdir(runDir, { recursive: true })
    await writeFile(
      join(runDir, 'state.json'),
      JSON.stringify({
        runId,
        pipelineId: 'mirror-fixture',
        state: 'running',
        startedAt: '2026-01-02T03:04:05.000Z',
      }),
    )
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: root })
  })

  afterAll(async () => {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  })

  it('inserts the runs row before the event that references it', async () => {
    expect(await postItem(handle, runId, { chapter: 1 })).toBe(200)

    const { run, events } = readMirror(dbPath, runId)
    expect(run).toMatchObject({
      pipeline_id: 'mirror-fixture',
      state: 'running',
      started_at: '2026-01-02T03:04:05.000Z',
    })
    expect(events).toBe(1)
  })

  it('still mirrors an event when state.json is absent', async () => {
    const bareRun = 'run-items-mirror-bare'
    await mkdir(join(root, '.mt', 'runs', bareRun), { recursive: true })

    expect(await postItem(handle, bareRun, { chapter: 2 })).toBe(200)

    const { run, events } = readMirror(dbPath, bareRun)
    expect(run).toMatchObject({ pipeline_id: 'unknown' })
    expect(events).toBe(1)
  })
})
