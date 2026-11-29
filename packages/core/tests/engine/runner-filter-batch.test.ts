import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ErrorPolicy } from '../../src/contexts.js'
import { Runner } from '../../src/engine/runner.js'
import { itemOf, toExchange } from '../../src/exchange.js'
import { defineFilter, resetFilterRegistry } from '../../src/filters.js'
import type { Envelope, Exchange, GlobalContext, Pipeline, Variable } from '../../src/types.js'
import { registry } from '../../src/uri.js'

/**
 * Batch semantics of the `filter` step: an envelope carrying `items[]` is a package and the
 * predicate judges each member; non-matching members are removed and a package left with zero
 * members is dropped. Plain envelopes keep judging their `item`. Prepare-based filters apply
 * the derived predicate per member too, and a member failure is a whole-package item error.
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

registry.registerSource('batch-filter-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (const env of sourceItems) yield env
  },
  async *resume() {
    for (const env of sourceItems) yield env
  },
}))

registry.registerTarget('batch-filter-target', (uri) => ({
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
  project: { name: 'test', root: '/tmp/test-filter-batch' },
  defaults: {
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run' as const,
    concurrency: 1,
  },
  settings: {},
  env: {},
}

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function variable(name: string, value: unknown): Variable {
  return {
    id: `var-${name}`,
    name,
    qualifier: 'new',
    value,
    timestamp: '2026-01-01T00:00:00.000Z',
    ephemeral: false,
  }
}

/** A plain single-item envelope. */
function plain(id: string, item: unknown, meta: Record<string, unknown> = {}): Envelope<unknown> {
  return toExchange({ id, item, meta, variables: [] })
}

/** A batch package: `item` and `items` are the same array, as `toBatchEnvelope` builds it. */
function batch(
  id: string,
  items: unknown[],
  meta: Record<string, unknown> = {},
  variables: Variable[] = [],
): Envelope<unknown> {
  return toExchange({ id, item: items, items, meta, variables })
}

function seed(...envelopes: Envelope<unknown>[]): void {
  sourceItems.length = 0
  sourceItems.push(...envelopes)
}

function pipeline(filterUri: string, onError: ErrorPolicy = 'fail-run', id = 'filter-batch') {
  return {
    id,
    retry: defaultRetry,
    onError,
    steps: [
      { type: 'source', config: { uri: 'batch-filter-src://in' } },
      {
        type: 'filter',
        config: { name: 'test', uri: filterUri, ref: { kind: 'pending', uri: filterUri } },
      },
      { type: 'target', config: { uri: 'batch-filter-target://out' } },
    ],
  } satisfies Pipeline
}

function dropLines(): string[] {
  return appended
    .filter((entry) => entry.line.includes('[DEBUG]') && entry.line.includes(' dropped '))
    .map((entry) => entry.line)
}

