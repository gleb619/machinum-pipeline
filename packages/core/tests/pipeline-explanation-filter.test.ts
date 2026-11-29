import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { definePipeline } from '../src/dsl.js'
import { itemOf } from '../src/exchange.js'
import { defineFilter, resetFilterRegistry } from '../src/filters.js'
import type { EffectiveDefaults } from '../src/pipeline-explanation/settings.js'
import { explainPipeline } from '../src/pipeline-explanation/steps.js'
import type { Exchange, ParsedUri, Pipeline } from '../src/types.js'
import { registry } from '../src/uri.js'

const defaults: EffectiveDefaults = {
  retry: { strategy: 'exp', max: 3, backoffMs: 1000 },
  onError: 'fail-run',
  concurrency: 4,
}

beforeAll(() => {
  registry.registerSource('filter-explain-src', (uri: ParsedUri) => ({
    uri: uri.raw,
    lifestyle: 'resumable',
    async *start() {
      yield { item: 1 }
    },
    async *resume() {
      yield { item: 1 }
    },
  }))
  registry.registerTarget('filter-explain-target', (uri: ParsedUri) => ({
    uri: uri.raw,
    async open() {},
    async write() {},
    async close() {},
  }))
})

function pipeline() {
  return definePipeline({ id: 'filter-explain' }).from({ uri: 'filter-explain-src://in' } as never)
}

function target() {
  return { uri: 'filter-explain-target://out' } as never
}

function explained(p: Pipeline) {
  return explainPipeline(p, {}, defaults, [])
}

describe('explainPipeline filter steps', () => {
  beforeEach(() => {
    resetFilterRegistry()
  })

  it('describes a registry filter with its own description', () => {
    defineFilter('odd')
      .when(() => true)
      .describe('Keeps odd numbers')
      .register()
    const p = pipeline().subflow('filter://odd').to(target()) as Pipeline
    const step = explained(p).steps[1]
    expect(step?.type).toBe('filter')
    expect(step?.description).toBe("keep exchanges matching filter 'odd' — Keeps odd numbers")
  })

  it('omits the dash part when the filter has no description', () => {
    defineFilter('bare')
      .when(() => true)
      .register()
    const p = pipeline().subflow('filter://bare').to(target()) as Pipeline
    expect(explained(p).steps[1]?.description).toBe("keep exchanges matching filter 'bare'")
  })

  it('shows coerced filter params in the description', () => {
    defineFilter('gt')
      .when(() => true)
      .describe('Keeps numbers above n')
      .params([{ name: 'n', in: 'path', type: 'number', required: true }])
      .register()
    const p = pipeline().subflow('filter://gt/5').to(target()) as Pipeline
    expect(explained(p).steps[1]?.description).toBe(
      'keep exchanges matching filter \'gt\' — Keeps numbers above n; params {"n":5}',
    )
  })

  it('resolves a pending ref that is registered by explain time', () => {
    const p = pipeline().subflow('filter://late').to(target()) as Pipeline
    defineFilter('late')
      .when(() => true)
      .describe('Registered after the pipeline module ran')
      .register()
    expect(explained(p).steps[1]?.description).toBe(
      "keep exchanges matching filter 'late' — Registered after the pipeline module ran",
    )
  })

  it('defers an unknown filter URI to step initialization', () => {
    const p = pipeline().subflow('filter://project-declared').to(target()) as Pipeline
    expect(explained(p).steps[1]?.description).toBe(
      'keep exchanges matching filter `filter://project-declared`; the filter URI resolves at step initialization (a project declaration may register it)',
    )
  })

  it('describes an inline predicate with its function name', () => {
    function keepEven(ex: Readonly<Exchange<unknown>>) {
      const i = itemOf(ex)
      return typeof i === 'number' && i % 2 === 0
    }
    const p = pipeline().filter(keepEven).to(target()) as Pipeline
    const step = explained(p).steps[1]
    expect(step?.description).toBe(
      'keep exchanges where inline predicate `keepEven` returns true (drops otherwise)',
    )
  })

  it('describes an anonymous inline predicate', () => {
    const p = pipeline()
      .filter((ex) => itemOf(ex) !== null)
      .to(target()) as Pipeline
    expect(explained(p).steps[1]?.description).toBe(
      'keep exchanges where inline predicate <anonymous> returns true (drops otherwise)',
    )
  })
})
