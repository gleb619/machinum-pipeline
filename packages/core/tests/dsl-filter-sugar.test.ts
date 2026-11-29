import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PipelineBuilder, definePipeline, pipe } from '../src/dsl.js'
import { itemOf } from '../src/exchange.js'
import { defineFilter, resetFilterRegistry } from '../src/filters.js'
import type { Exchange, FilterRef, ParsedUri, Pipeline } from '../src/types.js'
import { registry } from '../src/uri.js'

beforeAll(() => {
  registry.registerSource('filter-sugar-src', (uri: ParsedUri) => ({
    uri: uri.raw,
    lifestyle: 'resumable',
    async *start() {
      yield { item: 1 }
    },
    async *resume() {
      yield { item: 1 }
    },
  }))
  registry.registerTarget('filter-sugar-target', (uri: ParsedUri) => ({
    uri: uri.raw,
    async open() {},
    async write() {},
    async close() {},
  }))
  registry.registerSplitter('filter-sugar-lines', {
    name: 'filter-sugar-lines',
    split: (env) => [String(itemOf(env))],
  })
})

beforeEach(() => {
  resetFilterRegistry()
})

function pipeline(id = 'filter-dsl') {
  return definePipeline({ id })
    .from({ uri: 'filter-sugar-src://in' } as never)
    .to({ uri: 'filter-sugar-target://out' } as never)
}

function filterStep(p: Pipeline) {
  const steps = p.steps.filter((step) => step.type === 'filter')
  expect(steps).toHaveLength(1)
  return steps[0] as NonNullable<(typeof steps)[number]>
}

describe('DSL .filter(cb) sugar', () => {
  it('pushes exactly one internal filter step, no nested pipeline', () => {
    const predicate = (ex: Readonly<Exchange<unknown>>) => itemOf(ex) === 1
    const p = pipeline().filter(predicate)

    const step = filterStep(p as Pipeline)
    expect(step.config).not.toHaveProperty('pipeline')
    expect(step.config.predicate).toBe(predicate)
    expect(step.config.ref).toBeUndefined()
    expect(Object.keys(step.config).sort()).toEqual(['name', 'predicate', 'uri'])
  })

  it('produces the same node class as .subflow(filter://…)', () => {
    defineFilter('odd')
      .when((ex) => {
        const i = itemOf(ex)
        return typeof i === 'number' && i % 2 === 1
      })
      .register()

    const inline = filterStep(pipeline('inline-id').filter(() => true) as Pipeline)
    const named = filterStep(pipeline('named-id').subflow('filter://odd') as Pipeline)

    expect(inline.type).toBe(named.type)
    expect(inline.config).not.toHaveProperty('pipeline')
    expect(named.config).not.toHaveProperty('pipeline')
    expect(named.config.ref).toMatchObject({ kind: 'filter' })
    expect(named.config.name).toBe('odd')
    expect(inline.config.name).toMatch(/^inline:inline-id#2$/)
    expect(inline.config.uri).toBe(inline.config.name)
  })

  it('uses the step ordinal in the inline name', () => {
    const p = pipeline()
      .filter(() => true)
      .filter(() => true)

    const names = p.steps.filter((step) => step.type === 'filter').map((step) => step.config.name)
    expect(names).toEqual(['inline:filter-dsl#2', 'inline:filter-dsl#3'])
  })

  it('rejects a non-function argument at runtime', () => {
    const widened = pipeline() as unknown as {
      filter(predicate: unknown): unknown
    }
    expect(() => widened.filter('filter://odd')).toThrow(/expected a predicate function/)
  })

  it('does not collide with the named subflow form', () => {
    defineFilter('odd')
      .when(() => true)
      .register()
    const p = pipeline()
      .filter(() => true)
      .subflow('filter://odd')
    const steps = p.steps.filter((step) => step.type === 'filter')
    expect(steps).toHaveLength(2)
    expect(steps[0]?.config.ref).toBeUndefined()
    expect(steps[0]?.config.predicate).toBeTypeOf('function')
    expect(steps[1]?.config.ref).toMatchObject({ kind: 'filter' })
    expect(steps[1]?.config.predicate).toBeUndefined()
  })
})

describe('DSL .filter(cb) type narrowing', () => {
  it('narrows the builder item type from a type guard', () => {
    const narrowed: PipelineBuilder<number, unknown> = pipe({ id: 'narrow' }).filter(
      (ex): ex is Exchange<number> => {
        const i = itemOf(ex)
        return typeof i === 'number'
      },
    )
    expect(narrowed).toBeInstanceOf(PipelineBuilder)
    expect(narrowed.steps).toHaveLength(1)
  })

  it('leaves the builder type unchanged for a boolean predicate', () => {
    const same: PipelineBuilder<unknown, unknown> = pipe({ id: 'same' }).filter(
      (ex) => itemOf(ex) !== undefined,
    )
    expect(same).toBeInstanceOf(PipelineBuilder)
  })
})

describe('pipe() builder', () => {
  it('is the same builder as definePipeline()', () => {
    const child = pipe({ id: 'child' })
    expect(child).toBeInstanceOf(PipelineBuilder)
    expect(child.id).toBe('child')
    expect(child.steps).toEqual([])
  })

  it('builds independent children', () => {
    const a = pipe({ id: 'a' }).tap(() => {})
    const b = pipe({ id: 'b' }).filter(() => true)
    expect(a.steps).toHaveLength(1)
    expect(b.steps).toHaveLength(1)
    expect(a.id).not.toBe(b.id)
  })

  it('is accepted as a batch subflow child', () => {
    const child = pipe({ id: 'batch-child' }).tap(() => {})
    const p = pipeline().subflow('batch://?size=2', child)

    const batch = p.steps.find((step) => step.type === 'batch')
    expect(batch).toBeDefined()
    const nested = batch?.config.pipeline as Pipeline
    expect(nested.steps.map((step) => step.type)).toEqual(['tap', 'target'])
    expect(nested.steps[1]?.config.uri).toBe('batch://return')
  })

  it('is accepted as a split subflow child', () => {
    const child = pipe({ id: 'lines-child' }).filter(() => true)
    const p = pipeline().subflow('filter-sugar-lines://', child)

    const split = p.steps.find((step) => step.type === 'split')
    expect(split).toBeDefined()
    const nested = split?.config.pipeline as Pipeline
    expect(nested.steps.map((step) => step.type)).toEqual(['filter', 'target'])
    expect(nested.steps[1]?.config.uri).toBe('void://')
  })

  it('is accepted as a fork branch', () => {
    const branch = pipe({ id: 'branch' }).filter(() => true)
    const p = pipeline().fork(branch)

    const fork = p.steps.find((step) => step.type === 'fork')
    expect(fork).toBeDefined()
    expect((fork?.config.pipelines as Pipeline[]).map((entry) => entry.id)).toEqual(['branch'])
  })

  it('rejects a pipe child that declares its own source', () => {
    const child = pipe({ id: 'sourced' }).from({ uri: 'filter-sugar-src://in' } as never)
    expect(() => pipeline().subflow('filter-sugar-lines://', child)).toThrow(
      /must not declare its own source/,
    )
  })
})

describe('named filter reference shape', () => {
  it('still carries a FilterRef for the subflow form', () => {
    defineFilter('odd')
      .when(() => true)
      .register()
    const step = filterStep(pipeline().subflow('filter://odd') as Pipeline)
    expect((step.config.ref as FilterRef).kind).toBe('filter')
  })
})
