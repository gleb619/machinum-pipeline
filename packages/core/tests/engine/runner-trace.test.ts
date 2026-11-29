import { access, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { itemOf, withItem } from '../../src/exchange.js'
import type {
  GlobalContext,
  Pipeline,
  RunEvent,
  RunStepTrace,
  Source,
  Target,
  Tool,
} from '../../src/types.js'

const fastRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function ctx(root: string): GlobalContext {
  return {
    project: { name: 'trace', root },
    defaults: { retry: fastRetry, onError: 'fail-run', concurrency: 1 },
    settings: {},
    env: {},
  }
}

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

/** Three tool steps and no source/target: the engine feeds the first tool an empty envelope. */
function threeToolPipeline(): Pipeline {
  return {
    id: 'p-trace',
    retry: fastRetry,
    onError: 'fail-run',
    steps: [
      { type: 'tool', config: { tool: tool('first', () => 'a') } },
      { type: 'tool', config: { tool: tool('second', (item) => `${item}|b`) } },
      { type: 'tool', config: { tool: tool('third', (item) => `${item}|c`) } },
    ],
  }
}

function sourceAndFailingTool(): Pipeline {
  const source: Source<string> = {
    uri: 'trace-source://items',
    lifestyle: 'long-lived',
    async *start() {
      yield { item: 'one', meta: {} }
    },
  }
  const failing: Tool<unknown, unknown> = {
    name: 'failing',
    version: '1.0.0',
    description: 'always throws',
    async invoke() {
      throw new Error('boom')
    },
  }
  const sink: Target<unknown> = {
    uri: 'trace-target://out',
    async open() {},
    async write() {},
    async close() {},
  }
  return {
    id: 'p-trace-fail',
    retry: fastRetry,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: source.uri, instance: source } },
      { type: 'tool', config: { name: 'failing', tool: failing } },
      { type: 'target', config: { uri: sink.uri, instance: sink } },
    ],
  }
}

/** One source feeding one target; the two engine steps map to indices 1 and 2. */
function sourceAndTargetPipeline(): Pipeline {
  const source: Source<string> = {
    uri: 'trace-source://replay',
    lifestyle: 'long-lived',
    async *start() {
      yield { item: 'one', meta: {} }
      yield { item: 'two', meta: {} }
    },
  }
  const sink: Target<unknown> = {
    uri: 'trace-target://replay',
    async open() {},
    async write() {},
    async close() {},
  }
  return {
    id: 'p-trace-replay',
    retry: fastRetry,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: source.uri, instance: source } },
      { type: 'target', config: { uri: sink.uri, instance: sink } },
    ],
  }
}

async function readTraces(root: string, runId: string): Promise<RunStepTrace[]> {
  const content = await readFile(join(root, '.mt', 'runs', runId, 'steps.jsonl'), 'utf-8')
  return content
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as RunStepTrace)
}

async function readEvents(root: string, runId: string): Promise<RunEvent[]> {
  const content = await readFile(join(root, '.mt', 'runs', runId, 'events.jsonl'), 'utf-8')
  return content
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as RunEvent)
}

describe('Runner step trace (traceSteps)', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-trace-'))
  })

  it('writes one ordered line per executed step with timings and before/after', async () => {
    const runner = new Runner(threeToolPipeline(), ctx(root), { traceSteps: true })
    await runner.start()
    const runId = runner.getRunId() as string

    const traces = await readTraces(root, runId)
    expect(traces.map((entry) => [entry.index, entry.type, entry.state])).toEqual([
      [1, 'tool', 'done'],
      [2, 'tool', 'done'],
      [3, 'tool', 'done'],
    ])
    for (const entry of traces) {
      expect(Number.isInteger(entry.durationMs)).toBe(true)
      expect(entry.durationMs).toBeGreaterThanOrEqual(0)
      expect(new Date(entry.endedAt).getTime()).toBeGreaterThanOrEqual(
        new Date(entry.startedAt).getTime(),
      )
    }
    // Tool steps capture the real input/output pair, not the yielded envelope twice.
    expect(traces[1]?.before?.item).toBe('a')
    expect(traces[1]?.after?.item).toBe('a|b')
    expect(traces[1]?.before?.id).toBe(traces[1]?.after?.id)
  })

  it('records a failed line with the error message when a step throws', async () => {
    const runner = new Runner(sourceAndFailingTool(), ctx(root), { traceSteps: true })
    await expect(runner.start()).rejects.toThrow('boom')
    const runId = runner.getRunId() as string

    const traces = await readTraces(root, runId)
    const failed = traces.find((entry) => entry.type === 'tool')
    expect(failed).toMatchObject({ state: 'failed', error: 'boom' })
    expect(failed?.before?.item).toBe('one')
  })

  it('writes no steps.jsonl when traceSteps is off (core default)', async () => {
    const runner = new Runner(threeToolPipeline(), ctx(root))
    await runner.start()
    const runId = runner.getRunId() as string

    await expect(access(join(root, '.mt', 'runs', runId, 'steps.jsonl'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('traces the paused step of a replay-to-step and never the step after it', async () => {
    const runner = new Runner(sourceAndTargetPipeline(), ctx(root), {
      debug: { stopAfterStep: 1 },
      traceSteps: true,
    })
    await runner.start()
    const runId = runner.getRunId() as string

    const traces = await readTraces(root, runId)
    expect(traces.map((entry) => [entry.index, entry.type, entry.state])).toEqual([
      [1, 'source', 'done'],
    ])
    // The paused step keeps its real before/after pair, like a normal run.
    expect(traces[0]?.before?.item).toBe('one')
    expect(traces[0]?.after?.item).toBe('one')
    expect(traces[0]?.durationMs).toBeGreaterThanOrEqual(0)

    // The target after the pause point never runs: no trace, no step-done event.
    const events = await readEvents(root, runId)
    expect(events.map((event) => [event.type, event.stepId])).toEqual([
      ['started', undefined],
      ['step-done', traces[0]?.stepId],
      ['paused', undefined],
    ])
  })

  it('traces a paused tool step once and emits one step-done before paused', async () => {
    const runner = new Runner(threeToolPipeline(), ctx(root), {
      debug: { stopAfterStep: 2 },
      traceSteps: true,
    })
    await runner.start()
    const runId = runner.getRunId() as string

    const traces = await readTraces(root, runId)
    expect(traces.map((entry) => [entry.index, entry.state])).toEqual([
      [1, 'done'],
      [2, 'done'],
    ])
    expect(traces[1]?.before?.item).toBe('a')
    expect(traces[1]?.after?.item).toBe('a|b')

    const events = await readEvents(root, runId)
    expect(events.map((event) => [event.type, event.stepId])).toEqual([
      ['started', undefined],
      ['step-done', traces[0]?.stepId],
      ['step-done', traces[1]?.stepId],
      ['paused', undefined],
    ])
  })
})
