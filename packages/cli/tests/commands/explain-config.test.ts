import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { explainCommand } from '../../src/commands/explain.js'
import { type JsonExplanation, retry, simplePipeline, toolStep } from './explain-helpers.js'

vi.mock('@mt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mt/core')>()
  return {
    ...actual,
    importPipelineModule: vi.fn(
      async (filePath: string) => (await import(filePath)) as Record<string, unknown>,
    ),
  }
})

describe('explain command — configuration', () => {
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

  it('reports envDefaults and hides credential-looking values in Markdown and JSON', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        ...simplePipeline('env-defaults'),
        envDefaults: { MT_CHUNK_SIZE: '40', ACCESS_SECRET: 'super-secret-value' },
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.runnable.pipelines[0]?.envDefaults).toEqual({
      MT_CHUNK_SIZE: '40',
      ACCESS_SECRET: '***',
    })
    expect(JSON.stringify(parsed)).not.toContain('super-secret-value')

    vi.mocked(console.log).mockClear()
    await explainCommand(['pipeline.ts'])
    const markdown = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(markdown).toContain('MT_CHUNK_SIZE=40')
    expect(markdown).toContain('ACCESS_SECRET')
    expect(markdown).not.toContain('super-secret-value')
    expect(markdown).toContain('process.env or the mt.json env')
  })

  it('reports the declared mt.json LLM pick with the env override note', async () => {
    await writeFile(
      join(testDir, 'mt.json'),
      JSON.stringify({ settings: { 'llm.tool': 'ollama', 'llm.model': 'qwen-test' } }),
    )
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ default: simplePipeline() }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.llm).toMatchObject({ tool: 'ollama', model: 'qwen-test' })
    expect(parsed.llm?.note).toContain('MT_LLM_TOOL')

    vi.mocked(console.log).mockClear()
    await explainCommand(['pipeline.ts'])
    const markdown = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(markdown).toContain('LLM (mt.json)')
    expect(markdown).toContain('tool `ollama`')
    expect(markdown).toContain('MT_LLM_MODEL')
  })

  it('sends pipeline import-time stdout to stderr so --json stays parseable', async () => {
    const stderr: string[] = []
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk, encoding?, callback?) => {
      stderr.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString())
      const done = typeof encoding === 'function' ? encoding : callback
      done?.(null)
      return true
    })

    const pipelinePath = join(testDir, 'noisy.mjs')
    await writeFile(
      pipelinePath,
      `console.log('noise from pipeline import')\nprocess.stdout.write('direct noise\\n')\nexport default ${JSON.stringify(
        simplePipeline('noisy'),
      )}\n`,
    )

    await explainCommand(['noisy.mjs', '--json'])

    const json = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(json).not.toContain('noise from pipeline import')
    expect(() => JSON.parse(json)).not.toThrow()
    expect(stderr.join('')).toContain('noise from pipeline import')
    expect(stderr.join('')).toContain('direct noise')
  })

  it('expands URI aliases from mt.json', async () => {
    await writeFile(
      join(testDir, 'mt.json'),
      JSON.stringify({ project: { name: 'demo-project' }, uris: { en: 'md://./chapters/en' } }),
    )
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'aliases',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          { type: 'target', config: { uri: '@en' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const output = String(vi.mocked(console.log).mock.calls[0]?.[0])
    const parsed = JSON.parse(output) as {
      project: { name: string }
      runnable: { pipelines: Array<{ steps: Array<Record<string, unknown>> }> }
    }
    expect(parsed.project.name).toBe('demo-project')
    expect(parsed.runnable.pipelines[0]?.steps[1]).toMatchObject({
      uri: 'md://./chapters/en',
      alias: '@en',
    })
  })

  it('explains the implicit sync process when no default pipeline is exported', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      beta: simplePipeline('beta'),
      alpha: simplePipeline('alpha'),
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.runnable).toMatchObject({
      kind: 'process',
      id: 'pipeline-process',
      mode: 'sync',
      pipelineCount: 2,
    })
    expect(parsed.runnable.pipelines.map((pipeline) => pipeline.id)).toEqual(['alpha', 'beta'])
  })

  it('fills partial project retry defaults and merges step/pipeline onError overrides', async () => {
    await writeFile(
      join(testDir, 'mt.json'),
      JSON.stringify({
        defaults: { retry: { max: 7 }, onError: 'skip-item', concurrency: 2 },
      }),
    )
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'policy-merge',
        retry: { max: 5, backoffMs: 200, strategy: 'linear' as const },
        onError: 'dead-letter',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          toolStep('inherits'),
          toolStep('overrides', 'override description', {
            retry: { backoffMs: 50 },
            onError: 'skip-item',
          }),
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.defaults).toEqual({
      retry: { max: 7, backoffMs: 1000, strategy: 'exp' },
      onError: 'skip-item',
      concurrency: 2,
    })
    expect(parsed.runnable.pipelines[0]?.retry).toEqual({
      max: 5,
      backoffMs: 200,
      strategy: 'linear',
    })
    expect(parsed.runnable.pipelines[0]?.onError).toBe('dead-letter')
    const steps = parsed.runnable.pipelines[0]?.steps ?? []
    expect(steps[1]).toMatchObject({
      retry: { max: 5, backoffMs: 200, strategy: 'linear' },
      onError: 'dead-letter',
    })
    expect(steps[2]).toMatchObject({
      retry: { max: 5, backoffMs: 50, strategy: 'linear' },
      onError: 'skip-item',
    })
  })
})
