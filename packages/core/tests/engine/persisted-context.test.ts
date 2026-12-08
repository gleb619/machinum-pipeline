import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { createExchange } from '../../src/exchange.js'
import type { Envelope, GlobalContext, Pipeline, Tool } from '../../src/types.js'
import { registry } from '../../src/uri.js'

const SENTINEL = 'T602-SENTINEL-SECRET-DO-NOT-PERSIST'
const API_KEY = 'sk-live-0123456789abcdef'

registry.registerSource('persisted-context-source', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    yield createExchange('one', { id: 'ex-persisted-context' })
  },
}))

registry.registerTarget('persisted-context-target', (uri) => ({
  uri: uri.raw,
  async open() {},
  async write(_env: Envelope<unknown>) {},
  async close() {},
}))

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

let projectRoot: string

function context(env: Record<string, string> = {}): GlobalContext {
  return {
    project: { name: 'persisted-context', root: projectRoot },
    defaults: { retry: defaultRetry, onError: 'fail-run', concurrency: 1 },
    settings: {
      llm: { apiKey: API_KEY, model: 'gpt-test' },
      secrets: { envFile: '.env', token: SENTINEL },
      safe: 'kept',
    },
    env,
  }
}

function pipeline(tool?: Tool<unknown, unknown>): Pipeline {
  return {
    id: 'persisted-context',
    retry: defaultRetry,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'persisted-context-source://in' } },
      ...(tool ? [{ type: 'tool' as const, config: { name: tool.name, tool } }] : []),
      { type: 'target', config: { uri: 'persisted-context-target://out' } },
    ],
  }
}

async function runFiles(runId: string): Promise<Map<string, string>> {
  const runDir = join(projectRoot, '.mt', 'runs', runId)
  const files = new Map<string, string>()
  for (const relativePath of await readdir(runDir, { recursive: true })) {
    const path = join(runDir, relativePath)
    const content = await readFile(path, 'utf8').catch(() => undefined)
    if (content !== undefined) files.set(path, content)
  }
  return files
}

describe('persisted run context', () => {
  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'mt-persisted-context-'))
  })

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true })
  })

  it('never writes project env values under .mt/runs', async () => {
    const runner = new Runner(pipeline(), context({ MT_SENTINEL_SECRET: SENTINEL, API_KEY }))
    await runner.start()

    const files = await runFiles(runner.getRunId() as string)
    expect(files.size).toBeGreaterThan(0)
    for (const [path, content] of files) {
      expect(content, path).not.toContain(SENTINEL)
      expect(content, path).not.toContain(API_KEY)
    }
  })

  it('persists identity, checkpoint and redacted global context only', async () => {
    const runner = new Runner(
      pipeline(),
      context({ MT_ONLY_CHAPTERS: '1,2', MT_SENTINEL_SECRET: SENTINEL }),
    )
    const runContext = await runner.start()

    const raw = await readFile(
      join(projectRoot, '.mt', 'runs', runContext.runId, 'context.json'),
      'utf8',
    )
    const persisted = JSON.parse(raw) as Record<string, unknown>

    expect(persisted).toMatchObject({
      runId: runContext.runId,
      pipelineId: 'persisted-context',
      startedAt: runContext.startedAt,
      artifactsDir: runContext.artifactsDir,
      chapterSelection: '1,2',
      checkpoint: { stepId: 'root', depth: 0, path: ['root'] },
      global: {
        project: { name: 'persisted-context', root: projectRoot },
        defaults: { retry: defaultRetry, onError: 'fail-run', concurrency: 1 },
        settings: {
          llm: { apiKey: '***', model: 'gpt-test' },
          secrets: { envFile: '.env', token: '***' },
          safe: 'kept',
        },
      },
    })
    const global = persisted.global as Record<string, unknown>
    expect(global).not.toHaveProperty('env')
    expect(persisted).not.toHaveProperty('logger')
    expect(persisted).not.toHaveProperty('metrics')
  })

  it('resumes a failed run from the reduced context', async () => {
    let explode = true
    const flaky: Tool<unknown, unknown> = {
      name: 'persisted-context-flaky',
      version: '1.0.0',
      description: 'Throws on the first pass, echoes afterwards.',
      async invoke(env) {
        if (explode) throw new Error('flaky exploded')
        return env
      },
    }

    const runner = new Runner(pipeline(flaky), context({ MT_SENTINEL_SECRET: SENTINEL }))
    await expect(runner.start()).rejects.toThrow('flaky exploded')
    const runId = runner.getRunId() as string

    explode = false
    await new Runner(pipeline(flaky), context()).resume(runId)

    const state = JSON.parse(
      await readFile(join(projectRoot, '.mt', 'runs', runId, 'state.json'), 'utf8'),
    ) as { state: string }
    expect(state.state).toBe('done')
    const contextRaw = await readFile(
      join(projectRoot, '.mt', 'runs', runId, 'context.json'),
      'utf8',
    )
    expect(contextRaw).not.toContain(SENTINEL)
  })
})
