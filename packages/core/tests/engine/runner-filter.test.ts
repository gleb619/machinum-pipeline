import { beforeEach, describe, expect, it, vi } from 'vitest'
import { annotationOf } from '../../src/annotation.js'
import type { ErrorPolicy } from '../../src/contexts.js'
import { Runner } from '../../src/engine/runner.js'
import { RunnerTools } from '../../src/engine/runner/tools.js'
import { createExchange, itemOf } from '../../src/exchange.js'
import { defineFilter, filters, resetFilterRegistry } from '../../src/filters.js'
import type { Envelope, Pipeline, Variable } from '../../src/types.js'
import type { GlobalContext } from '../../src/types.js'
import { registry } from '../../src/uri.js'

/** Dead-letter lines appended through the mocked store. */
const appendedLines: string[] = []

vi.mock('../../src/store.js', () => ({
  Store: class {
    ensureDir = vi.fn().mockResolvedValue(undefined)
    writeJson = vi.fn().mockResolvedValue(undefined)
    readJson = vi.fn().mockResolvedValue({ state: 'done', checkpoint: { stepId: 'root' } })
    append = vi.fn().mockImplementation(async (line: string) => {
      appendedLines.push(line)
    })
  },
}))

vi.mock('../src/engine/cache.js', () => ({
  Cache: class {
    computeKey = vi.fn().mockReturnValue('key')
    has = vi.fn().mockResolvedValue(false)
    get = vi.fn().mockResolvedValue(undefined)
    set = vi.fn().mockResolvedValue(undefined)
  },
}))

const sourceItems: Array<Envelope<unknown>> = []
const targetItems: Array<Envelope<unknown>> = []

registry.registerSource('filter-src', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (const env of sourceItems) yield env
  },
  async *resume() {
    for (const env of sourceItems) yield env
  },
}))

