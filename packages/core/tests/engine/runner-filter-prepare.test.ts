import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ErrorPolicy } from '../../src/contexts.js'
import { Runner } from '../../src/engine/runner.js'
import { createExchange, itemOf } from '../../src/exchange.js'
import { defineFilter, resetFilterRegistry } from '../../src/filters.js'
import type { Envelope, GlobalContext, Pipeline, RunStateData } from '../../src/types.js'
import { registry } from '../../src/uri.js'

/**
 * Stateful filters: the `prepare` pre-pass runs lazily, once per run attempt, over the
 * stream segment this attempt can see. Its derived predicate is never checkpointed;
 * a resume (simulated here the same way as `runner-crash-resume.test.ts`) runs it again
 * over the post-checkpoint input.
 */

const sourceItems: Array<Envelope<unknown>> = []
const targetItems: Array<Envelope<unknown>> = []
/** Which source entry points ran, in order: `start` or `resume:<cursor>`. */
const sourceCalls: string[] = []
/** Every state.json payload the runner persisted. */
const persistedStates: RunStateData[] = []
let committed = 0

vi.mock('../../src/store.js', () => ({
  Store: class {
    ensureDir = vi.fn().mockResolvedValue(undefined)
    writeJson = vi.fn().mockImplementation(async (data: unknown, ...path: string[]) => {
      if (path[path.length - 1] === 'state.json') persistedStates.push(data as RunStateData)
    })
    readJson = vi.fn().mockImplementation(async () => {
      const last = persistedStates.at(-1)
      return last
        ? (JSON.parse(JSON.stringify(last)) as RunStateData)
        : { state: 'running', checkpoint: { stepId: 'root' } }
    })
    append = vi.fn().mockResolvedValue(undefined)
  },
}))

vi.mock('../../src/engine/cache.js', () => ({
  Cache: class {
    computeKey = vi.fn().mockReturnValue('key')
    has = vi.fn().mockResolvedValue(false)
    get = vi.fn().mockResolvedValue(undefined)
    set = vi.fn().mockResolvedValue(undefined)
  },
}))

registry.registerSource('prepare-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    sourceCalls.push('start')
    for (const env of sourceItems) yield env
  },
  async *resume(_ctx, cursor: unknown) {
    sourceCalls.push(`resume:${String(cursor)}`)
    const from = typeof cursor === 'number' ? cursor : 0
    for (const env of sourceItems.slice(from)) yield env
  },
}))

/** Append-style target: every write is durable immediately and exposed via checkpoint(). */
registry.registerTarget('prepare-target', (uri) => ({
  uri: uri.raw,
  async open() {
    committed = 0
  },
  async write(env: Envelope<unknown>) {
    targetItems.push(env)
    committed += 1
  },
  async close() {},
  async checkpoint() {
    return committed
  },
}))

/** Passes items through; parks on value 6 while `parkItem6` is set (the simulated crash). */
let parkItem6 = false
const gateTool = {
  name: 'prepare-gate',
  version: '1.0.0',
  description: 'passes items through; parks item 6 while crashing',
  invoke: async (env: Envelope<{ value: number }>) => {
    if ((itemOf(env) as { value: number }).value === 6 && parkItem6) await new Promise(() => {})
    return { item: itemOf(env), meta: env.meta }
  },
}

const globalContext: GlobalContext = {
  project: { name: 'test', root: '/tmp/test-filter-prepare' },
  defaults: {
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run' as const,
    concurrency: 1,
  },
  settings: { 'runner.persist.every': 2 },
  env: {},
}

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function seed(...values: unknown[]): void {
  sourceItems.length = 0
  for (const [index, value] of values.entries()) {
    sourceItems.push(createExchange(value, { id: `ex-${index + 1}`, meta: { index } }))
  }
}

function pipeline(filterUri: string, onError: ErrorPolicy = 'fail-run', id = 'filter-prepare') {
  return pipelineWithTool(filterUri, onError, id, false)
}

function pipelineWithTool(
  filterUri: string,
  onError: ErrorPolicy,
  id: string,
  withGate: boolean,
): Pipeline {
  return {
    id,
    retry: defaultRetry,
    onError,
    steps: [
      { type: 'source', config: { uri: 'prepare-src://in' } },
      {
        type: 'filter',
        config: { name: 'test', uri: filterUri, ref: { kind: 'pending', uri: filterUri } },
      },
      ...(withGate
        ? [
            {
              type: 'tool' as const,
              config: { name: 'prepare-gate', tool: gateTool, concurrency: '1' },
            },
          ]
        : []),
      { type: 'target', config: { uri: 'prepare-target://out' } },
    ],
  }
}

