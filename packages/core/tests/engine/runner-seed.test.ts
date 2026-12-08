import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { ITEM_VARIABLE, getVariable, itemOf, oldItemOf } from '../../src/exchange.js'
import type {
  Exchange,
  GlobalContext,
  Pipeline,
  RunnerOptions,
  Source,
  Target,
  Tool,
} from '../../src/types.js'

const fastRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

function ctx(root: string): GlobalContext {
  return {
    project: { name: 'seed', root },
    defaults: { retry: fastRetry, onError: 'fail-run', concurrency: 1 },
    settings: {},
    env: {},
  }
}

interface Fixture {
  pipeline: Pipeline
  source: Source<unknown>
  seen: Exchange<unknown>[]
}

/** Root source yields a cursor-bearing envelope, then a plain one; the tool records inputs. */
function fixture(): Fixture {
  const seen: Exchange<unknown>[] = []
  const source: Source<unknown> = {
    uri: 'mem://seed-in',
    lifestyle: 'resumable',
    async *start() {
      yield { id: 'src-1', item: 'one', meta: { chapterId: 'c1' } }
      yield { item: 'two', meta: {} }
    },
  }
  const target: Target<unknown> = {
    uri: 'mem://seed-out',
    async open() {},
    async write() {},
    async close() {},
  }
  const probe: Tool<unknown, unknown> = {
    name: 'probe',
    version: '1',
    description: 'records the exchange',
    async invoke(ex) {
      seen.push(ex)
      return ex
    },
  }
  return {
    source,
    seen,
    pipeline: {
      id: 'p-seed',
      retry: fastRetry,
      onError: 'fail-run',
      steps: [
        { type: 'source', config: { uri: 'mem://seed-in', instance: source } },
        { type: 'tool', config: { tool: probe } },
        { type: 'target', config: { uri: 'mem://seed-out', instance: target } },
      ],
    },
  }
}

async function run(fx: Fixture, options: RunnerOptions = {}): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'mt-seed-'))
  const runner = new Runner(fx.pipeline, ctx(root), options)
  await runner.start()
}

describe('RunnerOptions.seed', () => {
  it('seeds args, variables, meta and item on the first envelope only', async () => {
    const fx = fixture()
    await run(fx, {
      seed: {
        args: { prompt: 'hello', lang: 'en' },
        input: {
          item: 'seeded-item',
          meta: { chapterId: 'c42', paragraphId: 'p9' },
          variables: { tone: 'formal' },
        },
      },
    })

    expect(fx.seen).toHaveLength(2)
    const [first, second] = fx.seen as [Exchange<unknown>, Exchange<unknown>]

    expect(first.id).toBe('src-1')
    expect(itemOf(first)).toBe('seeded-item')
    expect(first.meta).toMatchObject({ chapterId: 'c42', paragraphId: 'p9' })
    expect(getVariable(first, 'prompt')).toBe('hello')
    expect(getVariable(first, 'lang')).toBe('en')
    expect(getVariable(first, 'tone')).toBe('formal')
    expect(oldItemOf(first)).toBeUndefined()

    for (const name of ['prompt', 'lang', 'tone']) {
      const variable = first.variables.find((v) => v.name === name && v.qualifier === 'new')
      expect(variable?.ephemeral).toBe(false)
    }
    expect(getVariable(first, ITEM_VARIABLE)).toBe('seeded-item')

    // Second envelope is untouched: no seeded variables, its own payload/meta.
    expect(itemOf(second)).toBe('two')
    expect(second.meta).toEqual({})
    expect(getVariable(second, 'prompt')).toBeUndefined()
    expect(getVariable(second, ITEM_VARIABLE)).toBe('two')
  })

  it('treats a non-object input as the payload', async () => {
    const fx = fixture()
    await run(fx, { seed: { input: 'raw-text' } })
    const [first] = fx.seen as [Exchange<unknown>]
    expect(itemOf(first)).toBe('raw-text')
    expect(first.meta).toEqual({ chapterId: 'c1' })
  })

  it('treats an object without known keys as the payload', async () => {
    const fx = fixture()
    await run(fx, { seed: { input: { foo: 1 } } })
    const [first] = fx.seen as [Exchange<unknown>]
    expect(itemOf(first)).toEqual({ foo: 1 })
  })

  it('leaves the source stream untouched without a seed', async () => {
    const fx = fixture()
    await run(fx)
    const [first] = fx.seen as [Exchange<unknown>]
    expect(first.id).toBe('src-1')
    expect(itemOf(first)).toBe('one')
    expect(first.meta).toEqual({ chapterId: 'c1' })
    // Engine-owned ephemeral tags (the source span) are not seed output; compare authored ones.
    expect(first.variables.filter((v) => !v.ephemeral).map((v) => v.name)).toEqual([ITEM_VARIABLE])
  })

  it('does not mutate the exported pipeline steps', async () => {
    const fx = fixture()
    const before = fx.pipeline.steps[0]
    await run(fx, { seed: { args: { prompt: 'x' } } })
    expect(fx.pipeline.steps[0]).toBe(before)
    expect(fx.pipeline.steps[0]?.config.instance).toBe(fx.source)
  })
})
