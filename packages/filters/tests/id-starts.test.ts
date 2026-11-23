import { resolveFilter } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://id-starts', () => {
  it('keeps exchanges whose id starts with the prefix', () => {
    expect(keeps('filter://id-starts/ex-', 'anything', 'ex-1')).toBe(true)
    expect(keeps('filter://id-starts/chapter', 'anything', 'chapter-42')).toBe(true)
  })

  it('drops exchanges whose id does not start with the prefix', () => {
    expect(keeps('filter://id-starts/ex-', 'anything', 'ch-1')).toBe(false)
    expect(keeps('filter://id-starts/ex-', 'anything', 'prefix-ex-1')).toBe(false)
  })

  it('decodes the prefix from the path segment', () => {
    expect(resolveFilter('filter://id-starts/ex%2D').params).toEqual({ prefix: 'ex-' })
  })

  it('requires the prefix param', () => {
    expect(() => resolveFilter('filter://id-starts')).toThrow(/requires parameter 'prefix'/)
  })
})
