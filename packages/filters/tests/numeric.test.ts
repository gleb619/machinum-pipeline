import { resolveFilter } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://odd', () => {
  it('keeps odd integers, including negatives', () => {
    for (const item of [1, 3, 9, -1, -3]) {
      expect(keeps('filter://odd', item), `odd should keep ${item}`).toBe(true)
    }
  })

  it('drops even integers, non-integers and non-numbers', () => {
    for (const item of [
      2,
      0,
      -2,
      5.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '3',
      null,
      undefined,
      true,
      {},
    ]) {
      expect(keeps('filter://odd', item), `odd should drop ${String(item)}`).toBe(false)
    }
  })
})

describe('filter://even', () => {
  it('keeps even integers, including zero and negatives', () => {
    for (const item of [2, 0, -2, 10]) {
      expect(keeps('filter://even', item), `even should keep ${item}`).toBe(true)
    }
  })

  it('drops odd integers, non-integers and non-numbers', () => {
    for (const item of [1, 3, -1, 2.5, Number.NaN, '2', null, undefined, false, []]) {
      expect(keeps('filter://even', item), `even should drop ${String(item)}`).toBe(false)
    }
  })
})

describe('filter://gt', () => {
  it('keeps numbers strictly greater than the threshold', () => {
    expect(keeps('filter://gt/5', 6)).toBe(true)
    expect(keeps('filter://gt/5', 5.0001)).toBe(true)
    expect(keeps('filter://gt/-2', 0)).toBe(true)
  })

  it('drops numbers at or below the threshold and non-numbers', () => {
    expect(keeps('filter://gt/5', 5)).toBe(false)
    expect(keeps('filter://gt/5', 4)).toBe(false)
    expect(keeps('filter://gt/5', '10')).toBe(false)
    expect(keeps('filter://gt/5', Number.NaN)).toBe(false)
    expect(keeps('filter://gt/5', null)).toBe(false)
  })

  it('parses the threshold as a number', () => {
    expect(resolveFilter('filter://gt/5').params).toEqual({ n: 5 })
    expect(resolveFilter('filter://gt/-2.5').params).toEqual({ n: -2.5 })
  })
})

describe('filter://lt', () => {
  it('keeps numbers strictly less than the threshold', () => {
    expect(keeps('filter://lt/5', 4)).toBe(true)
    expect(keeps('filter://lt/5', 4.999)).toBe(true)
    expect(keeps('filter://lt/5', -100)).toBe(true)
  })

  it('drops numbers at or above the threshold and non-numbers', () => {
    expect(keeps('filter://lt/5', 5)).toBe(false)
    expect(keeps('filter://lt/5', 6)).toBe(false)
    expect(keeps('filter://lt/5', '4')).toBe(false)
    expect(keeps('filter://lt/5', undefined)).toBe(false)
  })

  it('parses the threshold as a number', () => {
    expect(resolveFilter('filter://lt/5').params).toEqual({ n: 5 })
  })
})

describe('filter://between', () => {
  it('keeps numbers inside the inclusive range', () => {
    expect(keeps('filter://between/1..10', 1)).toBe(true)
    expect(keeps('filter://between/1..10', 5)).toBe(true)
    expect(keeps('filter://between/1..10', 10)).toBe(true)
    expect(keeps('filter://between/1..10', 2.5)).toBe(true)
  })

  it('drops numbers outside the range and non-numbers', () => {
    expect(keeps('filter://between/1..10', 0)).toBe(false)
    expect(keeps('filter://between/1..10', 11)).toBe(false)
    expect(keeps('filter://between/1..10', '5')).toBe(false)
    expect(keeps('filter://between/1..10', Number.NaN)).toBe(false)
    expect(keeps('filter://between/1..10', null)).toBe(false)
  })

  it('parses negative and fractional bounds into a range param', () => {
    expect(resolveFilter('filter://between/-2.5..3.5').params).toEqual({
      range: { from: -2.5, to: 3.5 },
    })
    expect(keeps('filter://between/-2.5..3.5', -2.5)).toBe(true)
    expect(keeps('filter://between/-2.5..3.5', 3.5)).toBe(true)
    expect(keeps('filter://between/-2.5..3.5', -3)).toBe(false)
  })
})

describe('numeric filter params', () => {
  it('rejects a missing required param', () => {
    expect(() => resolveFilter('filter://gt')).toThrow(/requires parameter 'n'/)
    expect(() => resolveFilter('filter://between')).toThrow(/requires parameter 'range'/)
  })

  it('rejects a non-numeric threshold', () => {
    expect(() => resolveFilter('filter://gt/abc')).toThrow(/must be a number/)
  })

  it('rejects a malformed range', () => {
    expect(() => resolveFilter('filter://between/1-10')).toThrow(/must be a range/)
  })

  it('rejects params a filter does not declare', () => {
    expect(() => resolveFilter('filter://odd/1')).toThrow(/takes no path parameters/)
    expect(() => resolveFilter('filter://gt/5?x=1')).toThrow(/has no option 'x'/)
  })

  it('throws when a predicate is called without its coerced param', () => {
    const { filter } = resolveFilter('filter://gt/5')
    if (!('when' in filter)) throw new Error('gt must be a stateless predicate')
    const ex = { id: 'ex-1', item: 10, meta: {}, variables: [] }
    expect(() => filter.when(ex, {}, {} as never)).toThrow(/parameter 'n' must be a number/)
  })
})
