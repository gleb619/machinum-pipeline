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

describe('explain command — branching', () => {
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

  it('warns when bare pipelines in one module share the derived id', async () => {
    const { definePipeline } = await import('@mt/core')
    const first = definePipeline()
    const second = definePipeline()
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ first, second }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const ids = parsed.runnable.pipelines.map((pipeline) => pipeline.id)
    expect(ids[0]).toBe(ids[1])
    expect(parsed.warnings.join('\n')).toContain(`share id '${ids[0]}'`)
    expect(parsed.warnings.join('\n')).toContain('explicit unique ids')
  })

  it('does not warn when the same pipeline object is reused in several steps', async () => {
    const { definePipeline } = await import('@mt/core')
    const shared = definePipeline({ id: 'reused-child' })
    const parent = {
      id: 'reuse-parent',
      retry,
      onError: 'fail-run',
      steps: [
        { type: 'subflow', config: { pipeline: shared } },
        { type: 'subflow', config: { pipeline: shared } },
      ],
    }
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({ default: parent }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.warnings.join('\n')).not.toContain('share id')
  })

  it('explains parallel fork branches recursively', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'forked',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'fork',
            config: {
              parallel: true,
              pipelines: [
                { id: 'branch-a', retry, onError: 'fail-run', steps: [toolStep('count')] },
                { id: 'branch-b', retry, onError: 'fail-run', steps: [toolStep('reorder')] },
              ],
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const output = String(vi.mocked(console.log).mock.calls[0]?.[0])
    const parsed = JSON.parse(output) as {
      runnable: {
        pipelines: Array<{
          steps: Array<{
            type: string
            cardinality?: string
            checkpointNode?: string
            parallel?: true
            parallelNote?: string
            nested?: Array<{ id: string }>
          }>
        }>
      }
    }
    const fork = parsed.runnable.pipelines[0]?.steps[1]
    expect(fork?.type).toBe('fork')
    expect(fork?.checkpointNode).toBe('fork-fork-<seq>/fork-<parent>/branch-<branch>')
    expect(fork?.cardinality).toContain('sum of 2 branch outputs')
    expect(fork?.nested?.map((p) => p.id)).toEqual(['branch-a', 'branch-b'])
    expect(fork?.parallel).toBe(true)
    expect(fork?.parallelNote).toBe('branches run in parallel')
  })

  it('explains a process in declaration order', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        kind: 'process',
        id: 'demo-process',
        mode: 'sync',
        pipelines: [simplePipeline('first'), simplePipeline('second')],
        parallel: () => {
          throw new Error('not used')
        },
        run: async () => {},
      },
    }))

    await explainCommand(['pipeline.ts'])

    const output = vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
    expect(output).toContain('process `demo-process` (2 pipelines, mode `sync`)')
    expect(output).toContain('1. `first`')
    expect(output).toContain('2. `second`')
  })

  it('uses the Runner fallback id for a sequential fork and explains its child', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'sequential-fork',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'fork',
            config: {
              pipeline: {
                id: 'fork-child',
                retry,
                onError: 'fail-run',
                steps: [toolStep('echo')],
              },
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const fork = parsed.runnable.pipelines[0]?.steps[1]
    expect(fork).toMatchObject({
      type: 'fork',
      stepIdName: 'fork',
      stepIdPattern: 'fork-fork-<seq>',
      eventStepId: 'fork-fork-<seq>',
      checkpointNode: 'fork-fork-<seq>/fork-<n>',
      cardinality: '1 → child output',
    })
    expect(fork?.nested?.[0]?.id).toBe('fork-child')
    expect(fork?.nested?.[0]?.steps[0]).toMatchObject({
      type: 'tool',
      stepIdPattern: 'tool-echo-<seq>',
      stepIdName: 'echo',
    })
  })

  it('keeps split step ids based on the step name, not the splitter name', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'splitter',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'split',
            config: {
              splitter: { name: 'paragraphSplitter', split: (item: unknown) => [item] },
              splitterType: '#paragraphs',
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const split = parsed.runnable.pipelines[0]?.steps[1]
    expect(split).toMatchObject({
      type: 'split',
      name: 'paragraphSplitter',
      splitterType: '#paragraphs',
      stepIdName: 'split',
      stepIdPattern: 'split-split-<seq>',
      cardinality: '1 → N (parent stream preserved)',
    })
    // A split without a child pipeline throws at run time, so it has no step-done event.
    expect(split?.eventStepId).toBeUndefined()
    expect(parsed.warnings.join('\n')).toContain('split step has no nested pipeline')
  })
})
