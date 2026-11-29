import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { itemOf, withItem } from '../../src/exchange.js'
import type {
  DebugSnapshot,
  GlobalContext,
  Pipeline,
  RunStateData,
  Source,
  Tool,
} from '../../src/types.js'

const fastRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function ctx(root: string): GlobalContext {
  return {
    project: { name: 'debug', root },
    defaults: { retry: fastRetry, onError: 'fail-run', concurrency: 1 },
    settings: {},
    env: {},
  }
}

/** Tool whose output item is derived from the incoming item; logs nothing. */
function tool(name: string, transform: (item: unknown) => unknown): Tool<unknown, unknown> {
  return {
    name,
    version: '1.0.0',
    description: name,
    async invoke(ex) {
      return withItem(ex, transform(itemOf(ex)))
    },
  }
}

/**
 * Three tool steps and no source/target: the engine feeds the first tool one empty envelope
 * (`emptyEnvelope`), so the engine step index equals the tool ordinal (1 → 2 → 3).
 */
function threeToolPipeline(): Pipeline {
  return {
    id: 'p-debug',
    retry: fastRetry,
    onError: 'fail-run',
    steps: [
      { type: 'tool', config: { tool: tool('first', () => 'a') } },
      { type: 'tool', config: { tool: tool('second', (item) => `${item}|b`) } },
      { type: 'tool', config: { tool: tool('third', (item) => `${item}|c`) } },
    ],
  }
}

async function readState(root: string, runId: string): Promise<RunStateData> {
  return JSON.parse(
    await readFile(join(root, '.mt', 'runs', runId, 'state.json'), 'utf-8'),
  ) as RunStateData
}

async function readDebug(root: string, runId: string): Promise<DebugSnapshot> {
  return JSON.parse(
    await readFile(join(root, '.mt', 'runs', runId, 'debug.json'), 'utf-8'),
  ) as DebugSnapshot
}

describe('Runner replay-to-step (debug.stopAfterStep)', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-debug-'))
  })

  it('pauses after the selected step and persists the exchange that left it', async () => {
    const runner = new Runner(threeToolPipeline(), ctx(root), { debug: { stopAfterStep: 2 } })
    await runner.start()
    const runId = runner.getRunId()
    expect(runId).toBeTruthy()

    const state = await readState(root, runId as string)
    expect(state.state).toBe('paused')

    const debug = await readDebug(root, runId as string)
    expect(debug.runId).toBe(runId)
    expect(debug.pipelineId).toBe('p-debug')
    expect(debug.stepIndex).toBe(2)
    // After the second tool — the third did not run.
    expect(debug.exchange.item).toBe('a|b')
    expect(typeof debug.exchange.id).toBe('string')
    expect(debug.exchange.meta).toEqual({})
    expect(Array.isArray(debug.exchange.variables)).toBe(true)
    expect(typeof debug.at).toBe('string')

    // The snapshot shows both sides of the step: what entered and what left it.
    expect(debug.step).toMatchObject({ name: 'second', index: 2, type: 'tool' })
    expect(typeof debug.step.stepId).toBe('string')
    expect(debug.after).toEqual(debug.exchange)
    expect(debug.before.item).toBe('a')
    expect(debug.after.item).toBe('a|b')
    expect(debug.before.id).toBe(debug.after.id)
    expect(debug.durationMs).toBeGreaterThanOrEqual(0)
  })

  /** A source that yields two fixed items; no target, so the engine appends a void target. */
  function sourcePipeline(): Pipeline {
    const source: Source<string> = {
      uri: 'debug-source://items',
      lifestyle: 'long-lived',
      async *start() {
        yield { item: 'one', meta: {} }
        yield { item: 'two', meta: {} }
      },
    }
    return {
      id: 'p-debug-source',
      retry: fastRetry,
      onError: 'fail-run',
      steps: [{ type: 'source', config: { uri: source.uri, instance: source } }],
    }
  }

  it('resumes a replay-paused run and finishes it', async () => {
    const first = new Runner(threeToolPipeline(), ctx(root), { debug: { stopAfterStep: 2 } })
    await first.start()
    const runId = first.getRunId() as string
    expect((await readState(root, runId)).state).toBe('paused')

    const resumed = new Runner(threeToolPipeline(), ctx(root))
    await resumed.resume(runId)

    expect((await readState(root, runId)).state).toBe('done')
  })

  it('pauses after a source step (no tool interceptor) and snapshots its first envelope', async () => {
    const runner = new Runner(sourcePipeline(), ctx(root), { debug: { stopAfterStep: 1 } })
    await runner.start()
    const runId = runner.getRunId() as string

    expect((await readState(root, runId)).state).toBe('paused')

    const debug = await readDebug(root, runId)
    expect(debug.pipelineId).toBe('p-debug-source')
    expect(debug.stepIndex).toBe(1)
    expect(debug.step).toMatchObject({ index: 1, type: 'source' })
    expect(debug.exchange).toEqual(debug.after)
    expect(debug.after.item).toBe('one')
    expect(debug.before).toEqual(debug.after)
    expect(debug.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('resumes a source-step replay and finishes it', async () => {
    const first = new Runner(sourcePipeline(), ctx(root), { debug: { stopAfterStep: 1 } })
    await first.start()
    const runId = first.getRunId() as string
    expect((await readState(root, runId)).state).toBe('paused')

    const resumed = new Runner(sourcePipeline(), ctx(root))
    await resumed.resume(runId)
    expect((await readState(root, runId)).state).toBe('done')
  })
})