registry.registerTarget('filter-target', (uri) => ({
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
  project: { name: 'test', root: '/tmp/test-filter' },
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

/** Source envelopes for the given numbers. */
function seed(...values: unknown[]): void {
  sourceItems.length = 0
  for (const [index, value] of values.entries()) {
    sourceItems.push(
      createExchange(value, {
        id: `ex-${index + 1}`,
        meta: { index },
        variables: [variable('tag', `tag-${index}`)],
      }),
    )
  }
}

function pipeline(
  filterUri: string,
  onError: ErrorPolicy = 'fail-run',
  id = 'filter-run',
): Pipeline {
  return {
    id,
    retry: defaultRetry,
    onError,
    steps: [
      { type: 'source', config: { uri: 'filter-src://in' } },
      {
        type: 'filter',
        config: { name: 'test', uri: filterUri, ref: { kind: 'pending', uri: filterUri } },
      },
      { type: 'target', config: { uri: 'filter-target://out' } },
    ],
  }
}

describe('runner filter step', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetFilterRegistry()
    seed()
    targetItems.length = 0
    appendedLines.length = 0
  })

  it('keeps matching envelopes only and preserves id/meta/variables', async () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()
    seed(1, 2, 3, 4, 5)

    await new Runner(pipeline('filter://odd'), globalContext).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual([1, 3, 5])
    expect(targetItems.map((env) => env.id)).toEqual(['ex-1', 'ex-3', 'ex-5'])
    expect(targetItems.map((env) => env.meta)).toEqual([{ index: 0 }, { index: 2 }, { index: 4 }])
    expect(targetItems.map((env) => env.variables.find((v) => v.name === 'tag')?.value)).toEqual([
      'tag-0',
      'tag-2',
      'tag-4',
    ])
  })

  it('preserves order and passes params from the URI', async () => {
    defineFilter('gt')
      .params([{ name: 'n', in: 'path', type: 'number', required: true }])
      .when((ex, params) => (itemOf(ex) as number) > (params.n as number))
      .register()
    seed(5, 1, 9, 3)

    await new Runner(pipeline('filter://gt/2'), globalContext).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual([5, 9, 3])
  })

  it('reads a drop reason from the object decision form', async () => {
    defineFilter('tagged')
      .when((ex) => ({ keep: itemOf(ex) !== 'drop', reason: 'tagged' }))
      .register()
    seed('keep', 'drop', 'keep')

    await new Runner(pipeline('filter://tagged'), globalContext).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual(['keep', 'keep'])
  })

  it('fails the run when the predicate throws under fail-run', async () => {
    defineFilter('boom')
      .when(() => {
        throw new Error('predicate exploded')
      })
      .register()
    seed(1)

    await expect(new Runner(pipeline('filter://boom'), globalContext).start()).rejects.toThrow(
      'predicate exploded',
    )
    expect(targetItems).toHaveLength(0)
  })

  it('drops the envelope on a predicate throw under skip-item', async () => {
    defineFilter('boom')
      .when(() => {
        throw new Error('predicate exploded')
      })
      .register()
    seed(1, 2)

    await new Runner(pipeline('filter://boom', 'skip-item'), globalContext).start()

    expect(targetItems).toHaveLength(0)
  })

  it('writes the failing envelope to dead-letter under dead-letter', async () => {
    defineFilter('boom')
      .when(() => {
        throw new Error('predicate exploded')
      })
      .register()
    seed('a', 'b')

    await new Runner(pipeline('filter://boom', 'dead-letter'), globalContext).start()

    expect(targetItems).toHaveLength(0)
    const dead = appendedLines.filter((line) => line.includes('dead-letter'))
    expect(dead.length).toBeGreaterThan(0)
    expect(appendedLines.join('')).toContain('predicate exploded')
  })

  it('treats a non-boolean decision as an item error', async () => {
    defineFilter('broken')
      .when(() => 'yes' as never)
      .register()
    seed(1)

    await expect(new Runner(pipeline('filter://broken'), globalContext).start()).rejects.toThrow(
      /non-boolean decision/,
    )
  })

  it('resolves a code filter at step initialization when the ref is pending', async () => {
    defineFilter('even')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 0
      })
      .register()
    seed(1, 2, 3, 4)

    await new Runner(pipeline('filter://even'), globalContext).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual([2, 4])
  })

  it('resolves a pending ref through the project-scoped context, not the process registry', async () => {
    defineFilter('even')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 0
      })
      .register()
    seed(1, 2, 3, 4)

    const projectFilter = filters.get('even')
    if (!projectFilter) throw new Error('expected the code filter')
    const scoped = { ...projectFilter, name: 'scoped-even' }
    await new Runner(pipeline('filter://scoped-even'), {
      ...globalContext,
      filters: { 'scoped-even': scoped },
    }).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual([2, 4])
    expect(filters.has('scoped-even')).toBe(false)
  })

  it('fails at step initialization for an unknown pending filter', async () => {
    seed(1)

    await expect(
      new Runner(pipeline('filter://never-registered'), globalContext).start(),
    ).rejects.toThrow(/unknown filter 'never-registered'/)
  })

  it('evaluates an inline predicate from the .filter(cb) desugar', async () => {
    seed(1, 2, 3, 4)

    await new Runner(
      {
        id: 'inline-filter-run',
        retry: defaultRetry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'filter-src://in' } },
          {
            type: 'filter',
            config: {
              name: 'inline:inline-filter-run#0',
              uri: 'inline:inline-filter-run#0',
              predicate: (ex: Envelope<unknown>) =>
                (() => {
                  const i = itemOf(ex)
                  return typeof i === 'number' && i % 2 === 0
                })(),
            },
          },
          { type: 'target', config: { uri: 'filter-target://out' } },
        ],
      },
      globalContext,
    ).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual([2, 4])
    expect(targetItems.map((env) => env.id)).toEqual(['ex-2', 'ex-4'])
  })

  it('works after another step in the middle of a pipeline', async () => {
    defineFilter('non-empty')
      .when((ex) => itemOf(ex) !== '')
      .register()
    seed('a', '', 'b')

    await new Runner(
      {
        id: 'filter-mid',
        retry: defaultRetry,
        onError: 'fail-run',
        steps: [
          { type: 'source', config: { uri: 'filter-src://in' } },
          { type: 'tap', config: { fn: () => {} } },
          { type: 'filter', config: { name: 'non-empty', uri: 'filter://non-empty' } },
          { type: 'target', config: { uri: 'filter-target://out' } },
        ],
      },
      globalContext,
    ).start()

    expect(targetItems.map((env) => itemOf(env))).toEqual(['a', 'b'])
  })

  it('registers the filter step under use case UC087', () => {
    const impl = RunnerTools.prototype as unknown as { filterStream: object }
    const annotation = annotationOf(impl.filterStream, 'useCase')
    expect(annotation?.id).toBe('UC087')
    expect(annotation?.name).toBe('Drop items with filters')
  })
})
