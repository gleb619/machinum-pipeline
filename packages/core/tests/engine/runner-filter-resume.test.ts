import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { createExchange, itemOf } from '../../src/exchange.js'
import { defineFilter, resetFilterRegistry } from '../../src/filters.js'
import type { Envelope, GlobalContext, Pipeline, RunStateData } from '../../src/types.js'
import { registry } from '../../src/uri.js'

/**
 * Resume contract with a stateless `filter` upstream (T329, T601).
 *
 * The persisted cursor counts SOURCE ITEMS, not target writes: a dropped item was fully
 * processed, so the cursor moves past it even though it produced no output. A filter that
 * drops therefore costs nothing on resume — the replay starts at the first item whose output
 * never reached the target, and no kept value is written twice. The exact position is asserted
 * here so a future resume change must update this test deliberately.
 */

const persistedStates: RunStateData[] = []
const sourceCalls: string[] = []
/** Values appended to the append-style target, in write order (survives resume). */
const appendWritten: number[] = []
/** Values stored by the id-keyed target (survives resume). */
const keyed = new Map<string, number>()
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

const items = Array.from({ length: 10 }, (_, value) => value)

registry.registerSource('filter-resume-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    sourceCalls.push('start')
    for (const value of items) yield createExchange({ value }, { id: `ex-${value}` })
  },
  async *resume(_ctx, cursor: unknown) {
    sourceCalls.push(`resume:${String(cursor)}`)
    const from = typeof cursor === 'number' ? cursor : 0
    for (const value of items.slice(from)) yield createExchange({ value }, { id: `ex-${value}` })
  },
}))

/** Append-style target: durable on every write, exposes the count via checkpoint(). */
registry.registerTarget('filter-resume-append', (uri) => ({
  uri: uri.raw,
  async open() {
    committed = 0
  },
  async write(env: Envelope<unknown>) {
    appendWritten.push((itemOf(env) as { value: number }).value)
    committed += 1
  },
  async close() {},
  async checkpoint() {
    return committed
  },
}))

/** Id-keyed target: stores one entry per exchange id, so a replayed id overwrites. */
registry.registerTarget('filter-resume-keyed', (uri) => ({
  uri: uri.raw,
  async open() {
    committed = 0
  },
  async write(env: Envelope<unknown>) {
    keyed.set(env.id, (itemOf(env) as { value: number }).value)
    committed += 1
  },
  async close() {},
  async checkpoint() {
    return committed
  },
}))

/** Passes items through; parks item value 7 while `parkValue7` is set (the killed process). */
let parkValue7 = true
const gateTool = {
  name: 'filter-resume-gate',
  version: '1.0.0',
  description: 'passes items through; parks value 7 while crashing',
  invoke: async (env: Envelope<{ value: number }>) => {
    if ((itemOf(env) as { value: number }).value === 7 && parkValue7) await new Promise(() => {})
    return env
  },
}

const globalContext: GlobalContext = {
  project: { name: 'test', root: '/tmp/test-filter-resume' },
  defaults: {
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run' as const,
    concurrency: 1,
  },
  // Persist on every target write so the 3rd write's cursor is on disk before the crash.
  settings: { 'runner.persist.every': 1 },
  env: {},
}

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function pipeline(targetScheme: string): Pipeline {
  return {
    id: 'filter-resume',
    retry: defaultRetry,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'filter-resume-src://in' } },
      {
        type: 'filter',
        config: {
          name: 'odd',
          uri: 'filter://odd',
          ref: { kind: 'pending', uri: 'filter://odd' },
        },
      },
      { type: 'tool', config: { name: 'filter-resume-gate', tool: gateTool, concurrency: '1' } },
      { type: 'target', config: { uri: `${targetScheme}://out` } },
    ],
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/**
 * Abandon a run once three kept values (1, 3, 5) were written; the tool then parks on 7.
 * The filter keeps only odd values, so the cursor has passed source items 0..5 — value 5's
 * write completed it, and 0, 2 and 4 were dropped.
 */
async function abandonAfterThreeWrites(targetScheme: string): Promise<void> {
  void new Runner(pipeline(targetScheme), globalContext).start()
  await waitFor(() => committed === 3 && persistedStates.at(-1)?.checkpoint.cursor === 6)
}

describe('runner filter resume', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetFilterRegistry()
    defineFilter('odd')
      .when((ex) => (itemOf(ex) as { value: number }).value % 2 === 1)
      .register()
    persistedStates.length = 0
    sourceCalls.length = 0
    appendWritten.length = 0
    keyed.clear()
    committed = 0
    parkValue7 = true
  })

  it('append target: resume starts at the first item whose output never reached it', async () => {
    await abandonAfterThreeWrites('filter-resume-append')

    const midRun = persistedStates.at(-1)
    expect(midRun?.state).toBe('running')
    // Three writes completed source items 0..5; value 7 never reached the target.
    expect(midRun?.checkpoint.cursor).toBe(6)

    parkValue7 = false
    await new Runner(pipeline('filter-resume-append'), globalContext).resume('run-under-test')

    expect(sourceCalls).toEqual(['start', 'resume:6'])
    // The replay re-judges 6 (dropped again) and writes only the missing values.
    expect(appendWritten).toEqual([1, 3, 5, 7, 9])
  })

  it('id-keyed target: the replayed tail produces no duplicates', async () => {
    await abandonAfterThreeWrites('filter-resume-keyed')

    parkValue7 = false
    await new Runner(pipeline('filter-resume-keyed'), globalContext).resume('run-under-test')

    expect(sourceCalls).toEqual(['start', 'resume:6'])
    expect([...keyed.keys()]).toEqual(['ex-1', 'ex-3', 'ex-5', 'ex-7', 'ex-9'])
    expect([...keyed.values()]).toEqual([1, 3, 5, 7, 9])
  })

  it('re-runs the filter over the replayed tail only, not the whole source', async () => {
    const judged: unknown[] = []
    resetFilterRegistry()
    defineFilter('capture')
      .when((ex) => {
        judged.push((itemOf(ex) as { value: number }).value)
        return (itemOf(ex) as { value: number }).value % 2 === 1
      })
      .register()
    const original = pipeline('filter-resume-append')
    const capturePipeline: Pipeline = {
      ...original,
      steps: original.steps.map((step) =>
        step.type === 'filter'
          ? { ...step, config: { ...step.config, name: 'capture', uri: 'filter://capture' } }
          : step,
      ),
    }

    void new Runner(capturePipeline, globalContext).start()
    await waitFor(() => committed === 3 && persistedStates.at(-1)?.checkpoint.cursor === 6)

    parkValue7 = false
    await new Runner(capturePipeline, globalContext).resume('run-under-test')

    // First attempt judged source 0..7 (7 itself parks in the tool after the filter); the
    // resume judged 6..9 only — never the already-accounted prefix 0..5.
    expect(judged).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 6, 7, 8, 9])
  })
})
