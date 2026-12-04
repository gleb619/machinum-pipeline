import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Runner, defineProcess } from '@mt/core'
import type { Pipeline, TargetContext } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { parseRunArgs, runCommand } from '../../src/commands/run.js'

vi.mock('@mt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mt/core')>()
  return {
    ...actual,
    Runner: vi.fn(),
    definePipeline: vi.fn(),
    importPipelineModule: vi.fn(
      async (filePath: string) => (await import(filePath)) as Record<string, unknown>,
    ),
    nativeAddonHint: () => '',
    packageResolutionHint: () => '',
    registry: {
      resolveSource: vi.fn(),
      resolveTarget: vi.fn(),
      registerSource: vi.fn(),
      registerTarget: vi.fn(),
      registerBufferWriter: vi.fn(),
      aliasesOf: vi.fn(() => []),
      parse: vi.fn(),
      getSourceFactory: vi.fn(),
      getTargetFactory: vi.fn(),
    },
  }
})

describe('run command', () => {
  let testDir: string
  let originalCwd: string
  let mockStart: Mock

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-run-test-'))
    originalCwd = process.cwd()
    process.chdir(testDir)

    mockStart = vi.fn().mockResolvedValue({ runId: 'test-run-id' })
    vi.mocked(Runner).mockImplementation(
      () =>
        ({
          start: mockStart,
          getRunId: () => 'test-run-id',
        }) as unknown as Runner,
    )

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
    Reflect.deleteProperty(process.env, 'MT_ONLY_CHAPTERS')
    process.removeAllListeners('SIGINT')
  })

  it('fails if no pipeline file is provided', async () => {
    await expect(runCommand([])).rejects.toThrow('EXIT 1')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Usage: mt run'))
  })

  it('runs a valid pipeline', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default { id: "test-pipeline" }')

    vi.doMock(pipelinePath, () => ({
      default: { id: 'test-pipeline' },
    }))

    await runCommand(['pipeline.ts'])

    expect(mockStart).toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('Pipeline complete. Run ID: test-run-id'),
    )
  })

  it('passes --json to the Runner and emits JSONL CLI lines', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default { id: "test-pipeline" }')
    vi.doMock(pipelinePath, () => ({
      default: { id: 'test-pipeline' },
    }))

    await runCommand(['pipeline.ts', '--json'])

    const runnerOptions = vi.mocked(Runner).mock.calls.at(-1)?.[2]
    expect(runnerOptions).toMatchObject({ logFormat: 'json' })

    const outputLine = vi
      .mocked(console.log)
      .mock.calls.map((call) => call[0])
      .find(
        (line): line is string =>
          typeof line === 'string' && line.includes('Pipeline complete. Run ID: test-run-id'),
      )
    expect(outputLine).toBeDefined()
    expect(JSON.parse(outputLine as string)).toMatchObject({
      level: 'info',
      message: 'Pipeline complete. Run ID: test-run-id',
    })
  })

  it('writes the CLI log to .mt/runs/<runId>/run.log', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default { id: "test-pipeline" }')
    vi.doMock(pipelinePath, () => ({
      default: { id: 'test-pipeline' },
    }))

    await runCommand(['pipeline.ts'])

    const runLog = await vi.waitFor(() =>
      readFile(join(testDir, '.mt', 'runs', 'test-run-id', 'run.log'), 'utf-8'),
    )
    expect(runLog).toContain('Starting pipeline: test-pipeline')
    expect(runLog).toContain('Pipeline complete. Run ID: test-run-id')
    // One success banner only — no duplicate "completed successfully" line.
    expect(runLog.split('Pipeline complete. Run ID:')).toHaveLength(2)
    expect(runLog).not.toContain('Pipeline completed successfully')
    await expect(readFile(join(testDir, '.mt', 'runs', 'run.log'), 'utf-8')).rejects.toThrow()
  })

  it('loads global context from mt.json if present', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default { id: "test-pipeline" }')
    vi.doMock(pipelinePath, () => ({
      default: { id: 'test-pipeline' },
    }))

    const mtJsonPath = join(testDir, 'mt.json')
    await writeFile(
      mtJsonPath,
      JSON.stringify({
        project: { name: 'custom-project' },
        defaults: { concurrency: 10 },
      }),
    )

    await runCommand(['pipeline.ts'])

    expect(Runner).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'test-pipeline' }),
      expect.objectContaining({
        project: expect.objectContaining({ name: 'custom-project' }),
        defaults: expect.objectContaining({ concurrency: 10 }),
        settings: {},
      }),
      expect.anything(),
    )
  })

  it('passes settings from mt.json to global context', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default { id: "test-pipeline" }')
    vi.doMock(pipelinePath, () => ({
      default: { id: 'test-pipeline' },
    }))

    const mtJsonPath = join(testDir, 'mt.json')
    await writeFile(
      mtJsonPath,
      JSON.stringify({
        project: { name: 'custom-project' },
        settings: {
          'waypoint.jsonl.defaultFolder': './custom/jsonl',
          'tool.translator.model': 'gpt-4',
        },
      }),
    )

    await runCommand(['pipeline.ts'])

    expect(Runner).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        settings: {
          'waypoint.jsonl.defaultFolder': './custom/jsonl',
          'tool.translator.model': 'gpt-4',
        },
      }),
      expect.anything(),
    )
  })

  it('handles runner failure', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default { id: "test-pipeline" }')
    vi.doMock(pipelinePath, () => ({
      default: { id: 'test-pipeline' },
    }))

    mockStart.mockRejectedValue(new Error('Runner failed'))

    await expect(runCommand(['pipeline.ts'])).rejects.toThrow('EXIT 1')
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('Pipeline failed: Runner failed'),
    )
  })

  describe('process loading', () => {
    function plainPipeline(id: string): Pipeline {
      return {
        id,
        retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
        onError: 'fail-run',
        steps: [],
      }
    }

    function logText(): string {
      return vi
        .mocked(console.log)
        .mock.calls.flat()
        .map((line) => String(line))
        .join('\n')
    }

    async function mockModule(pipelinePath: string, exports: Record<string, unknown>) {
      await writeFile(pipelinePath, '// mocked')
      vi.doMock(pipelinePath, () => exports)
    }

    it('runs an explicit default process', async () => {
      const one = plainPipeline('one')
      const two = plainPipeline('two')
      const proc = defineProcess([one, two], { id: 'declared-process', mode: 'sync' })
      const pipelinePath = join(testDir, 'pipeline.ts')
      await mockModule(pipelinePath, { default: proc, one, two })

      await runCommand(['pipeline.ts'])

      const output = logText()
      expect(output).toContain('Starting process: declared-process (2 pipelines, mode: sync)')
      expect(output).toContain('Process complete: declared-process')
      expect(output).toContain('one -> ')
      expect(output).toContain('two -> ')

      // Every child gets its own source-derived id; all share one family prefix.
      const ids = [...output.matchAll(/([0-9a-f]{8}-\d{8}-[a-z]+-[a-z0-9]{4})/g)].map(
        (match) => match[1],
      )
      expect(new Set(ids).size).toBe(2)
      expect(new Set(ids.map((id) => id?.slice(0, 8))).size).toBe(1)
    })

    it('builds an implicit process from every exported pipeline when there is no default', async () => {
      const one = plainPipeline('one')
      const two = plainPipeline('two')
      const pipelinePath = join(testDir, 'pipeline.ts')
      await mockModule(pipelinePath, { alpha: one, beta: two, dup: one })

      await runCommand(['pipeline.ts'])

      const output = logText()
      expect(output).toContain('Starting process: pipeline-process (2 pipelines, mode: sync)')
      expect(output).toContain('Process complete: pipeline-process')
      expect(output).toContain('one -> ')
      expect(output).toContain('two -> ')
    })

    it('runs only the default pipeline even when other pipelines are exported', async () => {
      const primary = plainPipeline('primary')
      const other = plainPipeline('other')
      const pipelinePath = join(testDir, 'pipeline.ts')
      await mockModule(pipelinePath, { default: primary, alpha: other })

      await runCommand(['pipeline.ts'])

      const output = logText()
      expect(output).toContain('Starting pipeline: primary')
      expect(output).toContain('Pipeline complete')
      expect(output).not.toContain('Starting process')
      expect(output).not.toContain('Process complete')
      expect(mockStart).toHaveBeenCalledTimes(1)
    })

    it('--pipeline still selects exactly one export', async () => {
      const proc = defineProcess([plainPipeline('one')], { id: 'declared-process' })
      const typed = plainPipeline('typed')
      const pipelinePath = join(testDir, 'pipeline.ts')
      await mockModule(pipelinePath, { default: proc, typed })

      await runCommand(['pipeline.ts', '--pipeline', 'typed'])

      const output = logText()
      expect(output).toContain('Pipeline complete')
      expect(output).not.toContain('Process complete')
      expect(mockStart).toHaveBeenCalled()
    })

    it('runs the error hook and exits when a process pipeline fails', async () => {
      const failingTarget = {
        uri: 'mem://fail',
        open: async () => undefined,
        write: async () => {
          throw new Error('boom')
        },
        close: async () => undefined,
      }
      const failing: Pipeline = {
        id: 'failing',
        retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
        onError: 'fail-run',
        steps: [
          { type: 'tap', config: { fn: () => undefined } },
          { type: 'target', config: { uri: 'mem://fail', instance: failingTarget } },
        ],
      }
      const proc = defineProcess([failing], { id: 'broken-process' })
      const pipelinePath = join(testDir, 'pipeline.ts')
      await mockModule(pipelinePath, { default: proc })

      await expect(runCommand(['pipeline.ts'])).rejects.toThrow('EXIT 1')

      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Process failed: boom'))
    })
  })

  describe('lifecycle hooks (scripts.start / scripts.end)', () => {
    async function writeHook(id: string): Promise<string> {
      const scriptPath = join(testDir, `${id}.ts`)
      await writeFile(scriptPath, `export default { id: "${id}" }`)
      vi.doMock(scriptPath, () => ({ default: { id } }))
      return scriptPath
    }

    function recordRunOrder(order: string[]): void {
      vi.mocked(Runner).mockImplementation(
        (pipeline) =>
          ({
            start: vi.fn().mockImplementation(() => {
              order.push((pipeline as { id: string }).id)
              return Promise.resolve({ runId: 'test-run-id' })
            }),
            getRunId: () => 'test-run-id',
          }) as unknown as Runner,
      )
    }

    async function writeMainPipeline(): Promise<void> {
      const pipelinePath = join(testDir, 'pipeline.ts')
      await writeFile(pipelinePath, 'export default { id: "test-pipeline" }')
      vi.doMock(pipelinePath, () => ({
        default: { id: 'test-pipeline' },
      }))
    }

    it('runs start hook before and end hook after the main pipeline', async () => {
      await writeHook('start-hook')
      await writeHook('end-hook')
      await writeMainPipeline()
      await writeFile(
        join(testDir, 'mt.json'),
        JSON.stringify({
          project: { name: 'p' },
          scripts: { start: './start-hook.ts', end: './end-hook.ts' },
        }),
      )
      const order: string[] = []
      recordRunOrder(order)

      await runCommand(['pipeline.ts'])

      expect(order).toEqual(['start-hook', 'test-pipeline', 'end-hook'])
    })

    it('runs hooks by default export when --pipeline selects a named main export', async () => {
      await writeHook('start-hook')
      const pipelinePath = join(testDir, 'pipeline.ts')
      await writeFile(
        pipelinePath,
        'export default { id: "test-pipeline" }\nexport const translate = { id: "translate-pipeline" }',
      )
      vi.doMock(pipelinePath, () => ({
        default: { id: 'test-pipeline' },
        translate: { id: 'translate-pipeline' },
      }))
      await writeFile(
        join(testDir, 'mt.json'),
        JSON.stringify({
          project: { name: 'p' },
          scripts: { start: './start-hook.ts' },
        }),
      )
      const order: string[] = []
      recordRunOrder(order)

      await runCommand(['pipeline.ts', '--pipeline', 'translate'])

      expect(order).toEqual(['start-hook', 'translate-pipeline'])
    })

    it('skips hooks when scripts are not defined', async () => {
      await writeMainPipeline()
      await writeFile(join(testDir, 'mt.json'), JSON.stringify({ project: { name: 'p' } }))
      const order: string[] = []
      recordRunOrder(order)

      await runCommand(['pipeline.ts'])

      expect(order).toEqual(['test-pipeline'])
    })

    it('runs the end hook even when the main pipeline fails', async () => {
      await writeHook('end-hook')
      await writeMainPipeline()
      await writeFile(
        join(testDir, 'mt.json'),
        JSON.stringify({ project: { name: 'p' }, scripts: { end: './end-hook.ts' } }),
      )
      const order: string[] = []
      vi.mocked(Runner).mockImplementation(
        (pipeline) =>
          ({
            start: vi.fn().mockImplementation(() => {
              order.push((pipeline as { id: string }).id)
              return (pipeline as { id: string }).id === 'test-pipeline'
                ? Promise.reject(new Error('Runner failed'))
                : Promise.resolve({ runId: 'test-run-id' })
            }),
            getRunId: () => 'test-run-id',
          }) as unknown as Runner,
      )

      await expect(runCommand(['pipeline.ts'])).rejects.toThrow('EXIT 1')
      expect(order).toEqual(['test-pipeline', 'end-hook'])
    })

    it('runs the error hook when the main pipeline fails', async () => {
      await writeHook('error-hook')
      await writeMainPipeline()
      await writeFile(
        join(testDir, 'mt.json'),
        JSON.stringify({ project: { name: 'p' }, scripts: { error: './error-hook.ts' } }),
      )
      const order: string[] = []
      vi.mocked(Runner).mockImplementation(
        (pipeline) =>
          ({
            start: vi.fn().mockImplementation(() => {
              order.push((pipeline as { id: string }).id)
              return (pipeline as { id: string }).id === 'test-pipeline'
                ? Promise.reject(new Error('Runner failed'))
                : Promise.resolve({ runId: 'test-run-id' })
            }),
            getRunId: () => 'test-run-id',
          }) as unknown as Runner,
      )

      await expect(runCommand(['pipeline.ts'])).rejects.toThrow('EXIT 1')
      expect(order).toEqual(['test-pipeline', 'error-hook'])
    })

    it('runs the exit hook after the main pipeline completes', async () => {
      await writeHook('exit-hook')
      await writeMainPipeline()
      await writeFile(
        join(testDir, 'mt.json'),
        JSON.stringify({ project: { name: 'p' }, scripts: { exit: './exit-hook.ts' } }),
      )
      const order: string[] = []
      recordRunOrder(order)

      await runCommand(['pipeline.ts'])

      expect(order).toEqual(['test-pipeline', 'exit-hook'])
    })

    it('runs the stop hook when SIGINT pauses the pipeline', async () => {
      await writeHook('stop-hook')
      await writeMainPipeline()
      await writeFile(
        join(testDir, 'mt.json'),
        JSON.stringify({ project: { name: 'p' }, scripts: { stop: './stop-hook.ts' } }),
      )
      const order: string[] = []
      vi.mocked(Runner).mockImplementation(
        (pipeline) =>
          ({
            start: vi.fn().mockImplementation(() => {
              order.push((pipeline as { id: string }).id)
              return Promise.resolve({ runId: 'test-run-id' })
            }),
            pause: vi.fn().mockResolvedValue(undefined),
            getRunId: () => 'test-run-id',
          }) as unknown as Runner,
      )

      await runCommand(['pipeline.ts'])
      const sigintListeners = process.listeners('SIGINT')
      expect(sigintListeners.length).toBeGreaterThan(0)
      const sigintListener = sigintListeners[0]
      if (!sigintListener) throw new Error('SIGINT listener missing')
      await expect(sigintListener('SIGINT')).rejects.toThrow('EXIT 0')
      expect(order).toEqual(['test-pipeline', 'stop-hook'])

      const output = vi
        .mocked(console.log)
        .mock.calls.flat()
        .map((line) => String(line))
        .join('\n')
      expect(output).toContain('Pipeline paused. Run ID: test-run-id')
      expect(output).toContain('Resume with: mt resume test-run-id')

      process.removeAllListeners('SIGINT')
    })
  })
  describe('--only chapter selection', () => {
    const recordingPipeline = (id: string, seen: Array<string | undefined>): Pipeline => ({
      id,
      retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
      onError: 'fail-run',
      steps: [
        { type: 'tap', config: { fn: () => undefined } },
        {
          type: 'target',
          config: {
            uri: 'mem://record',
            instance: {
              uri: 'mem://record',
              open: async (ctx: TargetContext) => {
                seen.push(ctx.run.global.env.MT_ONLY_CHAPTERS)
              },
              write: async () => undefined,
              close: async () => undefined,
            },
          },
        },
      ],
    })

    it('parses and canonicalizes ranges, and rejects bad selections', () => {
      expect(parseRunArgs(['p.ts', '--only', '3,1-2,2']).only).toBe('1,2,3')
      expect(parseRunArgs(['p.ts', '--only=5-6']).only).toBe('5,6')
      expect(() => parseRunArgs(['p.ts', '--only'])).toThrow('--only requires')
      expect(() => parseRunArgs(['p.ts', '--only='])).toThrow('selects no chapters')
      for (const spec of ['0', '-1', '3.5', 'x', '4-2', '1e2', '0x10']) {
        expect(() => parseRunArgs(['p.ts', '--only', spec])).toThrow(/invalid chapter selection/)
      }
    })

    it('rejects --only with remote, worker, and tag routing', async () => {
      expect(() => parseRunArgs(['p.ts', '--remote', '--only', '1'])).toThrow(/remove --remote/)
      expect(() => parseRunArgs(['p.ts', '--on', 'w', '--only', '1'])).toThrow(/remove --on/)
      expect(() => parseRunArgs(['p.ts', '--tags', 'gpu', '--only', '1'])).toThrow(/remove --tags/)
      await expect(runCommand(['p.ts', '--remote', '--only', '1'])).rejects.toThrow(
        /--only applies to local runs only/,
      )
    })

    it('sets MT_ONLY_CHAPTERS before importing the pipeline and restores it', async () => {
      process.env.MT_ONLY_CHAPTERS = '9'
      let seenAtImport: string | undefined
      const pipelinePath = join(testDir, 'pipeline.ts')
      await writeFile(pipelinePath, '// mocked')
      vi.doMock(pipelinePath, () => {
        seenAtImport = process.env.MT_ONLY_CHAPTERS
        return { default: { id: 'test-pipeline' } }
      })

      await runCommand(['pipeline.ts', '--only', '2-3'])

      expect(seenAtImport).toBe('2,3')
      expect(process.env.MT_ONLY_CHAPTERS).toBe('9')
      expect(vi.mocked(Runner).mock.calls.at(-1)?.[1]?.env.MT_ONLY_CHAPTERS).toBe('2,3')
      const lines = vi.mocked(console.log).mock.calls.flat().map(String)
      expect(lines.filter((line) => line.includes('chapter selection: 2,3'))).toHaveLength(1)
    })

    it('exposes the selection to every pipeline in a process', async () => {
      const seen: Array<string | undefined> = []
      const pipelinePath = join(testDir, 'pipeline.ts')
      await writeFile(pipelinePath, '// mocked')
      vi.doMock(pipelinePath, () => ({
        default: defineProcess([recordingPipeline('one', seen), recordingPipeline('two', seen)], {
          id: 'only-process',
          mode: 'sync',
        }),
      }))

      await runCommand(['pipeline.ts', '--only', '1,2'])

      expect(seen).toEqual(['1,2', '1,2'])
      expect(process.env.MT_ONLY_CHAPTERS).toBeUndefined()
    })
  })
})
