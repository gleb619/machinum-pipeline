import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { itemOf, withItem } from '../../src/exchange.js'
import type {
  CheckpointNode,
  GlobalContext,
  Pipeline,
  RunStateData,
  Source,
  Target,
  Tool,
} from '../../src/types.js'

const fastRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function ctx(root: string): GlobalContext {
  return {
    project: { name: 'checkpoint-steps', root },
    defaults: { retry: fastRetry, onError: 'fail-run', concurrency: 1 },
    settings: {},
    env: {},
  }
}

const source: Source<string> = {
  uri: 'steps-source://in',
  lifestyle: 'long-lived',
  async *start() {
    yield { item: 'one', meta: {} }
  },
}

const sink: Target<unknown> = {
  uri: 'steps-target://out',
  async open() {},
  async write() {},
  async close() {},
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

function linearPipeline(): Pipeline {
  return {
    id: 'p-linear',
    retry: fastRetry,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: source.uri, instance: source } },
      {
        type: 'tool',
        config: { name: 'upper', tool: tool('upper', (item) => String(item).toUpperCase()) },
      },
      { type: 'target', config: { uri: sink.uri, instance: sink } },
    ],
  }
}

function threeToolPipeline(): Pipeline {
  return {
    id: 'p-three-tools',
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

/** Flat step nodes only — nested fork/batch nodes contain a `/`. */
function stepNodes(node: CheckpointNode): CheckpointNode[] {
  return (node.children ?? []).filter((child) => !child.stepId.includes('/'))
}

function kind(node: CheckpointNode): string {
  return node.stepId.split('-')[0] ?? ''
}

describe('checkpoint records one child per executed step', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-checkpoint-steps-'))
  })

  it('done run: source/tool/target each get a done node in execution order', async () => {
    const runner = new Runner(linearPipeline(), ctx(root))
    await runner.start()
    const state = await readState(root, runner.getRunId() as string)

    expect(state.state).toBe('done')
    expect(state.checkpoint.state).toBe('done')
    const nodes = stepNodes(state.checkpoint)
    expect(nodes.map((node) => [kind(node), node.state])).toEqual([
      ['source', 'done'],
      ['tool', 'done'],
      ['target', 'done'],
    ])
  })

  it('resuming a paused run closes the root checkpoint once it finishes', async () => {
    const first = new Runner(linearPipeline(), ctx(root), { debug: { stopAfterStep: 1 } })
    await first.start()
    const runId = first.getRunId() as string
    const paused = await readState(root, runId)
    expect(paused.state).toBe('paused')
    // A paused run must keep a non-done root so `resume()` still finds work to do.
    expect(paused.checkpoint.state).not.toBe('done')

    const second = new Runner(linearPipeline(), ctx(root))
    await second.resume(runId)
    const done = await readState(root, runId)
    expect(done.state).toBe('done')
    expect(done.checkpoint.state).toBe('done')
    expect(stepNodes(done.checkpoint).map((node) => node.state)).toEqual(['done', 'done', 'done'])
  })

  it('paused run: steps 1..N are done and later steps are absent', async () => {
    const runner = new Runner(threeToolPipeline(), ctx(root), {
      debug: { stopAfterStep: 2 },
    })
    await runner.start()
    const state = await readState(root, runner.getRunId() as string)

    expect(state.state).toBe('paused')
    expect(state.checkpoint.state).not.toBe('done')
    const nodes = stepNodes(state.checkpoint)
    // Steps 1 and 2 ran to completion; step 3 was never pulled, so it must not show up at all.
    expect(nodes).toHaveLength(2)
    expect(nodes.map((node) => node.state)).toEqual(['done', 'done'])
  })

  it('paused after a source: the source is done and the downstream target is absent', async () => {
    const runner = new Runner(linearPipeline(), ctx(root), {
      debug: { stopAfterStep: 1 },
    })
    await runner.start()
    const state = await readState(root, runner.getRunId() as string)

    expect(state.state).toBe('paused')
    expect(state.checkpoint.state).not.toBe('done')
    const nodes = stepNodes(state.checkpoint)
    expect(nodes.map((node) => [kind(node), node.state])).toEqual([['source', 'done']])
  })

  it('keeps the nested fork nodes and nests the child step nodes under them', async () => {
    const parent: Pipeline = {
      id: 'p-nested',
      retry: fastRetry,
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: source.uri, instance: source } },
        {
          type: 'fork',
          config: {
            name: 'child',
            pipeline: {
              id: 'child',
              retry: fastRetry,
              onError: 'fail-run',
              steps: [
                {
                  type: 'tool',
                  config: { name: 'upper', tool: tool('upper', (item) => String(item)) },
                },
              ],
            },
          },
        },
        { type: 'target', config: { uri: sink.uri, instance: sink } },
      ],
    }

    const runner = new Runner(parent, ctx(root))
    await runner.start()
    const state = await readState(root, runner.getRunId() as string)

    expect(state.checkpoint.state).toBe('done')
    const nested = (state.checkpoint.children ?? []).filter((node) =>
      node.stepId.includes('/fork-'),
    )
    expect(nested).toHaveLength(1)
    expect(nested[0]?.state).toBe('done')
    const childSteps = nested[0]?.children ?? []
    expect(childSteps).toHaveLength(1)
    expect(childSteps[0]?.stepId.startsWith('tool-')).toBe(true)
    expect(childSteps[0]?.state).toBe('done')
  })
})
