import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

/**
 * A pipeline whose source logs through `ctx.run.logger` at every severity, so the per-step log
 * file shows exactly which lines survive the requested `logLevel` (T459).
 */
const MODULE = `const source = {
  uri: 'mem://in',
  lifestyle: 'resumable',
  async *start(ctx) {
    ctx.run.logger.debug('fixture debug line')
    ctx.run.logger.info('fixture info line')
    ctx.run.logger.warn('fixture warn line')
    ctx.run.logger.error('fixture error line')
    yield { item: 'one', meta: {} }
  },
}
const sink = {
  uri: 'mem://out',
  async open() {},
  async write() {},
  async close() {},
}

export default {
  id: 'log-level-fixture',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'target', config: { uri: 'mem://out', instance: sink } },
  ],
}
`

describe('POST /api/runs/start logLevel', () => {
  let dir: string
  let handle: BackendHandle
  const saved: Record<string, string | undefined> = {}
  const spies: Array<{ mockRestore(): void }> = []
  const debugLines: string[] = []

  beforeAll(async () => {
    for (const key of ['MT_VAULT', 'MT_SECRETS_PATH', 'MT_SECRETS_PASSWORD', 'MT_HOME']) {
      saved[key] = process.env[key]
    }
    dir = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), 'start-log-level.ignore.'))
    process.env.MT_VAULT = join(dir, 'vault.json')
    process.env.MT_SECRETS_PATH = join(dir, 'secrets.json')
    process.env.MT_SECRETS_PASSWORD = 'test-master'
    process.env.MT_HOME = join(dir, 'home')

    await writeFile(join(dir, 'mt.json'), JSON.stringify({ project: { name: 'log-fixture' } }))
    await writeFile(join(dir, 'pipeline.mjs'), MODULE)
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })

    // Runner lines go to the process console too; keep the output readable but record debug.
    spies.push(
      vi.spyOn(console, 'debug').mockImplementation((...args) => {
        debugLines.push(args.map((arg) => String(arg)).join(' '))
      }),
    )
    for (const level of ['log', 'warn', 'error'] as const) {
      spies.push(vi.spyOn(console, level).mockImplementation(() => {}))
    }
  })

  afterAll(async () => {
    for (const spy of spies) spy.mockRestore()
    await handle?.close()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  afterEach(() => {
    vi.clearAllMocks()
    debugLines.length = 0
  })

  async function postStart(logLevel?: unknown): Promise<Response> {
    return fetch(`${handle.url}/api/runs/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pipeline: 'pipeline.mjs',
        ...(logLevel === undefined ? {} : { logLevel }),
      }),
    })
  }

  async function waitDone(runId: string): Promise<void> {
    await vi.waitFor(
      async () => {
        const response = await fetch(`${handle.url}/api/runs/${runId}`)
        const state = (await response.json()) as { state: string }
        expect(state.state).toBe('done')
      },
      { timeout: 5000 },
    )
  }

  /** Concatenated per-step log files of one run; `''` when the run wrote none. */
  async function stepLogs(runId: string): Promise<string> {
    const logsDir = join(dir, '.mt', 'runs', runId, 'logs')
    const files = await readdir(logsDir).catch(() => [] as string[])
    if (files.length === 0) return ''
    const parts = await Promise.all(files.map((file) => readFile(join(logsDir, file), 'utf8')))
    return parts.join('\n')
  }

  it('keeps every severity in the step log for logLevel=debug', async () => {
    const response = await postStart('debug')
    expect(response.status).toBe(200)
    const { runId } = (await response.json()) as { runId: string }
    await waitDone(runId)

    const content = await stepLogs(runId)
    expect(content).toContain('fixture debug line')
    expect(content).toContain('fixture info line')
    expect(content).toContain('fixture warn line')
    expect(content).toContain('fixture error line')
    // Explicit debug reaches the console without MT_DEBUG.
    expect(debugLines.some((line) => line.includes('fixture debug line'))).toBe(true)
  })

  it('drops info/warn/debug from the step log for logLevel=error', async () => {
    const response = await postStart('error')
    expect(response.status).toBe(200)
    const { runId } = (await response.json()) as { runId: string }
    await waitDone(runId)

    const content = await stepLogs(runId)
    expect(content).toContain('fixture error line')
    expect(content).not.toContain('fixture info line')
    expect(content).not.toContain('fixture warn line')
    expect(content).not.toContain('fixture debug line')
  })

  it('rejects an unknown level with 400 and does not start a run', async () => {
    const response = await postStart('verbose')
    expect(response.status).toBe(400)
    const body = (await response.json()) as { statusMessage?: string; message?: string }
    expect(body.statusMessage ?? body.message ?? '').toContain('logLevel must be one of')
  })
})
