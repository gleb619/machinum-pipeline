import { beforeEach, describe, expect, it } from 'vitest'
import { itemOf, toExchange } from '../src/exchange.js'
import {
  FILTER_NAME_PATTERN,
  defineFilter,
  defineFilterAlias,
  filters,
  listFilterAliases,
  listFilters,
  parseFilterUri,
  resetFilterRegistry,
  resolveFilter,
  tryResolveFilter,
} from '../src/filters.js'
import type { FilterContext, FilterParams } from '../src/types.js'

const ctx = {} as FilterContext

function odd() {
  return defineFilter('odd')
    .when((ex) => {
      const i = itemOf(ex)
      return typeof i === 'number' && i % 2 === 1
    })
    .describe('Keeps odd numbers')
    .appliesTo('number')
    .register()
}

describe('filter registry', () => {
  beforeEach(() => {
    resetFilterRegistry()
  })

  it('registers a filter through the builder and lists it', () => {
    const registered = odd()

    expect(registered.name).toBe('odd')
    expect(registered.description).toBe('Keeps odd numbers')
    expect(registered.appliesTo).toBe('number')
    expect(Object.isFrozen(registered)).toBe(true)
    expect(listFilters().map((entry) => entry.name)).toEqual(['odd'])
    expect(filters.has('odd')).toBe(true)
  })

  it('requires a predicate before register()', () => {
    expect(() => defineFilter('no-when').register()).toThrow(/no predicate/)
  })

  it('registers a stateful filter through .prepare() with no .when()', async () => {
    const prepare = async () => () => true
    const registered = defineFilter('stateful').prepare(prepare).register()

    expect('prepare' in registered).toBe(true)
    expect('when' in registered).toBe(false)
    expect(listFilters().map((entry) => entry.name)).toEqual(['stateful'])
  })

  it('rejects .when() and .prepare() on one filter', () => {
    expect(() =>
      defineFilter('both')
        .when(() => true)
        .prepare(async () => () => true),
    ).toThrow(/mutually exclusive/)
    expect(() =>
      defineFilter('both-reversed')
        .prepare(async () => () => true)
        .when(() => true),
    ).toThrow(/mutually exclusive/)
  })

  it('rejects non-function predicates and prepare hooks', () => {
    expect(() => defineFilter('bad-when').when('nope' as never)).toThrow(/needs a predicate/)
    expect(() => defineFilter('bad-prepare').prepare('nope' as never)).toThrow(/needs a hook/)
  })

  it('rejects invalid names', () => {
    expect(() => defineFilter('Odd')).toThrow(/invalid filter name/)
    expect(() => defineFilter('1-odd')).toThrow(/invalid filter name/)
    expect(FILTER_NAME_PATTERN.test('chapter-longer-than-avg')).toBe(true)
  })

  it('treats a duplicate name as a hard error', () => {
    odd()
    expect(() => odd()).toThrow(/already registered/)
  })

  it('is idempotent when the same builder registers twice', () => {
    const builder = defineFilter('twice').when(() => true)
    const first = builder.register()
    expect(builder.register()).toBe(first)
    expect(listFilters()).toHaveLength(1)
  })

  it('shares one namespace between filters and aliases', () => {
    odd()
    expect(() => defineFilterAlias('odd').to('filter://odd').register()).toThrow(
      /already registered/,
    )

    defineFilterAlias('named').to('filter://odd').register()
    expect(() =>
      defineFilter('named')
        .when(() => true)
        .register(),
    ).toThrow(/already registered/)
  })

  it('requires a target on aliases', () => {
    expect(() => defineFilterAlias('series').register()).toThrow(/no target/)
  })
})

describe('filter:// URI parsing', () => {
  beforeEach(() => {
    resetFilterRegistry()
  })

  it('parses name, decoded positional params and query', () => {
    const parsed = parseFilterUri('filter://between/1..10?strict=true')
    expect(parsed).toMatchObject({
      name: 'between',
      params: ['1..10'],
      range: { from: 1, to: 10 },
      query: { strict: 'true' },
    })
  })

  it('exposes a single positional range as a convenience value', () => {
    expect(parseFilterUri('filter://between/-2.5..10').range).toEqual({ from: -2.5, to: 10 })
    expect(parseFilterUri('filter://gt/5').range).toBeUndefined()
    expect(parseFilterUri('filter://between/1..10/20').range).toBeUndefined()
  })

  it('parses combined positional params and named options', () => {
    const parsed = parseFilterUri('filter://no-repetition/line?min=8')
    expect(parsed).toMatchObject({
      name: 'no-repetition',
      params: ['line'],
      query: { min: '8' },
    })
  })

  it('percent-decodes path segments so a regex can carry a slash', () => {
    const parsed = parseFilterUri('filter://matches/a%2Fb')
    expect(parsed.params).toEqual(['a/b'])
  })

  it('rejects non-filter schemes and bad names', () => {
    expect(() => parseFilterUri('jsonl://x')).toThrow(/expected a filter:\/\/ URI/)
    expect(() => parseFilterUri('filter://Odd')).toThrow(/invalid filter name/)
  })

  it('reports unknown filters with the known names', () => {
    odd()
    expect(() => resolveFilter('filter://od')).toThrow(/unknown filter 'od'.*'odd'/)
  })
})

