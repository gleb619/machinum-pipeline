import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { explainCommand } from '../../src/commands/explain.js'
import { type JsonExplanation, retry } from './explain-helpers.js'

vi.mock('@mt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mt/core')>()
  return {
    ...actual,
    importPipelineModule: vi.fn(
      async (filePath: string) => (await import(filePath)) as Record<string, unknown>,
    ),
  }
})

describe('explain command — filter steps', () => {
  let testDir: string
  let originalCwd: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-explain-filter-'))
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

  async function mockPipeline(steps: unknown[]): Promise<void> {
    const pipelinePath = join(testDir, 'pipeline.ts')
    await writeFile(pipelinePath, 'export default {}')
    vi.doMock(pipelinePath, () => ({
      default: { id: 'filter-pipeline', retry, onError: 'fail-run', steps },
    }))
  }

  function source() {
    return { type: 'source', config: { uri: 'jsonl://./in.jsonl' } }
  }

  function target() {
    return { type: 'target', config: { uri: 'md://./out' } }
  }

  it('shows the builtin filter description for a filter:// subflow step', async () => {
    const { nonEmpty } = await import('@mt/filters')
    await mockPipeline([
      source(),
      {
        type: 'filter',
        config: {
          name: 'non-empty',
          uri: 'filter://non-empty',
          ref: { kind: 'filter', filter: nonEmpty.filter, params: {} },
        },
      },
      target(),
    ])

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const filter = parsed.runnable.pipelines[0]?.steps[1]
    expect(filter?.type).toBe('filter')
    expect(filter?.description).toBe(
      "keep exchanges matching filter 'non-empty' — Keeps non-empty values (drops null, blank strings and empty arrays)",
    )
  })

  it('shows the callback name for an inline .filter() step', async () => {
    function keepEven(ex: { item: unknown }): boolean {
      return typeof ex.item === 'number' && ex.item % 2 === 0
    }
    await mockPipeline([
      source(),
      {
        type: 'filter',
        config: {
          name: 'inline:filter-pipeline#1',
          uri: 'inline:filter-pipeline#1',
          predicate: keepEven,
        },
      },
      target(),
    ])

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const filter = parsed.runnable.pipelines[0]?.steps[1]
    expect(filter?.description).toBe(
      'keep exchanges where inline predicate `keepEven` returns true (drops otherwise)',
    )
  })

  it('defers an unresolvable pending filter URI to step initialization', async () => {
    await mockPipeline([
      source(),
      {
        type: 'filter',
        config: {
          name: 'project-only',
          uri: 'filter://project-only',
          ref: { kind: 'pending', uri: 'filter://project-only' },
        },
      },
      target(),
    ])

    await explainCommand(['pipeline.ts', '--json'])

    const parsed = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as JsonExplanation
    const filter = parsed.runnable.pipelines[0]?.steps[1]
    expect(filter?.description).toBe(
      'keep exchanges matching filter `filter://project-only`; the filter URI resolves at step initialization (a project declaration may register it)',
    )
  })
})
