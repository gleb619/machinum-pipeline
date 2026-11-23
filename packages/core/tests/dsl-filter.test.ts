import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { definePipeline } from '../src/dsl.js'
import { defineFilter, defineFilterAlias, resetFilterRegistry } from '../src/filters.js'
import type { FilterRef, ParsedUri, Pipeline } from '../src/types.js'
import { registry } from '../src/uri.js'

beforeAll(() => {
  registry.registerSource('filter-test-src', (uri: ParsedUri) => ({
    uri: uri.raw,
    lifestyle: 'resumable',
    async *start() {
      yield { item: 1 }
    },
    async *resume() {
      yield { item: 1 }
    },
  }))
  registry.registerTarget('filter-test-target', (uri: ParsedUri) => ({
    uri: uri.raw,
    async open() {},
    async write() {},
    async close() {},
  }))
})

function pipeline() {
  return definePipeline({ id: 'filter-dsl' })
    .from({
      uri: 'filter-test-src://in',
    } as never)
    .to({ uri: 'filter-test-target://out' } as never)
}

function filterSteps(p: Pipeline) {
  return p.steps.filter((step) => step.type === 'filter')
}

describe('DSL .subflow(filter://…)', () => {
  beforeEach(() => {
    resetFilterRegistry()
  })

  it('pushes exactly one internal filter step, no nested pipeline', () => {
    defineFilter('odd')
      .when(() => true)
      .register()
    const p = pipeline()
      .subflow('filter://odd')
      .to({ uri: 'filter-test-target://out' } as never)

    const steps = filterSteps(p as Pipeline)
    expect(steps).toHaveLength(1)
    expect(steps[0]?.config.name).toBe('odd')
    expect(steps[0]?.config.uri).toBe('filter://odd')
    expect(steps[0]?.config).not.toHaveProperty('pipeline')
    expect((steps[0]?.config.ref as FilterRef).kind).toBe('filter')
  })

  it('resolves a code filter and validates its params at definition time', () => {
    defineFilter('gt')
      .params([{ name: 'n', in: 'path', type: 'number', required: true }])
      .when(() => true)
      .register()

    const p = pipeline()
      .subflow('filter://gt/5')
      .to({ uri: 'filter-test-target://out' } as never)
    const step = filterSteps(p as Pipeline)[0]
    expect(step?.config.params).toEqual(['5'])
    const ref = step?.config.ref as FilterRef
    expect(ref.kind === 'filter' && ref.params).toEqual({ n: 5 })

    expect(() => pipeline().subflow('filter://gt')).toThrow(
      ".subflow('filter://gt'): filter 'gt' requires parameter 'n'",
    )
    expect(() => pipeline().subflow('filter://gt/5?nope=1')).toThrow(
      ".subflow('filter://gt/5?nope=1'): filter 'gt' has no option 'nope'",
    )
  })

  it('accepts combined positional params and named options', () => {
    defineFilter('no-repetition')
      .params([
        { name: 'scope', in: 'path', type: 'string', required: true },
        { name: 'min', in: 'query', type: 'number', default: 8 },
      ])
      .when(() => true)
      .register()

    const p = pipeline()
      .subflow('filter://no-repetition/line?min=12')
      .to({ uri: 'filter-test-target://out' } as never)
    const ref = filterSteps(p as Pipeline)[0]?.config.ref as FilterRef
    expect(ref.kind === 'filter' && ref.params).toEqual({ scope: 'line', min: 12 })
  })

  it('defers an unknown name to a pending ref', () => {
    const p = pipeline()
      .subflow('filter://from-config')
      .to({ uri: 'filter-test-target://out' } as never)
    expect(filterSteps(p as Pipeline)[0]?.config.ref).toEqual({
      kind: 'pending',
      uri: 'filter://from-config',
    })
  })

  it('resolves an alias at definition time', () => {
    defineFilter('odd')
      .when(() => true)
      .register()
    defineFilterAlias('evens-out').to('filter://odd').register()

    const p = pipeline()
      .subflow('filter://evens-out')
      .to({ uri: 'filter-test-target://out' } as never)
    const ref = filterSteps(p as Pipeline)[0]?.config.ref as FilterRef
    expect(ref.kind === 'filter' && ref.filter.name).toBe('odd')
  })

  it('rejects a child pipeline and grammar errors', () => {
    defineFilter('odd')
      .when(() => true)
      .register()
    const widened = pipeline() as unknown as {
      subflow(uri: string, child?: unknown): unknown
    }
    expect(() => widened.subflow('filter://odd', { id: 'x', steps: [] })).toThrow(
      /takes no child pipeline/,
    )
    expect(() => pipeline().subflow('filter://Odd' as never)).toThrow(/invalid filter name/)
  })
})
