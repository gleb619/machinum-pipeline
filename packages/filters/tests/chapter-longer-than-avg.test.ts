import { itemOf, resolveFilter, toExchange } from '@mt/core'
import type { Exchange, FilterContext, FilterParams } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'

const ctx = {} as FilterContext

/** Run a stateful filter's prepare over `envelopes`, then judge them with the derived predicate. */
async function filterStream(
  uri: string,
  envelopes: readonly Exchange<unknown>[],
): Promise<{ kept: string[]; prepares: number; state: unknown[] }> {
  const resolved = resolveFilter(uri)
  if (!('prepare' in resolved.filter)) throw new Error(`'${uri}' is not a stateful filter`)
  const prepare = resolved.filter.prepare
  const { params } = resolved

  const calls: unknown[] = []
  const input = (async function* () {
    for (const env of envelopes) {
      calls.push(itemOf(env))
      yield env
    }
  })()
  const predicate = await prepare(input, params, ctx)

  const kept: string[] = []
  for (const env of envelopes) {
    const decision = await predicate(env, params, ctx)
    if (decision === true) kept.push(env.id)
  }
  return { kept, prepares: 1, state: calls }
}

/** Plain single-item envelopes: ids `ex-0..n`, items the given strings. */
function plain(...items: unknown[]): Exchange<unknown>[] {
  return items.map((item, index) => toExchange({ id: `ex-${index}`, item }) as Exchange<unknown>)
}

/** A chapter of exactly `length` body characters (no H1, so the body is the whole item). */
function chapter(length: number): string {
  return 'x'.repeat(length)
}

describe('filter://chapter-longer-than-avg', () => {
  it('declares factor as a query option defaulting to 1.5', () => {
    expect(resolveFilter('filter://chapter-longer-than-avg').params).toEqual({ factor: 1.5 })
    expect(resolveFilter('filter://chapter-longer-than-avg?factor=2').params).toEqual({ factor: 2 })
  })

  it('coerces factor and rejects negatives or a non-number', () => {
    expect(resolveFilter('filter://chapter-longer-than-avg?factor=1.25').params.factor).toBe(1.25)
    expect(() => resolveFilter('filter://chapter-longer-than-avg?factor=abc')).toThrow(
      /must be a number/,
    )
    expect(() => resolveFilter('filter://chapter-longer-than-avg?factor=-1')).toThrow(
      /must be >= 0/,
    )
    expect(() => resolveFilter('filter://chapter-longer-than-avg?nope=1')).toThrow(
      /has no option 'nope'/,
    )
  })

  it('keeps only chapters above 1.5x the average body length (default factor)', async () => {
    // lengths 10, 10, 40 -> mean 20 -> threshold 30
    const { kept } = await filterStream(
      'filter://chapter-longer-than-avg',
      plain(chapter(10), chapter(10), chapter(40)),
    )
    expect(kept).toEqual(['ex-2'])
  })

  it('honours a custom factor', async () => {
    // lengths 10, 20, 30, 40 -> mean 25; factor 1 -> threshold 25 keeps 30, 40
    const { kept } = await filterStream(
      'filter://chapter-longer-than-avg?factor=1',
      plain(chapter(10), chapter(20), chapter(30), chapter(40)),
    )
    expect(kept).toEqual(['ex-2', 'ex-3'])

    // same stream, factor 2 -> threshold 50 keeps nothing
    const strict = await filterStream(
      'filter://chapter-longer-than-avg?factor=2',
      plain(chapter(10), chapter(20), chapter(30), chapter(40)),
    )
    expect(strict.kept).toEqual([])
  })

  it('drops a chapter exactly at the threshold (strictly greater)', async () => {
    // lengths 10, 30 -> mean 20 -> threshold 30; 30 is not > 30
    const { kept } = await filterStream(
      'filter://chapter-longer-than-avg',
      plain(chapter(10), chapter(30)),
    )
    expect(kept).toEqual([])
  })

  it('measures the body without the leading H1', async () => {
    // '# H\n' is 4 chars; bodies are 10 and 10 -> mean 10, threshold 15 -> nothing kept
    const withHeading = [
      toExchange({ id: 'ex-0', item: '# Title\nxxxxxxxxxx' }) as Exchange<unknown>,
    ]
    const { kept } = await filterStream('filter://chapter-longer-than-avg', withHeading)
    expect(kept).toEqual([])
  })

  it('derives the average once, over the whole stream segment', async () => {
    const { kept, state } = await filterStream(
      'filter://chapter-longer-than-avg',
      plain(chapter(10), chapter(10), chapter(10), chapter(100)),
    )
    // mean 32.5 -> threshold 48.75
    expect(state).toHaveLength(4)
    expect(kept).toEqual(['ex-3'])
  })

  it('drops non-text items instead of throwing', async () => {
    // only the text member contributes: mean 100, threshold 150 -> nothing kept
    const { kept } = await filterStream(
      'filter://chapter-longer-than-avg',
      plain(chapter(100), 5, null, undefined, { chapter: 'nope' }),
    )
    expect(kept).toEqual([])
  })

  it('tolerates envelope-shaped members carrying a string item', async () => {
    // members of 10 and 50 -> mean 30 -> threshold 45 -> keeps the 50 one
    const envelopes = plain({ item: chapter(10) }, { item: chapter(50) })
    const { kept } = await filterStream('filter://chapter-longer-than-avg', envelopes)
    expect(kept).toEqual(['ex-1'])
  })

  it('reads a member Exchange payload from the item variable', async () => {
    // No `Exchange.item` field since T183: a member envelope carries its text in the `item`
    // variable, so the loose `{ item }` read alone would measure nothing here.
    const nested = (index: number, length: number): Exchange<unknown> =>
      toExchange<unknown>({
        id: `ex-${index}`,
        item: toExchange<unknown>({ id: `m-${index}`, item: chapter(length) }),
      })
    const { kept } = await filterStream('filter://chapter-longer-than-avg', [
      nested(0, 10),
      nested(1, 50),
    ])
    expect(kept).toEqual(['ex-1'])
  })

  it('contributes every member of a batch package to the average', async () => {
    const pkg = toExchange<unknown>({
      id: 'batch-1',
      item: [chapter(10), chapter(10), chapter(10), chapter(90)],
      items: [chapter(10), chapter(10), chapter(10), chapter(90)],
    })
    const { state } = await filterStream('filter://chapter-longer-than-avg', [pkg])
    expect(state).toEqual([itemOf(pkg)])
  })

  it('treats an empty or text-free segment as threshold 0', async () => {
    const empty = await filterStream('filter://chapter-longer-than-avg', [])
    expect(empty.kept).toEqual([])

    const noText = await filterStream('filter://chapter-longer-than-avg', plain(1, null, undefined))
    // threshold 0 > 0, so a zero-length chapter still drops, and non-text drops too
    expect(noText.kept).toEqual([])
  })
})

