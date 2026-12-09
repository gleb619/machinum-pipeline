import type { PathLike } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inspectCommand } from '../../src/commands/inspect.js'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    readFile: vi.fn(),
    readdir: vi.fn(),
  }
})

describe('inspectCommand', () => {
  const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => ({}) as never)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(readdir).mockRejectedValue({ code: 'ENOENT' })
  })

  it('should reject a non-numeric --events value', async () => {
    await inspectCommand(['test-run-123', '--events', 'many'])
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('--events requires a non-negative integer'),
    )
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('should error if no runId is provided', async () => {
    await inspectCommand([])
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Usage: mt inspect <runId>'))
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('should error if runId is not found', async () => {
    vi.mocked(readFile).mockRejectedValue({ code: 'ENOENT' })
    await inspectCommand(['missing-id'])
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Run "missing-id" not found'))
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('should display run info and checkpoint tree', async () => {
    const mockState = {
      runId: 'test-run-123',
      pipelineId: 'test-pipeline',
      state: 'done',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: {
        stepId: 'root',
        state: 'done',
        children: [
          { stepId: 'source-1', state: 'done' },
          {
            stepId: 'tool-1',
            state: 'in-progress',
            children: [{ stepId: 'fork-1', state: 'pending' }],
          },
        ],
      },
    }

    vi.mocked(readFile).mockImplementation(async (path) => {
      if ((path as PathLike | URL).toString().endsWith('state.json')) {
        return JSON.stringify(mockState)
      }
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['test-run-123'])

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Inspecting Run: test-run-123'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Pipeline:  test-pipeline'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('State:     DONE'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Checkpoint Tree:'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('✅ root'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('  ✅ source-1'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('  ⏳ tool-1'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('    ◻️ fork-1'))
  })

  it('should show the last log entries of the run log', async () => {
    const mockState = {
      runId: 'test-run-123',
      pipelineId: 'test-pipeline',
      state: 'done',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: { stepId: 'root', state: 'done' },
    }
    const logLines = Array.from({ length: 8 }, (_, index) => `log line ${index + 1}`)

    vi.mocked(readFile).mockImplementation(async (path) => {
      const filePath = (path as PathLike | URL).toString()
      if (filePath.endsWith('state.json')) {
        return JSON.stringify(mockState)
      }
      if (filePath.endsWith('run.log')) {
        return logLines.join('\n')
      }
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['test-run-123'])

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Last Log Entries:'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('log line 8'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('log line 4'))
    expect(consoleSpy).not.toHaveBeenCalledWith(expect.stringContaining('log line 3'))
  })

  it('should show the dead-letter count and the dropped entries', async () => {
    const mockState = {
      runId: 'test-run-123',
      pipelineId: 'test-pipeline',
      state: 'done',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: { stepId: 'root', state: 'done' },
    }
    const deadLetters = [
      {
        timestamp: '2026-04-30T10:01:00.000Z',
        envelope: {
          id: 'ex-1',
          variables: [
            {
              id: 'v1',
              name: 'chapterId',
              qualifier: '',
              value: 'ch-1',
              timestamp: '2026-04-30T10:01:00.000Z',
              ephemeral: false,
            },
          ],
        },
        error: { message: 'first failure', name: 'Error' },
        stepId: 'tool-1',
      },
      {
        timestamp: '2026-04-30T10:02:00.000Z',
        envelope: { id: 'ex-2', variables: [] },
        error: { message: 'second failure', name: 'TypeError' },
        stepId: 'tool-2',
      },
    ]
    // A truncated line (the queue is append-only) must not break the report.
    const content = `${deadLetters.map((entry) => JSON.stringify(entry)).join('\n')}\n{"broken":\n`

    vi.mocked(readFile).mockImplementation(async (path) => {
      const filePath = (path as PathLike | URL).toString()
      if (filePath.endsWith('state.json')) {
        return JSON.stringify(mockState)
      }
      if (filePath.endsWith('dead-letter.jsonl')) {
        return content
      }
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['test-run-123'])

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Dead letters: 2'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('tool-1'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('first failure'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('chapterId=ch-1'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('tool-2'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('second failure'))
  })

  it('should show events, step logs and failed steps for an engine run', async () => {
    const mockState = {
      runId: 'engine-run',
      pipelineId: 'test-pipeline',
      state: 'failed',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: {
        stepId: 'root',
        state: 'failed',
        error: 'run failed',
        children: [
          { stepId: 'tool-a', state: 'done' },
          { stepId: 'tool-b', state: 'failed', error: 'run failed' },
        ],
      },
    }
    const events = [
      { type: 'started', ts: '2026-04-30T10:00:00.000Z', runId: 'engine-run' },
      { type: 'step-done', ts: '2026-04-30T10:01:00.000Z', runId: 'engine-run', stepId: 'tool-a' },
      {
        type: 'failed',
        ts: '2026-04-30T10:02:00.000Z',
        runId: 'engine-run',
        stepId: 'tool-b',
        error: 'run failed',
      },
    ]

    vi.mocked(readdir).mockResolvedValue(['tool-a.log', 'tool-b.log'] as never)
    vi.mocked(readFile).mockImplementation(async (path) => {
      const filePath = (path as PathLike | URL).toString()
      if (filePath.endsWith('state.json')) return JSON.stringify(mockState)
      if (filePath.endsWith('events.jsonl')) {
        return events.map((event) => JSON.stringify(event)).join('\n')
      }
      if (filePath.endsWith('tool-a.log')) return 'a1\na2'
      if (filePath.endsWith('tool-b.log')) return 'b1\n2026 [ERROR] boom'
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['engine-run'])

    expect(consoleSpy).toHaveBeenCalledWith('Failed steps:')
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('❌ tool-b: 2026 [ERROR] boom'))
    expect(consoleSpy).toHaveBeenCalledWith('Events (last 3):')
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('step-done tool-a'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('failed tool-b - run failed'))
    expect(consoleSpy).toHaveBeenCalledWith('Step logs:')
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('tool-a.log:'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('a2'))
    expect(consoleSpy).not.toHaveBeenCalledWith(expect.stringContaining('Last Log Entries:'))

    const failedIndex = consoleSpy.mock.calls.findIndex(([line]) => line === 'Failed steps:')
    const treeIndex = consoleSpy.mock.calls.findIndex(([line]) => line === 'Checkpoint Tree:')
    expect(failedIndex).toBeGreaterThanOrEqual(0)
    expect(failedIndex).toBeLessThan(treeIndex)
  })

  it('should show filter step kept/dropped counters', async () => {
    const mockState = {
      runId: 'engine-run',
      pipelineId: 'test-pipeline',
      state: 'done',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: {
        stepId: 'root',
        state: 'done',
        children: [{ stepId: 'filter-1', state: 'done' }],
      },
    }
    const events = [
      { type: 'started', ts: '2026-04-30T10:00:00.000Z', runId: 'engine-run' },
      {
        type: 'step-done',
        ts: '2026-04-30T10:01:00.000Z',
        runId: 'engine-run',
        stepId: 'filter-1',
        stats: { filter: 'filter://keep-long', kept: 8, dropped: 2 },
      },
      { type: 'done', ts: '2026-04-30T10:02:00.000Z', runId: 'engine-run' },
    ]

    vi.mocked(readFile).mockImplementation(async (path) => {
      const filePath = (path as PathLike | URL).toString()
      if (filePath.endsWith('state.json')) return JSON.stringify(mockState)
      if (filePath.endsWith('events.jsonl')) {
        return events.map((entry) => JSON.stringify(entry)).join('\n')
      }
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['engine-run'])

    expect(consoleSpy).toHaveBeenCalledWith('Filter stats (1):')
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('filter://keep-long (filter-1): kept 8, dropped 2'),
    )
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('kept 8 dropped 2'))
  })

  it('should cap events and step logs with --events and --steps', async () => {
    const mockState = {
      runId: 'engine-run',
      pipelineId: 'test-pipeline',
      state: 'done',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: { stepId: 'root', state: 'done' },
    }
    const events = [
      { type: 'started', ts: 't1', runId: 'engine-run' },
      { type: 'step-done', ts: 't2', runId: 'engine-run', stepId: 'tool-a' },
      { type: 'done', ts: 't3', runId: 'engine-run' },
    ]

    vi.mocked(readdir).mockResolvedValue(['tool-a.log'] as never)
    vi.mocked(readFile).mockImplementation(async (path) => {
      const filePath = (path as PathLike | URL).toString()
      if (filePath.endsWith('state.json')) return JSON.stringify(mockState)
      if (filePath.endsWith('events.jsonl')) {
        return events.map((event) => JSON.stringify(event)).join('\n')
      }
      if (filePath.endsWith('tool-a.log')) return 'first step line\nlast step line'
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['engine-run', '--events', '1', '--steps', '1'])

    expect(consoleSpy).toHaveBeenCalledWith('Events (last 1):')
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('done'))
    expect(consoleSpy).not.toHaveBeenCalledWith(expect.stringContaining('step-done tool-a'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('last step line'))
    expect(consoleSpy).not.toHaveBeenCalledWith(expect.stringContaining('first step line'))
  })

  it('should show a failed step error even when --steps hides it from the log tail', async () => {
    const mockState = {
      runId: 'engine-run',
      pipelineId: 'test-pipeline',
      state: 'failed',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: {
        stepId: 'root',
        state: 'failed',
        children: [{ stepId: 'tool-b', state: 'failed' }],
      },
    }

    vi.mocked(readdir).mockResolvedValue(['tool-b.log'] as never)
    vi.mocked(readFile).mockImplementation(async (path) => {
      const filePath = (path as PathLike | URL).toString()
      if (filePath.endsWith('state.json')) return JSON.stringify(mockState)
      if (filePath.endsWith('tool-b.log')) return '2026 [ERROR] boom\nlast info line'
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['engine-run', '--steps', '1'])

    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('❌ tool-b: 2026 [ERROR] boom'))
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('last info line'))
    const errorCalls = consoleSpy.mock.calls.filter(([line]) =>
      String(line).includes('2026 [ERROR] boom'),
    )
    expect(errorCalls).toHaveLength(1)
  })

  it('should print no dead-letter section when the run has none', async () => {
    const mockState = {
      runId: 'test-run-123',
      pipelineId: 'test-pipeline',
      state: 'done',
      startedAt: '2026-04-30T10:00:00.000Z',
      updatedAt: '2026-04-30T10:05:00.000Z',
      checkpoint: { stepId: 'root', state: 'done' },
    }

    vi.mocked(readFile).mockImplementation(async (path) => {
      const filePath = (path as PathLike | URL).toString()
      if (filePath.endsWith('state.json')) {
        return JSON.stringify(mockState)
      }
      throw { code: 'ENOENT' }
    })

    await inspectCommand(['test-run-123'])

    expect(consoleSpy).not.toHaveBeenCalledWith(expect.stringContaining('Dead letters'))
  })
})
