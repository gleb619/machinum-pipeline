import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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

describe('explain command — batch and subflow', () => {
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

  it('explains batch with a nested scope and zero-based group nodes', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'batch-scope',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'batch',
            config: {
              size: 2,
              pipeline: {
                id: 'scope-child',
                retry,
                onError: 'fail-run',
                steps: [toolStep('scope-tool')],
              },
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const batch = parsed.runnable.pipelines[0]?.steps[1]
    expect(batch).toMatchObject({
      type: 'batch',
      stepIdName: 'batch',
      stepIdPattern: 'batch-batch-<seq>',
      checkpointNode: 'batch-batch-<seq>/batch-<n>',
      cardinality: 'N → N (members patched)',
    })
    expect(batch?.description).toContain('batch subflow')
    expect(batch?.description).toContain('size=2')
    expect(batch?.nested?.[0]?.id).toBe('scope-child')
    expect(batch?.nested?.[0]?.steps[0]?.stepIdPattern).toBe('tool-scope-tool-<seq>')
  })

  it('explains a bare batch as deferring its size to MT_BATCH_SIZE', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'bare-batch',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'batch',
            config: {
              size: undefined,
              slide: false,
              pipeline: {
                id: 'bare-batch-child',
                retry,
                onError: 'fail-run',
                steps: [toolStep('scope-tool')],
              },
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const batch = parsed.runnable.pipelines[0]?.steps[1]
    expect(batch?.description).toContain(".subflow('batch://', pipe)")
    expect(batch?.description).toContain('MT_BATCH_SIZE')
    expect(batch?.description).not.toContain('size=1')
  })

  it('explains a subflow and its nested checkpoint node', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'subflow-parent',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'subflow',
            config: {
              pipeline: {
                id: 'inline-child',
                retry,
                onError: 'fail-run',
                steps: [toolStep('inline-tool')],
              },
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const subflow = parsed.runnable.pipelines[0]?.steps[1]
    expect(subflow).toMatchObject({
      type: 'subflow',
      stepIdName: 'subflow',
      stepIdPattern: 'subflow-subflow-<seq>',
      checkpointNode: 'subflow-subflow-<seq>/subflow',
    })
    expect(subflow?.nested?.[0]?.id).toBe('inline-child')
  })

  it('explains a self-contained subflow as drained while the parent stream continues', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'self-contained-subflow',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'subflow',
            config: {
              pipeline: {
                id: 'side-effect-child',
                retry,
                onError: 'fail-run',
                steps: [
                  { type: 'source', config: { uri: 'jsonl://./side.jsonl' } },
                  toolStep('side-effect-tool'),
                ],
              },
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const subflow = parsed.runnable.pipelines[0]?.steps[1]
    expect(subflow?.cardinality).toBe('N → N (nested side effects)')
    expect(subflow?.description).toContain('drained and discarded')
    expect(subflow?.description).toContain('parent stream continues unchanged')
  })

  it('describes a sliding batch subflow and reports overlapping emissions', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'nested-slide',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          {
            type: 'batch',
            config: {
              size: 2,
              slide: true,
              pipeline: {
                id: 'slide-child',
                retry,
                onError: 'fail-run',
                steps: [toolStep('slide-tool')],
              },
            },
          },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const batch = parsed.runnable.pipelines[0]?.steps[1]
    expect(batch?.description).toContain('batch://slide?size=2')
    expect(parsed.warnings).toEqual([])
    expect(batch?.cardinality).toContain('member emissions')
    expect(batch?.cardinality).toContain('windows repeat members')
  })

  it('describes sliding batch windows and the dropped remainder', async () => {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: {
        id: 'sliding-batch',
        retry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'jsonl://./in.jsonl' } },
          { type: 'batch', config: { size: 3, slide: true } },
          { type: 'target', config: { uri: 'md://./out' } },
        ],
      },
    }))

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    expect(parsed.runnable.pipelines[0]?.steps[1]).toMatchObject({
      type: 'batch',
      cardinality: 'N → N - size + 1 sliding windows (N >= size; remainder dropped)',
    })
    expect(parsed.runnable.pipelines[0]?.steps[1]?.description).toContain('sliding windows')
  })
})
