import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  runDir: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(files: Record<string, string>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-inspect-'))
  for (const [path, contents] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
  }
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, runDir: join(root, '.mt', 'runs', 'run-inspect'), handle }
}

function stateJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    runId: 'run-inspect',
    pipelineId: 'pipe-inspect',
    state: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:01:00.000Z',
    checkpoint: {
      stepId: 'source',
      state: 'done',
      children: [{ stepId: 'tool', state: 'failed', error: 'boom' }],
    },
    contextRef: '.mt/runs/run-inspect/context.json',
    ...overrides,
  })
}

describe('GET /api/runs/:id/inspect', () => {
  it('returns state, the last 20 log lines, dead letters and the run files', async () => {
    const log = `${Array.from({ length: 25 }, (_, index) => `line ${index + 1}`).join('\n')}\n\n`
    const deadLetters = [
      {
        timestamp: '2026-01-01T00:00:10.000Z',
        stepId: 'tool-a',
        error: { name: 'Error', message: 'bad envelope' },
        envelope: { id: 'ex-1', variables: [] },
      },
      // Malformed line: a crash can truncate the append-only queue.
      '{"timestamp": "2026-01-01T00:00:11.000Z", "step',
      {
        timestamp: '2026-01-01T00:00:12.000Z',
        stepId: 'tool-b',
        error: { name: 'RangeError', message: 'too far' },
      },
    ]
      .map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry)))
      .join('\n')

    const { runDir, handle } = await startProject({
      '.mt/runs/run-inspect/state.json': stateJson(),
      '.mt/runs/run-inspect/run.log': log,
      '.mt/runs/run-inspect/dead-letter.jsonl': deadLetters,
      '.mt/runs/run-inspect/extra.txt': 'kept\n',
    })

    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      runId: string
      pipelineId: string
      state: string
      startedAt: string
      updatedAt: string
      checkpoint: { stepId: string; state: string }
      logTail: string[]
      deadLetters: Array<{
        timestamp: string
        stepId: string
        error: { name: string; message: string }
      }>
      files: string[]
    }

    expect(body.runId).toBe('run-inspect')
    expect(body.pipelineId).toBe('pipe-inspect')
    expect(body.state).toBe('done')
    expect(body.startedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(body.updatedAt).toBe('2026-01-01T00:01:00.000Z')
    expect(body.checkpoint).toMatchObject({ stepId: 'source', state: 'done' })
    expect(body.logTail).toHaveLength(20)
    expect(body.logTail[0]).toBe('line 6')
    expect(body.logTail.at(-1)).toBe('line 25')
    expect(body.deadLetters).toEqual([
      {
        timestamp: '2026-01-01T00:00:10.000Z',
        stepId: 'tool-a',
        error: { name: 'Error', message: 'bad envelope' },
      },
      {
        timestamp: '2026-01-01T00:00:12.000Z',
        stepId: 'tool-b',
        error: { name: 'RangeError', message: 'too far' },
      },
    ])
    expect(body.files).toEqual(['dead-letter.jsonl', 'extra.txt', 'run.log', 'state.json'])
    expect(JSON.stringify(body)).not.toContain('ex-1')
    expect(runDir.endsWith('run-inspect')).toBe(true)
  })

  it('tolerates a run without log or dead letters and applies state fallbacks', async () => {
    const { handle } = await startProject({
      '.mt/runs/run-inspect/state.json': JSON.stringify({ state: 'running' }),
    })

    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      runId: string
      pipelineId: string
      startedAt: string
      updatedAt: string
      checkpoint: unknown
      logTail: string[]
      deadLetters: unknown[]
    }
    expect(body).toMatchObject({
      runId: 'run-inspect',
      pipelineId: 'unknown',
      checkpoint: null,
      logTail: [],
      deadLetters: [],
    })
    expect(body.startedAt).toBe(new Date(0).toISOString())
    expect(body.updatedAt).toBe(body.startedAt)
  })

  it('returns 404 when state.json is missing', async () => {
    const { handle } = await startProject({ '.mt/runs/run-inspect/run.log': 'orphan\n' })
    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    expect(response.status).toBe(404)
  })

  it('returns 400 for a path-like run id', async () => {
    const { handle } = await startProject({})
    const response = await fetch(`${handle.url}/api/runs/..%2Fescape/inspect`)
    expect(response.status).toBe(400)
  })
})
