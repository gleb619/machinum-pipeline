import { resolveFilter } from '@mt/core'
import type { FilterContext } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://matches', () => {
  it('keeps strings matching the pattern', () => {
    expect(keeps('filter://matches/ab', 'xxabyy')).toBe(true)
    expect(keeps('filter://matches/%5E%5Cd%2B%24', '123')).toBe(true)
  })

  it('drops strings that do not match', () => {
    expect(keeps('filter://matches/ab', 'xx')).toBe(false)
    expect(keeps('filter://matches/%5E%5Cd%2B%24', 'x12')).toBe(false)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [123, null, undefined, true, {}, ['a']]) {
      expect(keeps('filter://matches/.*', item), `matches should drop ${String(item)}`).toBe(false)
    }
  })

  it('decodes an encoded slash inside the pattern', () => {
    expect(resolveFilter('filter://matches/a%2Fb').params).toEqual({ pattern: 'a/b' })
    expect(keeps('filter://matches/a%2Fb', 'a/b')).toBe(true)
    expect(keeps('filter://matches/a%2Fb', 'ab')).toBe(false)
  })

  it('requires the pattern param', () => {
    expect(() => resolveFilter('filter://matches')).toThrow(/requires parameter 'pattern'/)
  })

  it('rejects an invalid regular expression loudly', () => {
    const { filter, params } = resolveFilter('filter://matches/%28')
    if (!('when' in filter)) throw new Error('matches must be a stateless predicate')
    const ex = { id: 'ex-1', item: 'text', meta: {}, variables: [] }
    expect(() => filter.when(ex, params, {} as FilterContext)).toThrow(/invalid regular expression/)
  })
})
