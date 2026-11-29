import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ErrorPolicy } from '../../src/contexts.js'
import { Runner } from '../../src/engine/runner.js'
import { itemOf, toExchange } from '../../src/exchange.js'
import { defineFilter, resetFilterRegistry } from '../../src/filters.js'
import type { Envelope, GlobalContext, Pipeline, RunEvent } from '../../src/types.js'
import { registry } from '../../src/uri.js'

/**
 * Filter observability (T326): per-attempt `kept`/`dropped` counters, one INFO summary line per
 * filter step when its stream drains, per-item DEBUG drop lines, and the same counters on the
 * filter step's `step-done` event (the durable `events.jsonl` run report).
 *
 * Counters are deliberately not persisted: every attempt starts from zero, so a resume reports
 * its own window, matching the filter contract.
 */

const appended: Array<{ line: string; parts: string[] }> = []
const sourceItems: Array<Envelope<unknown>> = []
const targetItems: Array<Envelope<unknown>> = []

vi.mock('../../src/store.js', () => ({
  Store: class {
    ensureDir = vi.fn().mockResolvedValue(undefined)
    writeJson = vi.fn().mockResolvedValue(undefined)
    readJson = vi.fn().mockResolvedValue({ state: 'done', checkpoint: { stepId: 'root' } })
    append = vi.fn().mockImplementation(async (line: string, ...parts: string[]) => {
      appended.push({ line, parts })
    })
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

registry.registerSource('obs-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (const env of sourceItems) yield env
  },
  async *resume() {
    for (const env of sourceItems) yield env
  },
}))

registry.registerTarget('obs-target', (uri) => ({
  uri: uri.raw,
  async open() {
    targetItems.length = 0
  },
  async write(env: Envelope<unknown>) {
    targetItems.push(env)
  },
  async close() {},
}))

const globalContext: GlobalContext = {
  project: { name: 'test', root: '/tmp/test-filter-observability' },
  defaults: {
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run' as const,
    concurrency: 1,
  },
  settings: {},
  env: {},
}

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

/** Config of one named filter step, resolved at step initialization like the DSL builds it. */
function namedFilter(uri: string): Record<string, unknown> {
  return { name: 'test', uri, ref: { kind: 'pending', uri } }
}

/** A plain single-item envelope. */
function plain(id: string, item: unknown): Envelope<unknown> {
  return toExchange({ id, item, meta: {}, variables: [] })
}

/** A batch package: `item` and `items` are the same array, as `toBatchEnvelope` builds it. */
function batch(id: string, items: unknown[]): Envelope<unknown> {
  return toExchange({ id, item: items, items, meta: {}, variables: [] })
}

function seed(...envelopes: Envelope<unknown>[]): void {
  sourceItems.length = 0
  sourceItems.push(...envelopes)
}

function pipeline(
  filters: readonly Record<string, unknown>[],
  onError: ErrorPolicy = 'fail-run',
  id = 'filter-obs',
): Pipeline {
  return {
    id,
    retry: defaultRetry,
    onError,
    steps: [
      { type: 'source', config: { uri: 'obs-src://in' } },
      ...filters.map((config) => ({ type: 'filter' as const, config })),
      { type: 'target', config: { uri: 'obs-target://out' } },
    ],
  }
}

/** INFO summary lines written to a step's log file. */
function summaryLines(): string[] {
  return appended
    .filter((entry) => entry.parts.includes('logs') && entry.line.includes("[INFO] filter '"))
    .map((entry) => entry.line)
}

/** Every line appended to the run's `events.jsonl`. */
function eventsJsonl(): RunEvent[] {
  return appended
    .filter((entry) => entry.parts.at(-1) === 'events.jsonl')
    .map((entry) => JSON.parse(entry.line) as RunEvent)
}

/** Drop lines (DEBUG) only — the INFO summary also contains the word "dropped". */
function dropLines(): string[] {
  return appended
    .filter((entry) => entry.line.includes('[DEBUG]') && entry.line.includes(' dropped '))
    .map((entry) => entry.line)
}

describe('runner filter observability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetFilterRegistry()
    sourceItems.length = 0
    targetItems.length = 0
    appended.length = 0
  })

  it('counts kept/dropped per filter step and logs one INFO summary at drain', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    seed(plain('ex-1', 1), plain('ex-2', 2), plain('ex-3', 3), plain('ex-4', 4), plain('ex-5', 5))

    await new Runner(pipeline([namedFilter('filter://odd')]), globalContext).start()

    await vi.waitFor(() => {
      expect(summaryLines()).toHaveLength(1)
    })
    const line = summaryLines()[0] as string
    expect(line).toContain('[INFO]')
    expect(line).toContain("filter 'filter://odd' kept 3 dropped 2")
    expect(line).toContain('{"filter":"filter://odd","kept":3,"dropped":2}')

    // Per-item drops stay DEBUG, one line each, with id + reason meta.
    expect(dropLines()).toHaveLength(2)
    expect(dropLines().every((drop) => drop.includes('"id":"ex-'))).toBe(true)
  })

  it('counts batch MEMBERS, not envelopes', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    // One package contributes 2 kept + 2 dropped members; the plain envelope 1 kept.
    seed(batch('b1', [1, 2, 3, 4]), plain('p1', 5))

    await new Runner(pipeline([namedFilter('filter://odd')]), globalContext).start()

    await vi.waitFor(() => {
      expect(summaryLines()).toHaveLength(1)
    })
    expect(summaryLines()[0]).toContain('kept 3 dropped 2')
    expect(summaryLines()[0]).toContain('{"filter":"filter://odd","kept":3,"dropped":2}')

    // Only two envelopes reach the target — the counters above prove they counted members.
    expect(targetItems.map((env) => env.id)).toEqual(['b1', 'p1'])
    expect(targetItems[0]?.items).toEqual([1, 3])
  })

  it('emits exactly one summary per filter step', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    defineFilter('gt')
      .params([{ name: 'n', in: 'path', type: 'number', required: true }])
      .when((ex, params) => (itemOf(ex) as number) > (params.n as number))
      .register()
    seed(plain('ex-1', 1), plain('ex-2', 2), plain('ex-3', 3), plain('ex-4', 4), plain('ex-5', 5))

    await new Runner(
      pipeline([namedFilter('filter://odd'), namedFilter('filter://gt/2')]),
      globalContext,
    ).start()

    await vi.waitFor(() => {
      expect(summaryLines()).toHaveLength(2)
    })
    expect(
      summaryLines().filter((line) => line.includes("filter 'filter://odd' kept 3 dropped 2")),
    ).toHaveLength(1)
    expect(
      summaryLines().filter((line) => line.includes("filter 'filter://gt/2' kept 2 dropped 1")),
    ).toHaveLength(1)
    expect(targetItems.map((env) => itemOf(env))).toEqual([3, 5])
  })

  it('puts the counters on the filter step-done event, and only there', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    seed(plain('ex-1', 1), plain('ex-2', 2), plain('ex-3', 3))

    await new Runner(pipeline([namedFilter('filter://odd')]), globalContext).start()

    const stepDone = eventsJsonl().filter((event) => event.type === 'step-done')
    const withStats = stepDone.filter((event) => event.stats !== undefined)
    expect(withStats).toHaveLength(1)
    expect(withStats[0]?.stats).toEqual({ filter: 'filter://odd', kept: 2, dropped: 1 })

    // Source and target complete without filter stats, so the field stays additive/optional.
    expect(stepDone.filter((event) => event.stats === undefined).length).toBe(2)
  })

  it('does not count a package skipped by the error policy as filter drops', async () => {
    defineFilter('guard')
      .when((ex) => {
        if (itemOf(ex) === 'boom') throw new Error('member exploded')
        return itemOf(ex) === 1
      })
      .register()
    // `bad` fails on its second member: none of its members are counted. `good` keeps 1, drops 2.
    seed(batch('bad', [1, 'boom', 3]), batch('good', [1, 2]))

    await new Runner(pipeline([namedFilter('filter://guard')], 'skip-item'), globalContext).start()

    await vi.waitFor(() => {
      expect(summaryLines()).toHaveLength(1)
    })
    expect(summaryLines()[0]).toContain('{"filter":"filter://guard","kept":1,"dropped":1}')
  })
})