/** Fire-and-forget start, abandoned once 6 items reached the target. */
async function abandonAfterSix(): Promise<void> {
  void new Runner(
    pipelineWithTool('filter://stateful', 'fail-run', 'prepare-crash', true),
    globalContext,
  ).start()
  const deadline = Date.now() + 5000
  while (targetItems.length !== 6 || persistedStates.length < 3) {
    if (Date.now() > deadline) throw new Error('timed out waiting for the crash snapshot')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('runner stateful filter prepare', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetFilterRegistry()
    sourceItems.length = 0
    targetItems.length = 0
    sourceCalls.length = 0
    persistedStates.length = 0
    committed = 0
    parkItem6 = true
  })

  it('runs prepare exactly once per run segment and the predicate sees its state', async () => {
    const calls: unknown[][] = []
    defineFilter('stateful')
      .prepare(async (input) => {
        const seen: unknown[] = []
        for await (const env of input) seen.push(itemOf(env))
        calls.push(seen)
        const mean = seen.reduce<number>((sum, value) => sum + (value as number), 0) / seen.length
        return (ex) => {
          const i = itemOf(ex)
          return typeof i === 'number' && i > mean
        }
      })
      .register()
    seed(1, 2, 3, 4, 5)

    await new Runner(pipeline('filter://stateful'), globalContext).start()

    expect(calls).toEqual([[1, 2, 3, 4, 5]])
    expect(targetItems.map((env) => itemOf(env))).toEqual([4, 5])
  })

  it('buffers only what the hook pulls and replays it in order', async () => {
    const seen: unknown[] = []
    defineFilter('stateful')
      .prepare(async (input) => {
        for await (const env of input) {
          seen.push(itemOf(env))
          if (seen.length === 2) break
        }
        return () => true
      })
      .register()
    seed(1, 2, 3, 4, 5)

    await new Runner(pipeline('filter://stateful'), globalContext).start()

    expect(seen).toEqual([1, 2])
    expect(targetItems.map((env) => itemOf(env))).toEqual([1, 2, 3, 4, 5])
  })

  it('costs nothing when the hook ignores its input', async () => {
    defineFilter('stateful')
      .prepare(async () => (ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i > 2
      })
      .register()
    seed(1, 2, 3, 4, 5)

    await new Runner(pipeline('filter://stateful'), globalContext).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual([3, 4, 5])
  })

  it('re-runs prepare on resume over the resumed segment, never persisting its state', async () => {
    const calls: unknown[][] = []
    defineFilter('stateful')
      .prepare(async (input) => {
        const seen: unknown[] = []
        for await (const env of input) seen.push((itemOf(env) as { value: number }).value)
        calls.push(seen)
        return () => true
      })
      .register()
    sourceItems.length = 0
    for (const value of Array.from({ length: 10 }, (_, i) => i)) {
      sourceItems.push(createExchange({ value }, { id: `ex-${value}`, meta: { value } }))
    }

    await abandonAfterSix()

    const midRun = persistedStates.at(-1)
    expect(midRun?.state).toBe('running')
    expect(midRun?.checkpoint.cursor).toBe(6)
    expect(calls).toEqual([[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]])

    parkItem6 = false
    await new Runner(
      pipelineWithTool('filter://stateful', 'fail-run', 'prepare-crash', true),
      globalContext,
    ).resume('run-under-test')

    expect(sourceCalls).toEqual(['start', 'resume:6'])
    expect(calls).toEqual([
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      [6, 7, 8, 9],
    ])
    expect(targetItems.map((env) => (itemOf(env) as { value: number }).value)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ])
  })

  it.each(['fail-run', 'skip-item', 'dead-letter'] as const)(
    'fails the run when prepare throws, even under onError=%s',
    async (onError) => {
      defineFilter('stateful')
        .prepare(async () => {
          throw new Error('prepare exploded')
        })
        .register()
      seed(1, 2)

      await expect(
        new Runner(pipeline('filter://stateful', onError), globalContext).start(),
      ).rejects.toThrow('prepare exploded')
      expect(targetItems).toHaveLength(0)
    },
  )

  it('fails the run when prepare does not return a predicate', async () => {
    defineFilter('stateful')
      .prepare(async () => 'nope' as never)
      .register()
    seed(1)

    await expect(new Runner(pipeline('filter://stateful'), globalContext).start()).rejects.toThrow(
      /prepare\(\) must return a predicate function/,
    )
  })
})