describe('runner filter step: batch members', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetFilterRegistry()
    sourceItems.length = 0
    targetItems.length = 0
    appended.length = 0
  })

  it('applies the predicate per member and keeps the package structure', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    seed(batch('batch-1', [1, 2, 3, 4], { index: 0 }, [variable('tag', 'keep')]))

    await new Runner(pipeline('filter://odd'), globalContext).start()

    expect(targetItems).toHaveLength(1)
    const out = targetItems[0] as Exchange<unknown>
    expect(out.id).toBe('batch-1')
    expect(out.items).toEqual([1, 3])
    expect(itemOf(out)).toEqual([1, 3])
    expect(itemOf(out)).toEqual([1, 3])
    expect(out.meta).toEqual({ index: 0 })
    expect(out.variables.find((v) => v.name === 'tag')?.value).toBe('keep')
  })

  it('hands the predicate a read-only projection of each member', async () => {
    const seen: Array<Readonly<Exchange<unknown>>> = []
    defineFilter('capture')
      .when((ex) => {
        seen.push(ex)
        return true
      })
      .register()
    seed(batch('batch-1', ['a', 'b'], { index: 7 }, [variable('tag', 'x')]))

    await new Runner(pipeline('filter://capture'), globalContext).start()

    expect(seen.map((ex) => itemOf(ex))).toEqual(['a', 'b'])
    expect(seen.every((ex) => ex.id === 'batch-1')).toBe(true)
    expect(seen.every((ex) => ex.items?.length === 2)).toBe(true)
    expect(seen.every((ex) => ex.meta.index === 7)).toBe(true)
    expect(seen.every((ex) => ex.variables.some((v) => v.name === 'tag'))).toBe(true)
  })

  it('drops a package left with zero members', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    seed(batch('batch-1', [2, 4, 6]))

    await new Runner(pipeline('filter://odd'), globalContext).start()

    expect(targetItems).toHaveLength(0)
  })

  it('judges plain and batch envelopes in one mixed stream', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    seed(plain('p1', 7), batch('b1', [1, 2, 3]), plain('p2', 2), batch('b2', [4, 6]))

    await new Runner(pipeline('filter://odd'), globalContext).start()

    expect(targetItems.map((env) => env.id)).toEqual(['p1', 'b1'])
    expect(targetItems[0] && itemOf(targetItems[0])).toBe(7)
    expect(targetItems[1]?.items).toEqual([1, 3])
  })

  it('applies a prepare-derived predicate per member', async () => {
    const seen: number[][] = []
    defineFilter('above-mean')
      .prepare(async (input) => {
        const members: number[] = []
        for await (const env of input) {
          if (env.items) for (const member of env.items) members.push(member as number)
          else members.push(itemOf(env) as number)
        }
        seen.push(members)
        const mean = members.reduce((sum, value) => sum + value, 0) / members.length
        return (ex) => {
          const i = itemOf(ex)
          return typeof i === 'number' && i > mean
        }
      })
      .register()
    seed(batch('b1', [1, 2, 3, 4]), plain('p1', 5))

    await new Runner(pipeline('filter://above-mean'), globalContext).start()

    expect(seen).toEqual([[1, 2, 3, 4, 5]])
    expect(targetItems.map((env) => env.id)).toEqual(['b1', 'p1'])
    expect(targetItems[0]?.items).toEqual([4])
    expect(targetItems[1] && itemOf(targetItems[1])).toBe(5)
  })

  it('fails the run at the failing member under fail-run', async () => {
    defineFilter('guard')
      .when((ex) => {
        if (itemOf(ex) === 'boom') throw new Error('member exploded')
        return true
      })
      .register()
    seed(batch('bad', [1, 'boom', 3]))

    await expect(new Runner(pipeline('filter://guard'), globalContext).start()).rejects.toThrow(
      'member exploded',
    )
    expect(targetItems).toHaveLength(0)
  })

  it('skips the whole package on a member throw under skip-item', async () => {
    defineFilter('guard')
      .when((ex) => {
        if (itemOf(ex) === 'boom') throw new Error('member exploded')
        return true
      })
      .register()
    seed(batch('bad', [1, 'boom', 3]), batch('good', [1, 2]))

    await new Runner(pipeline('filter://guard', 'skip-item'), globalContext).start()

    expect(targetItems.map((env) => env.id)).toEqual(['good'])
    expect(targetItems[0]?.items).toEqual([1, 2])
  })

  it('writes the whole package to dead-letter on a member throw', async () => {
    defineFilter('guard')
      .when((ex) => {
        if (itemOf(ex) === 'boom') throw new Error('member exploded')
        return true
      })
      .register()
    seed(batch('bad', [1, 'boom', 3]), batch('good', [1, 2]))

    await new Runner(pipeline('filter://guard', 'dead-letter'), globalContext).start()

    expect(targetItems.map((env) => env.id)).toEqual(['good'])
    const dead = appended.filter((entry) => entry.parts.includes('dead-letter.jsonl'))
    expect(dead).toHaveLength(1)
    expect(dead[0]?.line).toContain('"id":"bad"')
    expect(dead[0]?.line).toContain('member exploded')
  })

  it('logs one DEBUG line per dropped member with id, index and reason', async () => {
    defineFilter('tagged')
      .when((ex) => (itemOf(ex) === 'drop' ? { keep: false, reason: 'tagged' } : { keep: true }))
      .register()
    seed(batch('batch-1', ['keep', 'drop', 'keep']))

    await new Runner(pipeline('filter://tagged'), globalContext).start()

    await vi.waitFor(() => {
      expect(dropLines()).toHaveLength(1)
    })
    const line = dropLines()[0] as string
    expect(line).toContain('[DEBUG]')
    expect(line).toContain('filter://tagged')
    expect(line).toContain('"id":"batch-1"')
    expect(line).toContain('"index":1')
    expect(line).toContain('"reason":"tagged"')
  })
})
