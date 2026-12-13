import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RunState, Runner } from '@mt/core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { registerRunner, removeRunner } from '../../server/utils/runner-registry.js'

/**
 * `POST /api/runs/:id/pause`.
 *
 * The route only talks to the in-memory runner registry, so a fake Runner isolates the HTTP
 * contract: a real transition from `running` answers 200; a no-op from a terminal or already
 * paused state answers 409 with the current state instead of pretending it paused.
 */
describe('POST /api/runs/:id/pause', () => {
  let dir: string
  let handle: BackendHandle
  let previousToken: string | undefined
  const runId = 'pause-live-run'

  beforeAll(async () => {
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'runs-pause.ignore.'))
    await writeFile(join(dir, 'mt.json'), JSON.stringify({ project: { name: 'pause-fixture' } }))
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

  function registerFake(state: RunState, pause = vi.fn().mockResolvedValue(undefined)): void {
    registerRunner(runId, { getState: () => state, pause } as unknown as Runner)
  }

  it('answers 404 when the run is not live in this process', async () => {
    const res = await fetch(`${handle.url}/api/runs/${runId}/pause`, { method: 'POST' })
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('Run not active')
  })

  it('answers 200 and pauses a running run', async () => {
    const pause = vi.fn().mockResolvedValue(undefined)
    registerFake('running', pause)

    const res = await fetch(`${handle.url}/api/runs/${runId}/pause`, { method: 'POST' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ runId, state: 'paused' })
    expect(pause).toHaveBeenCalledTimes(1)
  })

  it('answers 409 with the current state for a done run and never calls pause', async () => {
    const runDir = join(dir, '.mt', 'runs', runId)
    await mkdir(runDir, { recursive: true })
    await writeFile(join(runDir, 'state.json'), JSON.stringify({ state: 'done' }))

    const pause = vi.fn().mockResolvedValue(undefined)
    registerFake('done', pause)

    const res = await fetch(`${handle.url}/api/runs/${runId}/pause`, { method: 'POST' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      runId,
      state: 'done',
      error: 'Run cannot be paused from state: done',
    })
    expect(pause).not.toHaveBeenCalled()
    // The persisted state is untouched: the no-op changed nothing.
    expect(JSON.parse(await readFile(join(runDir, 'state.json'), 'utf-8'))).toEqual({
      state: 'done',
    })
  })

  it('answers 409 for an already paused run', async () => {
    registerFake('paused')

    const res = await fetch(`${handle.url}/api/runs/${runId}/pause`, { method: 'POST' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ state: 'paused' })
  })

  it('answers 409 for a failed run', async () => {
    registerFake('failed')

    const res = await fetch(`${handle.url}/api/runs/${runId}/pause`, { method: 'POST' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ state: 'failed' })
  })

  it('answers 500 when a running runner cannot pause', async () => {
    registerFake('running', vi.fn().mockRejectedValue(new Error('checkpoint write failed')))

    const res = await fetch(`${handle.url}/api/runs/${runId}/pause`, { method: 'POST' })
    expect(res.status).toBe(500)
    expect(await res.text()).toContain('Failed to pause run: checkpoint write failed')
  })
})
