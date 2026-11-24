import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { explainCommand } from '../../src/commands/explain.js'
import { type JsonExplanation, retry, toolStep } from './explain-helpers.js'

vi.mock('@mt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mt/core')>()
  return {
    ...actual,
    importPipelineModule: vi.fn(
      async (filePath: string) => (await import(filePath)) as Record<string, unknown>,
    ),
  }
})

describe('explain command — runtime model', () => {
  let testDir: string
  let originalCwd: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-explain-test-'))
    originalCwd = process.cwd()
    process.chdir(testDir)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${code}`)
    })
  })

  afterEach(async () => {
    process.chdir(originalCwd)
    await rm(testDir, { recursive: true, force: true })
    vi.restoreAllMocks()
    vi.doUnmock(join(testDir, 'pipeline.ts'))
  })

  it('reports effective tool concurrency and ordered mapConcurrent in Markdown', async () => {
    await writeFile(join(testDir, 'mt.json'), JSON.stringify({ defaults: { concurrency: 6 } }))
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'concurrency',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          toolStep('default-limit'),
          toolStep('override-limit', 'override', { concurrency: '2' }),
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.runnable.pipelines[0]?.steps[1]?.concurrency).toBe(6)
    expect(parsed.runnable.pipelines[0]?.steps[2]?.concurrency).toBe(2)

    vi.mocked(console.log).mockClear()
    await explainCommand(['pipeline.ts'])
    const markdown = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(markdown).toContain('concurrency `6`')
    expect(markdown).toContain('concurrency `2`')
    expect(markdown).toContain('ordered `mapConcurrent`')
    expect(markdown).toContain('output order is preserved')
  })

  it('reports source/target instance metadata and touches no runtime hook or .mt state', async () => {
    await writeFile(
      join(testDir, 'mt.json'),
      JSON.stringify({
        scripts: {
          start: 'hooks/start.ts',
          end: 'hooks/end.ts',
          error: 'hooks/error.ts',
          stop: 'hooks/stop.ts',
          exit: 'hooks/exit.ts',
        },
      }),
    )
    const sourceStart = vi.fn(() => (async function* () {})())
    const sourceResume = vi.fn(() => (async function* () {})())
    const toolInvoke = vi.fn(async (ex: unknown) => ex)
    const targetOpen = vi.fn(async () => {})
    const targetWrite = vi.fn(async () => {})
    const targetClose = vi.fn(async () => {})
    const targetCheckpoint = vi.fn(async () => 0)

    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'instances',
        retry,
        onError: 'fail-run',
        steps: [
          {
            type: 'source',
            config: {
              uri: 'jsonl://./in.jsonl',
              instance: {
                uri: 'jsonl://./in.jsonl',
                lifestyle: 'resumable' as const,
                start: sourceStart,
                resume: sourceResume,
              },
            },
          },
          {
            type: 'tool',
            config: {
              name: 'echo',
              version: '1.2.3',
              description: 'Echo.',
              tool: {
                name: 'echo',
                version: '1.2.3',
                description: 'Echo.',
                invoke: toolInvoke,
              },
            },
          },
          {
            type: 'target',
            config: {
              uri: 'md://./out',
              instance: {
                uri: 'md://./out',
                open: targetOpen,
                write: targetWrite,
                close: targetClose,
                checkpoint: targetCheckpoint,
              },
            },
          },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.runnable.pipelines[0]?.steps[0]).toMatchObject({
      sourceLifestyle: 'resumable',
      sourceResumable: true,
    })
    expect(parsed.runnable.pipelines[0]?.steps[2]?.targetDurableCheckpoint).toBe(true)
    expect(parsed.runtime.hooks.start).toBe('hooks/start.ts')
    expect(sourceStart).not.toHaveBeenCalled()
    expect(sourceResume).not.toHaveBeenCalled()
    expect(toolInvoke).not.toHaveBeenCalled()
    expect(targetOpen).not.toHaveBeenCalled()
    expect(targetWrite).not.toHaveBeenCalled()
    expect(targetClose).not.toHaveBeenCalled()
    expect(targetCheckpoint).not.toHaveBeenCalled()
    await expect(access(join(testDir, '.mt'))).rejects.toThrow()
  })
})
