import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Runner } from '@mt/core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { registerRunner, removeRunner } from '../../server/utils/runner-registry.js'

/**
 * `POST /api/runs/:id/stop` (layout.md §10.3).
 *
 * The route only talks to the in-memory runner registry, so a fake Runner isolates the HTTP
 * contract: 404 when the run is not live here, the pause-shaped reply when it is, and the
 * checkpoint tree left untouched on disk.
 */
describe('POST /api/runs/:id/stop', () => {
  let dir: string
  let handle: BackendHandle
  let previousToken: string | undefined
  const runId = 'stop-live-run'

  beforeAll(async () => {
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'runs-stop.ignore.'))
    await writeFile(join(dir, 'mt.json'), JSON.stringify({ project: { name: 'stop-fixture' } }))
    // The developer shell may export MT_SERVE_TOKEN; loopback tests run unauthenticated.
    previousToken = process.env.MT_SERVE_TOKEN
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle?.close()
    if (previousToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    else process.env.MT_SERVE_TOKEN = previousToken
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  beforeEach(() => {
    removeRunner(runId)
  })

  afterEach(() => {
    removeRunner(runId)
  })

  it('answers 404 when the run is not live in this process', async () => {
    const res = await fetch(`${handle.url}/api/runs/${runId}/stop`, { method: 'POST' })
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('Run not active')
  })

  it('pauses the live runner, keeps its run dir and mirrors the pause reply shape', async () => {
    const runDir = join(dir, '.mt', 'runs', runId)
    await mkdir(runDir, { recursive: true })
    await writeFile(join(runDir, 'state.json'), JSON.stringify({ state: 'running' }))

    const pause = vi.fn().mockResolvedValue(undefined)
    registerRunner(runId, { pause } as unknown as Runner)

    const res = await fetch(`${handle.url}/api/runs/${runId}/stop`, { method: 'POST' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ runId, state: 'paused' })
    expect(pause).toHaveBeenCalledTimes(1)
    // Stop is destructive but never removes the checkpoint tree: resume needs it.
    expect(JSON.parse(await readFile(join(runDir, 'state.json'), 'utf-8'))).toEqual({
      state: 'running',
    })
  })

  it('answers 500 when the runner cannot pause', async () => {
    registerRunner(runId, {
      pause: vi.fn().mockRejectedValue(new Error('checkpoint write failed')),
    } as unknown as Runner)

    const res = await fetch(`${handle.url}/api/runs/${runId}/stop`, { method: 'POST' })
    expect(res.status).toBe(500)
    expect(await res.text()).toContain('Failed to stop run: checkpoint write failed')
  })
})
