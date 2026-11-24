import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { explainCommand } from '../../src/commands/explain.js'
import { type JsonExplanation, simplePipeline } from './explain-helpers.js'

vi.mock('@mt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mt/core')>()
  return {
    ...actual,
    importPipelineModule: vi.fn(
      async (filePath: string) => (await import(filePath)) as Record<string, unknown>,
    ),
  }
})

describe('explain command', () => {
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

  it('fails without a pipeline file', async () => {
    await expect(explainCommand([])).rejects.toThrow('EXIT 1')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Usage: mt explain'))
  })

  it('renders dataflow, events and log locations without creating .mt', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ default: simplePipeline() }))

    await explainCommand(['pipeline.ts'])

    const output = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(output).toContain('# mt explain — pipeline.ts')
    expect(output).toContain('Explain only')
    expect(output).toContain('source jsonl://./in.jsonl')
    expect(output).toContain('tool echo')
    expect(output).toContain('target md://./out')
    expect(output).toContain('state.json')
    expect(output).toContain('events.jsonl')
    expect(output).toContain('run.log')
    expect(output).toContain('logs/<stepId>.log')
    expect(output).toContain('dead-letter.jsonl')
    expect(output).toContain('tool-echo-<seq>')
    expect(output).toContain('source-source-<seq>')
    expect(output).toContain('target-target-<seq>')
    expect(output).toContain('downstream throw')
    expect(output).toContain('created lazily')
    await expect(access(join(testDir, '.mt'))).rejects.toThrow()
  })

  it('emits machine-readable JSON with effective tool policy', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ default: simplePipeline() }))

    await explainCommand(['pipeline.ts', '--json'])

    const output = String(vi.mocked(console.log).mock.calls[0]?.[0])
    const parsed = JSON.parse(output) as {
      runnable: { pipelines: Array<{ steps: Array<Record<string, unknown>> }> }
      runtime: { files: Record<string, string> }
    }
    const steps = parsed.runnable.pipelines[0]?.steps ?? []
    expect(steps).toHaveLength(3)
    expect(steps[1]).toMatchObject({
      type: 'tool',
      name: 'echo',
      cacheable: true,
      retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
      onError: 'fail-run',
      concurrency: 4,
    })
    expect(parsed.runtime.files['events.jsonl']).toContain('append-only')
  })

  it('selects a named export with --pipeline', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: simplePipeline('default-pipeline'),
      alt: simplePipeline('alt-pipeline'),
    }))

    await explainCommand(['pipeline.ts', '--pipeline', 'alt', '--json'])

    const output = String(vi.mocked(console.log).mock.calls[0]?.[0])
    const parsed = JSON.parse(output) as { runnable: { id: string } }
    expect(parsed.runnable.id).toBe('alt-pipeline')
  })

  it('rejects unknown options', async () => {
    await expect(explainCommand(['pipeline.ts', '--nope'])).rejects.toThrow('EXIT 1')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Unknown option: --nope'))
  })

  it('prints help for -h and --help without loading a pipeline', async () => {
    await explainCommand(['-h'])
    let output = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(output).toContain('Usage: mt explain')
    expect(output).toContain('No run id')

    vi.mocked(console.log).mockClear()
    await explainCommand(['--help'])
    output = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(output).toContain('Usage: mt explain')
  })

  it('rejects a missing --pipeline value and extra positional arguments', async () => {
    await expect(explainCommand(['pipeline.ts', '--pipeline'])).rejects.toThrow('EXIT 1')
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('--pipeline requires a named export'),
    )

    vi.mocked(console.error).mockClear()
    await expect(explainCommand(['one.ts', 'two.ts'])).rejects.toThrow('EXIT 1')
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('Unexpected argument: two.ts'),
    )
  })

  it('reports a missing named export', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ default: simplePipeline('default-pipeline') }))

    await expect(explainCommand(['pipeline.ts', '--pipeline', 'missing'])).rejects.toThrow('EXIT 1')
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("named export 'missing' not found"),
    )
  })

  it('reports fallback/default scope and the actually observed state machine', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ default: simplePipeline() }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(
      String(vi.mocked(console.log).mock.calls[0]?.[0]),
    ) as JsonExplanation & {
      defaultsNote: string
      runtime: { states: string[]; stateMachineNote: string; cacheDir: string }
    }
    expect(parsed.defaultsNote).toContain('Lowest-priority fallbacks')
    expect(parsed.runtime.states).not.toContain('checkpoint')
    expect(parsed.runtime.stateMachineNote).toContain('never enters it')
    expect(parsed.runtime.cacheDir).toBe('.mt/cache/<hash>.json')
  })

  it('warns instead of crashing for a legacy id-only pipeline', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ default: { id: 'legacy-only' } }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.runnable.pipelines[0]).toMatchObject({ id: 'legacy-only', stepCount: 0 })
    expect(parsed.warnings.join('\n')).toContain('no steps array')

    vi.mocked(console.log).mockClear()
    await explainCommand(['pipeline.ts'])
    const markdown = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(markdown).toContain('(no steps declared)')
  })
})