describe('filter params', () => {
  beforeEach(() => {
    resetFilterRegistry()
  })

  function registered() {
    return defineFilter('between')
      .params([
        { name: 'range', in: 'path', type: 'range', required: true },
        { name: 'factor', in: 'query', type: 'number', default: 1.5 },
      ])
      .when(() => true)
      .register()
  }

  it('coerces ranges, applies defaults and freezes params', () => {
    registered()
    const { params } = resolveFilter('filter://between/1..10?factor=2')
    expect(params).toEqual({ range: { from: 1, to: 10 }, factor: 2 })
    expect(Object.isFrozen(params)).toBe(true)
  })

  it('applies a declared default', () => {
    registered()
    expect(resolveFilter('filter://between/1..10').params.factor).toBe(1.5)
  })

  it('rejects a missing required param, an unknown option and a bad range', () => {
    registered()
    expect(() => resolveFilter('filter://between')).toThrow(/requires parameter 'range'/)
    expect(() => resolveFilter('filter://between/1..10?nope=1')).toThrow(/has no option 'nope'/)
    expect(() => resolveFilter('filter://between/1-10')).toThrow(/must be a range/)
  })

  it('rejects parameters a parameterless filter does not declare', () => {
    odd()
    expect(() => resolveFilter('filter://odd?x=1')).toThrow(/takes no query options/)
    expect(() => resolveFilter('filter://odd/2')).toThrow(/takes no path parameters/)
  })

  it('resolves a registered predicate and coerces params for the call', () => {
    const filter = defineFilter('gt')
      .params([{ name: 'n', in: 'path', type: 'number', required: true }])
      .when((ex, params: FilterParams) => (itemOf(ex) as number) > (params.n as number))
      .register()
    const resolved = resolveFilter('filter://gt/5')

    expect(resolved.filter).toBe(filter)
    if (!('when' in resolved.filter)) throw new Error('expected a stateless filter')
    expect(resolved.filter.when(toExchange({ item: 6 }) as never, resolved.params, ctx)).toBe(true)
    expect(resolved.filter.when(toExchange({ item: 4 }) as never, resolved.params, ctx)).toBe(false)
  })
})

describe('filter aliases', () => {
  beforeEach(() => {
    resetFilterRegistry()
  })

  it('resolves an alias to its target filter', () => {
    odd()
    defineFilterAlias('series-filter').to('filter://odd').describe('alias to odd').register()

    expect(listFilterAliases()).toEqual([
      { alias: 'series-filter', target: 'filter://odd', description: 'alias to odd' },
    ])
    expect(resolveFilter('filter://series-filter').filter).toBe(filters.get('odd'))
  })

  it('follows alias chains and rejects cycles', () => {
    odd()
    defineFilterAlias('a').to('filter://odd').register()
    defineFilterAlias('b').to('filter://a').register()
    expect(resolveFilter('filter://b').filter.name).toBe('odd')

    resetFilterRegistry()
    defineFilterAlias('x').to('filter://y').register()
    defineFilterAlias('y').to('filter://x').register()
    expect(() => resolveFilter('filter://x')).toThrow(/circular filter alias/)
  })

  it('names the alias chain when an alias points at a nonexistent filter', () => {
    defineFilterAlias('series-filter').to('filter://missing').register()

    expect(() => resolveFilter('filter://series-filter')).toThrow(
      /unknown filter 'missing' \(alias chain 'series-filter' -> 'missing'\)/,
    )
  })

  it('reports the full chain for an alias cycle', () => {
    defineFilterAlias('x').to('filter://y').register()
    defineFilterAlias('y').to('filter://x').register()
    expect(() => resolveFilter('filter://x')).toThrow(/circular filter alias: x -> y -> x/)
  })

  it('caps alias chains at the URI alias depth', () => {
    odd()
    for (let index = 0; index < 10; index += 1) {
      defineFilterAlias(`hop-${index}`)
        .to(`filter://${index === 0 ? 'odd' : `hop-${index - 1}`}`)
        .register()
    }
    defineFilterAlias('over').to('filter://hop-9').register()

    expect(() => resolveFilter('filter://over')).toThrow(/alias chain exceeds 10 hops/)
  })
})

describe('two-phase resolution', () => {
  beforeEach(() => {
    resetFilterRegistry()
  })

  it('resolves a code filter at definition time', () => {
    odd()
    const ref = tryResolveFilter('filter://odd')
    expect(ref.kind).toBe('filter')
  })

  it('defers an unknown name as a pending ref', () => {
    const ref = tryResolveFilter('filter://from-config')
    expect(ref).toEqual({ kind: 'pending', uri: 'filter://from-config' })
  })

  it('still rejects grammar errors at definition time', () => {
    expect(() => tryResolveFilter('filter://Bad')).toThrow(/invalid filter name/)
  })

  it('accepts an already parsed URI so the DSL and the registry share one parse', () => {
    odd()
    const parsed = parseFilterUri('filter://odd')
    expect(resolveFilter(parsed).filter.name).toBe('odd')
    expect(tryResolveFilter(parsed)).toMatchObject({ kind: 'filter' })
  })
})