describe('filter://series-filter alias', () => {
  it('resolves to chapter-longer-than-avg with factor 1.5', () => {
    const resolved = resolveFilter('filter://series-filter')
    expect(resolved.filter.name).toBe('chapter-longer-than-avg')
    expect(resolved.params).toEqual({ factor: 1.5 })
  })

  it('behaves exactly like its target end to end', async () => {
    const target = await filterStream(
      'filter://chapter-longer-than-avg?factor=1.5',
      plain(chapter(10), chapter(10), chapter(40)),
    )
    const alias = await filterStream(
      'filter://series-filter',
      plain(chapter(10), chapter(10), chapter(40)),
    )
    expect(alias.kept).toEqual(target.kept)
  })

  it('takes its params from the target URI, not from the alias caller', () => {
    // Alias expansion replaces the whole URI with the target, so the target's own query wins.
    // (Core behaviour in `expandFilterAliases` — noted for the integration slice.)
    expect(resolveFilter('filter://series-filter?factor=2').params).toEqual({ factor: 1.5 })
  })
})

describe('prepare-only contract', () => {
  it('is registered as a stateful filter, not a .when() predicate', () => {
    const { filter } = resolveFilter('filter://chapter-longer-than-avg')
    expect('prepare' in filter).toBe(true)
    expect(filter.appliesTo).toBe('string')
  })

  it('exposes params to prepare with the default applied', async () => {
    const { filter, params } = resolveFilter('filter://chapter-longer-than-avg')
    if (!('prepare' in filter)) throw new Error('expected prepare')
    const seen: FilterParams[] = []
    const input = (async function* () {
      yield toExchange({ id: 'ex-0', item: chapter(10) })
    })()
    const predicate = await filter.prepare(input, params, ctx)
    seen.push(params)
    expect(seen[0]?.factor).toBe(1.5)
    expect(
      await predicate(toExchange({ id: 'ex-0', item: chapter(1000) }) as never, params, ctx),
    ).toBe(true)
  })
})
