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

  it('surfaces filter step kept/dropped counters from events.jsonl', async () => {
    const events = [
      {
        type: 'step-done',
        ts: '2026-01-01T00:00:01.000Z',
        runId: 'run-inspect',
        stepId: 'filter-1',
        stats: { filter: 'filter://keep-long', kept: 8, dropped: 2 },
      },
      // A non-filter step-done carries no stats and must be ignored.
      { type: 'step-done', ts: '2026-01-01T00:00:02.000Z', runId: 'run-inspect', stepId: 'tool-1' },
    ]
    const { handle } = await startProject({
      '.mt/runs/run-inspect/state.json': stateJson(),
      '.mt/runs/run-inspect/events.jsonl': events.map((entry) => JSON.stringify(entry)).join('\n'),
    })

    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      filterStats: Array<{ stepId: string; filter: string; kept: number; dropped: number }>
    }
    expect(body.filterStats).toEqual([
      { stepId: 'filter-1', filter: 'filter://keep-long', kept: 8, dropped: 2 },
    ])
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
      pipelineFile?: string
      startedAt: string
      updatedAt: string
      checkpoint: unknown
      logTail: string[]
      logFiles: Array<{ name: string; lines: number; bytes: number }>
      deadLetters: unknown[]
    }
    expect(body).toMatchObject({
      runId: 'run-inspect',
      pipelineId: 'unknown',
      checkpoint: null,
      logTail: [],
      logFiles: [],
      deadLetters: [],
    })
    expect(body.pipelineFile).toBeUndefined()
    expect(body.startedAt).toBe(new Date(0).toISOString())
    expect(body.updatedAt).toBe(body.startedAt)
  })

  it('merges per-step logs when run.log is missing and surfaces pipelineFile', async () => {
    const { handle } = await startProject({
      '.mt/runs/run-inspect/state.json': stateJson({ pipelineFile: 'pipelines/pipe01.ts' }),
      '.mt/runs/run-inspect/logs/tool-word-counter-3.log': 'first\nsecond\n',
      '.mt/runs/run-inspect/logs/source-chapter-1.log': 'hello\n',
    })

    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      pipelineFile?: string
      logTail: string[]
      logFiles: Array<{ name: string; lines: number; bytes: number }>
    }

    expect(body.pipelineFile).toBe('pipelines/pipe01.ts')
    expect(body.logTail).toEqual([
      'source-chapter-1.log: hello',
      'tool-word-counter-3.log: first',
      'tool-word-counter-3.log: second',
    ])
    expect(body.logFiles).toEqual([
      { name: 'source-chapter-1.log', lines: 1, bytes: 6, content: 'hello\n' },
      { name: 'tool-word-counter-3.log', lines: 2, bytes: 13, content: 'first\nsecond\n' },
    ])
  })

  it('surfaces pipelineName and parses steps.jsonl, skipping malformed lines', async () => {
    const trace = [
      {
        stepId: 'source-chapter-1',
        name: 'chapter',
        index: 1,
        type: 'source',
        state: 'done',
        startedAt: '2026-01-01T00:00:00.000Z',
        endedAt: '2026-01-01T00:00:00.010Z',
        durationMs: 10,
        before: { id: 'ex-1', item: 'a', meta: {}, variables: [] },
        after: { id: 'ex-1', item: 'a', meta: {}, variables: [] },
      },
      {
        stepId: 'tool-word-counter-2',
        name: 'word-counter',
        index: 2,
        type: 'tool',
        state: 'failed',
        startedAt: '2026-01-01T00:00:00.010Z',
        endedAt: '2026-01-01T00:00:00.020Z',
        durationMs: 10,
        error: 'boom',
      },
    ]
    const { handle } = await startProject({
      '.mt/runs/run-inspect/state.json': stateJson({ pipelineName: 'chapter-chain' }),
      '.mt/runs/run-inspect/steps.jsonl': `${trace
        .map((entry) => JSON.stringify(entry))
        .join('\n')}\n{"stepId":"broken","index":`,
    })

    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      pipelineName?: string
      trace: Array<{ stepId: string; state: string; index: number; error?: string }>
    }
    expect(body.pipelineName).toBe('chapter-chain')
    expect(body.trace.map((entry) => [entry.stepId, entry.index, entry.state])).toEqual([
      ['source-chapter-1', 1, 'done'],
      ['tool-word-counter-2', 2, 'failed'],
    ])
    expect(body.trace[1]?.error).toBe('boom')
  })

  it('caps inline log content at 1 MB across files and marks the truncated file', async () => {
    const big = 'x'.repeat(700 * 1024)
    const { handle } = await startProject({
      '.mt/runs/run-inspect/state.json': stateJson(),
      '.mt/runs/run-inspect/logs/a.log': big,
      '.mt/runs/run-inspect/logs/b.log': big,
    })

    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      logFiles: Array<{ name: string; content: string; truncated?: boolean }>
    }
    expect(body.logFiles[0]?.name).toBe('a.log')
    expect(body.logFiles[0]?.truncated).toBeUndefined()
    expect(body.logFiles[0]?.content).toBe(big)
    expect(body.logFiles[1]?.truncated).toBe(true)
    expect(body.logFiles[1]?.content).toContain('[truncated: showing')
    expect(body.logFiles[1]?.content.length).toBeLessThan(big.length)
  })

  it('caps the merged tail at 20 lines across step logs', async () => {
    const lines = (prefix: string) =>
      `${Array.from({ length: 15 }, (_, index) => `${prefix} ${index + 1}`).join('\n')}\n`
    const { handle } = await startProject({
      '.mt/runs/run-inspect/state.json': stateJson(),
      '.mt/runs/run-inspect/logs/a.log': lines('a'),
      '.mt/runs/run-inspect/logs/b.log': lines('b'),
    })

    const response = await fetch(`${handle.url}/api/runs/run-inspect/inspect`)
    const body = (await response.json()) as { logTail: string[] }
    expect(body.logTail).toHaveLength(20)
    // run.log is absent; step logs concatenate in name order, so the tail is a.log's last 5
    // lines followed by all 15 of b.log's.
    expect(body.logTail[0]).toBe('a.log: a 11')
    expect(body.logTail[5]).toBe('b.log: b 1')
    expect(body.logTail.at(-1)).toBe('b.log: b 15')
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
