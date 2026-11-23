import { resolveFilter } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://min-length', () => {
  it('keeps strings at least n characters long', () => {
    expect(keeps('filter://min-length/5', 'hello')).toBe(true)
    expect(keeps('filter://min-length/5', 'hello!')).toBe(true)
    expect(keeps('filter://min-length/0', '')).toBe(true)
  })

  it('drops shorter strings', () => {
    expect(keeps('filter://min-length/5', 'hey')).toBe(false)
    expect(keeps('filter://min-length/5', '')).toBe(false)
    expect(keeps('filter://min-length/3', ' a')).toBe(false)
  })

  it('measures UTF-16 code units, so astral characters count twice', () => {
    expect(resolveFilter('filter://min-length/2').params).toEqual({ n: 2 })
    expect(keeps('filter://min-length/2', '😀')).toBe(true)
    expect(keeps('filter://min-length/3', '😀')).toBe(false)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [5, null, undefined, true, {}, []]) {
      expect(keeps('filter://min-length/0', item), `min-length should drop ${String(item)}`).toBe(
        false,
      )
    }
  })
})

describe('filter://max-length', () => {
  it('keeps strings at most n characters long', () => {
    expect(keeps('filter://max-length/5', 'hello')).toBe(true)
    expect(keeps('filter://max-length/5', 'hey')).toBe(true)
    expect(keeps('filter://max-length/0', '')).toBe(true)
  })

  it('drops longer strings', () => {
    expect(keeps('filter://max-length/5', 'hello!')).toBe(false)
    expect(keeps('filter://max-length/1', '😀')).toBe(false)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [5, null, undefined, false, {}, ['a']]) {
      expect(keeps('filter://max-length/100', item), `max-length should drop ${String(item)}`).toBe(
        false,
      )
    }
  })
})

describe('length filter params', () => {
  it('requires the length param', () => {
    expect(() => resolveFilter('filter://min-length')).toThrow(/requires parameter 'n'/)
    expect(() => resolveFilter('filter://max-length')).toThrow(/requires parameter 'n'/)
  })

  it('rejects non-numeric and negative lengths', () => {
    expect(() => resolveFilter('filter://min-length/abc')).toThrow(/must be a number/)
    expect(() => resolveFilter('filter://max-length/-1')).toThrow(/must be >= 0/)
  })
})
